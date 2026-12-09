import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Pendencia, Resolvida } from '../types'

const PANE = 'pendencias'

const lista = atom({ plugin: 'pendencias-gestor', key: 'lista' } as const, [] as Pendencia[], {
  shape: 'lista-1',
})
// Em $.state (não só no módulo): o desenho se inscreve nele e redesenha quando o mod liga após uma recarga.
const ligado = atom({ plugin: 'pendencias-gestor', key: 'ligado' } as const, false)
// Se o painel está à vista (S1: a faixa some quando ele aparece).
const painelVisivel = atom({ plugin: 'pendencias-gestor', key: 'painelVisivel' } as const, false)
const selecionada = atom({ plugin: 'pendencias-gestor', key: 'selecionada' } as const, null as string | null)

// Quem responde e em qual sessão o mod liga: userConfig `responsavel` e `sessao` (lidos no register).
const cfg = { sessao: '*', quem: '' }
const sufixoDoUsuario = () => cfg.quem ? ` (${cfg.quem})` : ''

// Fork do engine (sugestão de prompt executada por especulação) ou subagente: chega com agentId.
const foraDaSessao = () =>
  `Pendências só se registram ou resolvem no turno principal da sessão${cfg.sessao === '*' ? '' : ` ${cfg.sessao}`}, não em subagente nem em execução especulativa.`

const desligadoTexto = () =>
  `O mod Pendências está desligado pelo usuário${sufixoDoUsuario()} (/pendencias ligar para religar). Faça a pergunta só pelo chat.`

const regra = () =>
  [
    `# Pendências do usuário${sufixoDoUsuario()} (mod pendencias-gestor)`,
    `Toda pergunta que você fizer ao usuário${sufixoDoUsuario()} vira uma chamada a \`pendencia_registrar\` no mesmo turno em que a faz: uma chamada por pergunta (três perguntas = três pendências).`,
    'Formato (o painel é estreito e se lê no celular): `pergunta` começa pela decisão e cabe em uma frase curta (até 140 caracteres), ex.: "Publico a versão nova do site hoje?"; o porquê, números e links vão em `contexto`. `tarefa` = nome curto da tarefa ou projeto (até 30 caracteres, sem "·"), ex.: "Site novo". `id` = `<tarefa>-<palavra>` em minúsculas, sem espaço, ex.: site-publicar. `opcoes` = respostas prontas curtas; `recomendada` = uma delas; `origem` quando a pergunta veio de outra sessão.',
    'Quando a resposta vier pelo chat, chame `pendencia_resolver` com o id e a resposta. Resposta parcial ou "depois vejo": não resolva. Pergunta que perdeu o sentido: resolva com "cancelada: <motivo>".',
    `Uma mensagem "Pendência <id>: <resposta>" é a resposta do usuário${sufixoDoUsuario()} dada pelo painel ou por /pendencias: o item já saiu da lista. NÃO chame \`pendencia_resolver\` para ela; só aja sobre a resposta.`,
  ].join('\n')

function idade(desde: number, agora: number): string {
  const m = Math.floor((agora - desde) / 60000)
  if (m < 1) return 'agora'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`
}

// "há 3 h", ou "agora" no primeiro minuto (sem "há agora").
function quando(desde: number, agora: number): string {
  const i = idade(desde, agora)
  return i === 'agora' ? i : `há ${i}`
}

function corta(t: string, n: number): string {
  return t.length > n ? `${t.slice(0, Math.max(1, n - 1))}…` : t
}

// Pendências antigas trazem tarefa longa com "·": fica só a 1ª parte.
function tarefaCurta(t: string): string {
  return corta(t.split(' · ')[0] ?? t, 28)
}

// Validação do formato (S5): devolve a correção a pedir à sessão, ou undefined se está ok.
function formatoInvalido(id: string, tarefa: string, pergunta: string): string | undefined {
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(id)) return `id "${id}" fora do formato: use <tarefa>-<palavra>, minúsculas e sem espaço (ex.: site-publicar).`
  if (tarefa.includes('·') || tarefa.length > 30) return `tarefa "${tarefa}" fora do formato: use um nome curto da tarefa ou projeto, até 30 caracteres e sem "·" (ex.: Site novo).`
  if (pergunta.length > 140) return `pergunta com ${pergunta.length} caracteres: comece pela decisão em até 140 e mova o porquê, números e links para contexto.`
  return undefined
}

type Ctx = { ativo: boolean; desligado: boolean; chave: string }

// Reset a cada reload; session.start roda de novo e refaz a detecção.
const ctx: Ctx = { ativo: false, desligado: false, chave: 'pendencias' }

async function nomeDaSessao($: EngineInterface): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  const id = await $.session.id()
  const dir = `${home}/.claude/sessions`
  const entradas = await $.fs.list(dir).catch(() => [])
  for (const f of entradas) {
    if (!f.name.endsWith('.json')) continue
    const txt = await $.fs.read(`${dir}/${f.name}`).catch(() => '')
    try {
      const j = JSON.parse(String(txt)) as { sessionId?: string; name?: string }
      if (j.sessionId === id) return j.name
    } catch {
      // arquivo sendo reescrito pelo Claude Code; tenta o próximo
    }
  }
  return undefined
}

async function abrirPainel($: EngineInterface, n: number, focus?: true) {
  const r = await $.ui.open({ id: PANE, title: `Pendências (${n})`, ...(focus ? { focus } : {}) })
  await update($, painelVisivel, () => r.isPlaced)
}

// S7: só abre o painel quando entra pendência nova; nas outras mudanças só troca o título se ele já está aberto.
async function salvar($: EngineInterface, muda: (l: Pendencia[]) => Pendencia[], abrir: boolean) {
  const nova = await update($, lista, l => muda(l).sort((a, b) => a.criadaEm - b.criadaEm))
  await $.store.set(ctx.chave, nova)
  if (ctx.desligado) return nova
  const aberto = (await $.ui.panes()).some(x => x.id === PANE)
  if (abrir || aberto) await abrirPainel($, nova.length)
  return nova
}

async function guardarResolvida($: EngineInterface, p: Pendencia, resposta: string) {
  const chave = `${ctx.chave}:resolvidas`
  const antigas = ((await $.store.get(chave)) as Resolvida[] | undefined) ?? []
  const r: Resolvida = { id: p.id, tarefa: p.tarefa, pergunta: p.pergunta, resposta, resolvidaEm: await $.clock.now() }
  await $.store.set(chave, [...antigas, r].slice(-50))
}

// Tira da lista e devolve a pendência; undefined se já tinha saído (R8: vale a primeira).
async function retirar($: EngineInterface, id: string, resposta: string) {
  const atual = await read($, lista)
  const p = atual.find(x => x.id === id)
  if (!p) return undefined
  await salvar($, l => l.filter(x => x.id !== id), false)
  await guardarResolvida($, p, resposta)
  return p
}

// Resposta pelo painel ou /pendencias: sai da lista e volta à sessão como turno do usuário.
async function responder($: EngineInterface, id: string, resposta: string) {
  const r = resposta.trim()
  if (!r) return false
  const p = await retirar($, id, r)
  await update($, selecionada, () => null)
  if (!p) return false
  // Num timer: de dentro de um command.run o engine recusa o submit (esperaria o próprio turno).
  $.clock.after(0, () => void $.prompt.submit({ text: `Pendência ${id}: ${r}`, asUser: true }))
  return true
}

// /clear zera o $.state e não chama session.start: recarrega do $.store.
async function recarregar($: EngineInterface) {
  const guardada = ((await $.store.get(ctx.chave)) as Pendencia[] | undefined) ?? []
  ctx.desligado = (await $.store.get(`${ctx.chave}:desligado`)) === true
  await update($, lista, () => guardada)
  await update($, ligado, () => !ctx.desligado)
  return guardada
}

async function ativar($: EngineInterface) {
  if (ctx.ativo) return
  ctx.ativo = true
  const guardada = await recarregar($)
  await $.tool.register({
    name: 'pendencia_registrar',
    isDeferred: false,
    description:
      `Registra uma pergunta que espera resposta do usuário${sufixoDoUsuario()} no painel Pendências. Mesmo id substitui.\n\n${regra()}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '<tarefa>-<palavra>, minúsculas, sem espaço (ex.: site-publicar)' },
        tarefa: { type: 'string', description: 'Nome curto da tarefa ou projeto, até 30 caracteres, sem "·" (ex.: Site novo)' },
        pergunta: { type: 'string', description: 'A decisão, numa frase de até 140 caracteres (ex.: Publico a versão nova do site hoje?)' },
        opcoes: { type: 'array', items: { type: 'string' }, description: 'Respostas prontas, uma por botão' },
        recomendada: { type: 'string', description: 'A opção que você recomenda' },
        contexto: { type: 'string', description: 'O porquê, números e links (o painel mostra esmaecido)' },
        origem: { type: 'string', description: 'Sessão de origem, quando a pergunta veio de outra sessão' },
      },
      required: ['id', 'tarefa', 'pergunta'],
    },
  })
  await $.tool.register({
    name: 'pendencia_resolver',
    isDeferred: false,
    description:
      `Tira uma pendência do painel quando o usuário${sufixoDoUsuario()} respondeu pelo chat (ou "cancelada: <motivo>"). Não use para resposta parcial, nem para mensagens "Pendência <id>: <resposta>", que já vieram do painel.`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, resposta: { type: 'string' } },
      required: ['id', 'resposta'],
    },
  })
  await $.command.register({
    name: 'pendencias',
    description: 'Lista as suas pendências; /pendencias <id> <resposta> responde; /pendencias desligar|ligar',
    argumentHint: '[<id> <resposta> | desligar | ligar]',
  })
  if (!ctx.desligado) await abrirPainel($, guardada.length)
  // As idades ("há 3 h") só mudam num redesenho: um por minuto. A recarga do mod derruba o timer e o religa.
  $.clock.every(60000, () => $.ui.invalidate('ui.render'))
}

async function detectar($: EngineInterface, cwd: string, tentativa: number) {
  const teste = await $.env.get('PENDENCIAS_TESTE')
  if (teste) {
    // shortcut: liga fora da sessão alvo só para teste, com store separado; não usar na sessão real.
    ctx.chave = `teste:${teste}`
    return ativar($)
  }
  ctx.chave = cfg.sessao === '*' ? `pendencias:${cwd}` : 'pendencias'
  if (cfg.sessao === '*') return ativar($)
  const nome = await nomeDaSessao($)
  if (nome === cfg.sessao) return ativar($)
  // O nome pode ser gravado segundos depois do início (--resume); tenta por ~30 s.
  if (nome === undefined && tentativa < 10) $.clock.after(3000, () => void detectar($, cwd, tentativa + 1))
}

export const register: Register = (on, options) => {
  cfg.sessao = String(options.sessao ?? '').trim() || '*'
  cfg.quem = String(options.responsavel ?? '').trim()
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // Com '*', um `claude -p` na mesma pasta não pode encher a lista de quem está na tela.
    if (cfg.sessao !== '*' || e.isInteractive) await detectar($, e.cwd, 0)
    return r
  })

  // /clear: session.end (reason clear) e nenhum session.start depois. O classic.SessionStart
  // pode ser pulado por política da organização, por isso o timer.
  on('session.end', async ($, e, next) => {
    const r = await next(e)
    if (ctx.ativo && e.reason === 'clear') $.clock.after(500, () => void recarregar($))
    return r
  })

  on('tool.call', { tool: 'mcp__pendencias-gestor__pendencia_registrar' }, async ($, e, next) => {
    if (!ctx.ativo) return next(e)
    if (e.agentId !== undefined) return { deny: foraDaSessao() }
    if (ctx.desligado) return { result: desligadoTexto() }
    const a = e as unknown as Partial<Pendencia> & { opcoes?: unknown }
    if (!a.id || !a.tarefa || !a.pergunta) return { deny: 'id, tarefa e pergunta são obrigatórios' }
    const erro = formatoInvalido(String(a.id).trim().toLowerCase(), String(a.tarefa).trim(), String(a.pergunta).trim())
    if (erro) return { deny: `Não registrei: ${erro} Chame pendencia_registrar de novo corrigido.` }
    const p: Pendencia = {
      id: String(a.id).trim().toLowerCase(),
      tarefa: String(a.tarefa).trim(),
      pergunta: String(a.pergunta).trim(),
      opcoes: Array.isArray(a.opcoes) ? a.opcoes.map(String).filter(Boolean) : [],
      recomendada: a.recomendada ? String(a.recomendada) : undefined,
      contexto: a.contexto ? String(a.contexto) : undefined,
      origem: a.origem ? String(a.origem) : undefined,
      criadaEm: await $.clock.now(),
    }
    const atual = await read($, lista)
    const velha = atual.find(x => x.id === p.id)
    if (velha) p.criadaEm = velha.criadaEm // substituir não muda a ordem
    const nova = await salvar($, l => [...l.filter(x => x.id !== p.id), p], !velha)
    return { result: `Pendência ${p.id} ${velha ? 'atualizada' : 'registrada'}. Abertas: ${nova.length}.` }
  })

  on('tool.call', { tool: 'mcp__pendencias-gestor__pendencia_resolver' }, async ($, e, next) => {
    if (!ctx.ativo) return next(e)
    if (e.agentId !== undefined) return { deny: foraDaSessao() }
    if (ctx.desligado) return { result: desligadoTexto() }
    const a = e as unknown as { id?: string; resposta?: string }
    const id = String(a.id ?? '').trim()
    const p = await retirar($, id, String(a.resposta ?? ''))
    const n = (await read($, lista)).length
    if (p) return { result: `Pendência ${id} resolvida. Abertas: ${n}.` }
    const antigas = ((await $.store.get(`${ctx.chave}:resolvidas`)) as Resolvida[] | undefined) ?? []
    const r = [...antigas].reverse().find(x => x.id === id)
    return {
      result: r
        ? `Nada a fazer: a pendência ${id} já foi respondida ("${r.resposta}") e saiu da lista. Abertas: ${n}.`
        : `Não há pendência ${id} aberta. Abertas: ${n}.`,
    }
  })

  on('command.run', { command: 'pendencias' }, async ($, e) => {
    const args = e.args.trim()
    if (args === 'desligar' || args === 'ligar') {
      ctx.desligado = args === 'desligar'
      await $.store.set(`${ctx.chave}:desligado`, ctx.desligado)
      await update($, ligado, () => !ctx.desligado)
      const n = (await read($, lista)).length
      if (ctx.desligado) {
        await $.ui.close({ id: PANE })
        await update($, painelVisivel, () => false)
        return { text: `Mod Pendências desligado: painel, faixa e regra fora. ${n === 1 ? 'A pendência aberta fica guardada' : `As ${n} pendências abertas ficam guardadas`}; /pendencias ligar religa.` }
      }
      await abrirPainel($, n)
      return { text: `Mod Pendências ligado. Abertas: ${n}.` }
    }
    if (ctx.desligado) return { text: 'O mod Pendências está desligado. /pendencias ligar religa.' }
    if (args) {
      const [id = '', ...resto] = args.split(/\s+/)
      const ok = await responder($, id, resto.join(' '))
      return { text: ok ? `Pendência ${id} respondida.` : `Pendência ${id} não está aberta, ou faltou a resposta.` }
    }
    const l = await read($, lista)
    await abrirPainel($, l.length, true)
    if (l.length === 0) return { text: 'Nenhuma pendência.' }
    const linhas = l.map(p => {
      const ops = p.opcoes.length ? `\n   opções: ${p.opcoes.join(' | ')}` : ''
      const rec = p.recomendada ? `\n   recomendo: ${p.recomendada}` : ''
      return `• ${p.id} [${p.tarefa}] ${p.pergunta}${rec}${ops}`
    })
    return { text: `Pendências (${l.length}):\n${linhas.join('\n')}\n\nResponda: /pendencias <id> <resposta> · /pendencias desligar tira o painel` }
  })

  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!ctx.ativo || ctx.desligado) return r
    return { sections: [...r.sections, { id: 'pendencias-gestor:regra', text: regra(), scope: 'session' as const }] }
  })

  // Fechar no × (ou Esc): a faixa volta a aparecer.
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE) await update($, painelVisivel, () => false)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!(await read($, ligado))) return next(e)
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const l = await read($, lista)
    const sel = await read($, selecionada)
    const agora = await $.clock.now()
    const largura = Math.max(20, e.props.bodyColumns - 1)
    // celular ou painel estreito: pergunta inteira, opções antes do contexto
    const estreita = e.surface === 'mobile' || e.props.bodyColumns < 60
    const idx = l.findIndex(x => x.id === sel)
    const p = l[idx]

    if (!p) {
      if (l.length === 0) {
        const res = ((await $.store.get(`${ctx.chave}:resolvidas`)) as Resolvida[] | undefined) ?? []
        const ult = res[res.length - 1]
        return (
          <Box flexDirection="column" gap={1}>
            <Text bold>Pendências (0)</Text>
            <Text color="success">Nada esperando você.</Text>
            {ult && (
              <Text dimColor>{corta(`última: ${ult.id} → "${ult.resposta}" · ${quando(ult.resolvidaEm, agora)}`, largura)}</Text>
            )}
            <Text dimColor>o painel reabre sozinho quando chegar pendência nova</Text>
          </Box>
        )
      }
      return (
        <Box flexDirection="column" gap={1}>
          <Box>
            <Text bold>Pendências ({l.length})</Text>
            <Text dimColor>{`  mais antiga ${quando(l[0]?.criadaEm ?? agora, agora)}`}</Text>
          </Box>
          <Box flexDirection="column">
            {l.map(x => {
              const velha = agora - x.criadaEm > 24 * 3600000
              return (
                <Button key={`p-${x.id}`} plain onPress={() => update($, selecionada, () => x.id)}>
                  {`▸ ${estreita ? x.pergunta : corta(x.pergunta, largura - 2)}\n  `}
                  <Text dimColor>{`${tarefaCurta(x.tarefa)} · `}</Text>
                  <Text color={velha ? 'warning' : undefined} dimColor={!velha}>
                    {idade(x.criadaEm, agora)}
                  </Text>
                  {x.recomendada ? <Text color="success">{estreita ? ' · ★' : ' · ★ recomendação'}</Text> : ''}
                </Button>
              )
            })}
          </Box>
          <Box flexDirection="column">
            <Text dimColor>{'─'.repeat(largura)}</Text>
            <Text dimColor>× fecha o painel · /pendencias desligar</Text>
          </Box>
        </Box>
      )
    }

    const anterior = l[idx - 1]
    const proxima = l[idx + 1]
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>{p.tarefa}</Text>
          <Text dimColor>
            {`id ${p.id} · ${quando(p.criadaEm, agora)} · ${idx + 1} de ${l.length}${p.origem ? ` · via ${p.origem}` : ''}`}
          </Text>
        </Box>
        <Text bold>{p.pergunta}</Text>
        {!estreita && p.contexto && <Text dimColor>{p.contexto}</Text>}
        {p.recomendada && <Text color="success">★ Recomendo: {p.recomendada}</Text>}
        {p.opcoes.length > 0 && (
          <Box flexDirection="column">
            {p.opcoes.map((op, i) => (
              <Button
                key={`op-${i}`}
                plain
                label={`${op === p.recomendada ? '★' : ' '} ${op}`}
                hotkey={i < 9 ? String(i + 1) : undefined}
                variant={op === p.recomendada ? 'primary' : undefined}
                onPress={() => void responder($, p.id, op)}
              />
            ))}
          </Box>
        )}
        {estreita && p.contexto && <Text dimColor>{p.contexto}</Text>}
        <Box borderStyle="round" paddingX={1}>
          <Input key="livre" rows={3} placeholder="outra resposta…" submitLabel="responder" onSubmit={v => void responder($, p.id, v)} />
        </Box>
        <Box gap={3}>
          <Button key="voltar" plain label="‹ Voltar" onPress={() => update($, selecionada, () => null)} />
          {anterior && <Button key="anterior" plain label="↑ anterior" onPress={() => update($, selecionada, () => anterior.id)} />}
          {proxima && <Button key="proxima" plain label="↓ próxima" onPress={() => update($, selecionada, () => proxima.id)} />}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!(await read($, ligado)) || e.props.hasSurvey) return next(e)
    const l = await read($, lista)
    // S1: com o painel à vista a faixa só repetiria o título dele.
    if (l.length === 0 || (await read($, painelVisivel))) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const agora = await $.clock.now()
    const n = l.length
    const desde = quando(l[0]?.criadaEm ?? agora, agora)
    const estreita = e.props.bodyColumns < 60
    return (
      <Box gap={2}>
        <Text>
          <Text color="warning">{`⚑ ${n} ${n === 1 ? 'pendência' : 'pendências'}`}</Text>
          <Text dimColor>{estreita ? ` · ${idade(l[0]?.criadaEm ?? agora, agora)}` : ` · mais antiga ${desde}`}</Text>
        </Text>
        <Button key="abrir" label="ver" onPress={() => abrirPainel($, n, true)} />
      </Box>
    )
  })
}
