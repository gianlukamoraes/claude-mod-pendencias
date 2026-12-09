import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const REG = 'mcp__pendencias-gestor__pendencia_registrar'
const RES = 'mcp__pendencias-gestor__pendencia_resolver'
const HOME = '/home/u'

const PANE = {
  plugin: 'pendencias-gestor',
  component: 'Pane',
  requestId: 'pendencias',
  props: {
    title: 'Pendências',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

type Mundo = { nome: string | undefined; env?: Record<string, string>; store?: Record<string, unknown>; colocado?: boolean }

// O engine embaixo do plugin: sessão "s1" com o nome dado em ~/.claude/sessions/1.json.
function mundo(on: On, m: Mundo) {
  const relogio = mock.clock(on, { now: 1000 })
  const chamadas = { tools: [] as string[], descricoes: [] as string[], comandos: [] as string[], prompts: [] as string[], aberturas: 0 }
  mock.env(on, { HOME, ...(m.env ?? {}) })
  mock.store(on, m.store ?? {})
  on('session.id', () => ({ value: 's1' }))
  let consultas = 0
  on('fs.list', () => {
    consultas += 1
    return { value: [{ name: '1.json', kind: 'file', size: 10, mtimeMs: 0, isLink: false }] }
  })
  on('fs.read', () => ({ value: JSON.stringify({ sessionId: 's1', ...(m.nome ? { name: m.nome } : {}) }) }))
  on('tool.register', (_, e) => {
    chamadas.tools.push(e.name)
    chamadas.descricoes.push(e.description)
    return { value: { tool: `mcp__pendencias-gestor__${e.name}` } }
  })
  on('command.register', (_, e) => {
    chamadas.comandos.push(e.name)
    return { value: { command: e.name } }
  })
  on('ui.open', () => {
    chamadas.aberturas += 1
    return { value: m.colocado === false ? { isPlaced: false as const, reason: 'narrow' as const } : { isPlaced: true as const } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    chamadas.prompts.push(e.text)
    return { text: e.text }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'base', text: 'base', scope: 'shared' }] }))
  return Object.assign(chamadas, { relogio, consultas: () => consultas })
}

const COMPOSE = { model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as const

const CMD = { command: 'pendencias', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 60 } } as const

const START = { cwd: '/w', surface: 'terminal', isInteractive: true } as const
const SESSAO_GESTOR = { options: { sessao: 'gestor', responsavel: 'Ana' } }

test('por padrão, liga na sessão sem nome e guarda a lista pela pasta', async ($, on) => {
  const c = mundo(on, { nome: undefined })
  await $.session.start(START)
  expect(c.tools).toEqual(['pendencia_registrar', 'pendencia_resolver'])
  await c.relogio.advance(3000)
  expect(c.consultas()).toBe(0)

  const r = await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?' })
  expect(r.result).toBe('Pendência site-publicar registrada. Abertas: 1.')

  const regra = (await $.prompt.compose(COMPOSE)).sections.find(s => s.id === 'pendencias-gestor:regra')?.text ?? ''
  expect(regra).toContain('ao usuário vira')
  expect(regra).not.toContain('ao usuário (')
  expect(c.descricoes[0]).toContain('ao usuário vira')
  expect(c.descricoes[1]).toContain('quando o usuário respondeu')
  const bloqueada = await $.tool.call({ tool: RES, id: 'site-publicar', resposta: 'sim', agentId: 'fork-1' })
  expect(bloqueada.deny ?? bloqueada.text ?? '').toContain('no turno principal da sessão,')
})

test('por padrão, uma sessão sem tela (claude -p) fica inerte', async ($, on) => {
  const c = mundo(on, { nome: undefined })
  await $.session.start({ ...START, surface: null, isInteractive: false })
  expect(c.tools).toEqual([])
})

test('por padrão, a lista vem da chave da pasta, não da chave do gestor', async ($, on) => {
  mundo(on, {
    nome: undefined,
    store: {
      'pendencias:/w': [{ id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Da pasta?', opcoes: [], criadaEm: 1 }],
      pendencias: [{ id: 'outra-sessao', tarefa: 'Outra', pergunta: 'Do gestor?', opcoes: [], criadaEm: 1 }],
    },
  })
  await $.session.start(START)
  const texto = (await $.command.run({ ...CMD, args: '' })).text ?? ''
  expect(texto).toContain('site-publicar')
  expect(texto).not.toContain('outra-sessao')
})

test('na sessão gestor: registra, lista a mais antiga primeiro, clique responde e sai da lista', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  expect(c.tools).toEqual(['pendencia_registrar', 'pendencia_resolver'])
  expect(c.comandos).toEqual(['pendencias'])

  await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?', opcoes: ['sim, publique', 'não'], recomendada: 'sim, publique' })
  await $.tool.call({ tool: REG, id: 'app-login', tarefa: 'App', pergunta: 'Ativo o novo login?' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Pendências \(2\)/ }))?.text).toBe('Pendências (2)')
    const linhas = await ui.findAll({ type: 'Button' })
    expect(linhas.map(b => b.key)).toEqual(['p-site-publicar', 'p-app-login'])
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'p-site-publicar' })
  expect((await ui.find({ type: 'Text', text: /Publico a versão/ }))?.text).toBe('Publico a versão nova do site hoje?')
  expect((await ui.find({ type: 'Text', text: /Recomendo/ }))?.text).toBe('★ Recomendo: sim, publique')
  expect(await ui.find({ key: 'livre' })).toBeDefined()
  await ui.press({ key: 'op-0' })
  await c.relogio.advance(1)
  expect(c.prompts).toEqual(['Pendência site-publicar: sim, publique'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['p-app-login'])

  // texto livre
  await ui.press({ key: 'p-app-login' })
  await ui.input({ key: 'livre', text: 'ative amanhã' })
  await c.relogio.advance(1)
  expect(c.prompts).toEqual(['Pendência site-publicar: sim, publique', 'Pendência app-login: ative amanhã'])
  expect((await ui.find({ type: 'Text', text: /Nada esperando/ }))?.text).toBe('Nada esperando você.')
  await ui.unmount()

  // a regra entra no prompt
  const composto = await $.prompt.compose(COMPOSE)
  expect(composto.sections.map(s => s.id)).toEqual(['base', 'pendencias-gestor:regra'])
})

test('pendencia_resolver tira o item e /pendencias responde por texto', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'a-1', tarefa: 'A', pergunta: 'P1?' })
  await $.tool.call({ tool: REG, id: 'b-1', tarefa: 'B', pergunta: 'P2?' })

  const r = await $.tool.call({ tool: RES, id: 'a-1', resposta: 'sim' })
  expect(r.result).toBe('Pendência a-1 resolvida. Abertas: 1.')
  const de_novo = await $.tool.call({ tool: RES, id: 'a-1', resposta: 'sim' })
  expect(String(de_novo.result)).toBe('Nada a fazer: a pendência a-1 já foi respondida ("sim") e saiu da lista. Abertas: 1.')

  const lista = await $.command.run({ ...CMD, args: '' })
  expect(lista.text).toContain('b-1 [B] P2?')
  const resp = await $.command.run({ ...CMD, args: 'b-1 depois de amanhã' })
  expect(resp.text).toBe('Pendência b-1 respondida.')
  await c.relogio.advance(1)
  expect(c.prompts).toEqual(['Pendência b-1: depois de amanhã'])
  expect((await $.command.run({ ...CMD, args: '' })).text).toBe('Nenhuma pendência.')
})

test('persistência na sessão nomeada: a lista volta da chave pendencias', SESSAO_GESTOR, async ($, on) => {
  mundo(on, {
    nome: 'gestor',
    store: { pendencias: [{ id: 'x-1', tarefa: 'X', pergunta: 'Guardada?', opcoes: [], criadaEm: 1 }] },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['p-x-1'])
  await ui.unmount()
})

test('em outra sessão o mod fica inerte', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'site' })
  await $.session.start(START)
  expect(c.tools).toEqual([])
  expect(c.comandos).toEqual([])
  const composto = await $.prompt.compose(COMPOSE)
  expect(composto.sections.map(s => s.id)).toEqual(['base'])
})

test('0.3: sessão e responsável vêm do userConfig', { options: { sessao: 'coord', responsavel: 'Ana' } }, async ($, on) => {
  const c = mundo(on, { nome: 'coord' })
  await $.session.start(START)
  expect(c.tools).toEqual(['pendencia_registrar', 'pendencia_resolver'])
  const regra = (await $.prompt.compose(COMPOSE)).sections.find(s => s.id === 'pendencias-gestor:regra')?.text ?? ''
  expect(regra).toContain('Pendências do usuário (Ana)')
  expect(regra).toContain('ao usuário (Ana)')
  expect(c.descricoes[0]).toContain('ao usuário (Ana)')
  expect(c.descricoes[1]).toContain('quando o usuário (Ana) respondeu')
})

test('0.3: com outra sessão configurada, a sessão gestor fica inerte', { options: { sessao: 'coord' } }, async ($, on) => {
  const c = mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  expect(c.tools).toEqual([])
})

test('subagente ou fork especulativo não mexe nas pendências', SESSAO_GESTOR, async ($, on) => {
  mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'a-1', tarefa: 'A', pergunta: 'P1?' })
  const r = await $.tool.call({ tool: RES, id: 'a-1', resposta: 'sexta', agentId: 'fork-1' })
  expect(r.deny ?? r.text ?? '').toContain('turno principal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['p-a-1'])
  await ui.unmount()
})

test('depois do /clear a lista volta do store', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'gestor' })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'a-1', tarefa: 'A', pergunta: 'P1?' })
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's2' } })
  await c.relogio.advance(600)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['p-a-1'])
  await ui.unmount()
})

test('/pendencias desligar e ligar', SESSAO_GESTOR, async ($, on) => {
  mundo(on, { nome: 'gestor' })
  // o desenho do engine quando o mod passa adiante
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'a-1', tarefa: 'A', pergunta: 'P1?' })

  expect((await $.command.run({ ...CMD, args: 'desligar' })).text).toContain('desligado')
  const r = await $.tool.call({ tool: REG, id: 'b-1', tarefa: 'B', pergunta: 'P2?' })
  expect(String(r.result)).toContain('desligado')
  expect((await $.prompt.compose(COMPOSE)).sections.map(x => x.id)).toEqual(['base'])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()

  expect((await $.command.run({ ...CMD, args: 'ligar' })).text).toBe('Mod Pendências ligado. Abertas: 1.')
  expect((await $.prompt.compose(COMPOSE)).sections.map(x => x.id)).toEqual(['base', 'pendencias-gestor:regra'])
  const ui2 = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui2.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['p-a-1'])
  await ui2.unmount()
})

const BANDA = {
  plugin: 'pendencias-gestor',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

test('formato (S5): recusa id, tarefa e pergunta fora do padrão; id em maiúsculas vira minúsculas', SESSAO_GESTOR, async ($, on) => {
  mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  const idRuim = await $.tool.call({ tool: REG, id: 'meu id', tarefa: 'Site novo', pergunta: 'Publico?' })
  expect(idRuim.deny ?? '').toContain('<tarefa>-<palavra>')
  const tarefaRuim = await $.tool.call({ tool: REG, id: 'app-login', tarefa: 'App · revisão do login', pergunta: 'Publico?' })
  expect(tarefaRuim.deny ?? '').toContain('sem "·"')
  const longa = await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'x'.repeat(200) })
  expect(longa.deny ?? '').toContain('mova o porquê')
  const ok = await $.tool.call({ tool: REG, id: 'site-Publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?' })
  expect(ok.result).toBe('Pendência site-publicar registrada. Abertas: 1.')
})

test('lista (S2): pergunta em cima, tarefa curta, idade e ★; S7: resolver não reabre o painel', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  const abriuNoInicio = c.aberturas
  await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?', opcoes: ['sim', 'não'], recomendada: 'sim' })
  expect(c.aberturas).toBe(abriuNoInicio + 1)
  await $.tool.call({ tool: REG, id: 'app-login', tarefa: 'App', pergunta: 'Ativo o novo login?' })
  await c.relogio.advance(3 * 3600000)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /mais antiga há 3 h/ }))?.text).toContain('mais antiga há 3 h')
  const linha = await ui.find({ key: 'p-site-publicar' })
  expect(linha?.text).toContain('▸ Publico a versão nova do site hoje?')
  expect(linha?.text).toContain('Site novo · ')
  expect(linha?.text).toContain('★ recomendação')
  expect((await ui.find({ key: 'p-app-login' }))?.text).not.toContain('★')
  expect((await ui.find({ type: 'Text', text: /desligar/ }))?.text).toBe('× fecha o painel · /pendencias desligar')

  // detalhe com navegação
  await ui.press({ key: 'p-site-publicar' })
  expect((await ui.find({ type: 'Text', text: /1 de 2/ }))?.text).toContain('id site-publicar')
  expect((await ui.find({ key: 'op-0' }))?.text).toContain('★ sim')
  await ui.press({ key: 'proxima' })
  expect((await ui.find({ type: 'Text', text: /2 de 2/ }))?.text).toContain('id app-login')
  await ui.press({ key: 'voltar' })
  expect(await ui.find({ key: 'p-app-login' })).toBeDefined()
  await ui.unmount()

  const antes = c.aberturas
  await $.tool.call({ tool: RES, id: 'app-login', resposta: 'sim' })
  expect(c.aberturas).toBe(antes) // ui.panes() vazio: o painel estava fechado e continua
})

test('faixa (S1): some com o painel à vista', SESSAO_GESTOR, async ($, on) => {
  mundo(on, { nome: 'gestor' })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?' })
  const ui = await $.ui.mount({ ...BANDA, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('faixa (S1): curta, com idade, quando o painel não está à vista', SESSAO_GESTOR, async ($, on) => {
  const c = mundo(on, { nome: 'gestor', colocado: false })
  await $.session.start(START)
  await $.tool.call({ tool: REG, id: 'site-publicar', tarefa: 'Site novo', pergunta: 'Publico a versão nova do site hoje?' })
  await $.tool.call({ tool: REG, id: 'app-login', tarefa: 'App', pergunta: 'Ativo o novo login?' })
  await c.relogio.advance(2 * 3600000)
  const larga = await $.ui.mount({ ...BANDA, surface: 'terminal' })
  expect((await larga.find({ type: 'Text', text: /mais antiga há 2 h/ }))?.text).toContain('⚑ 2 pendências')
  await larga.unmount()
  const estreita = await $.ui.mount({ ...BANDA, surface: 'terminal', props: { ...BANDA.props, bodyColumns: 44 } })
  const t = (await estreita.find({ type: 'Text', text: /⚑/ }))?.text ?? ''
  expect(t).toContain('⚑ 2 pendências · 2 h')
  expect(t).not.toContain('mais antiga')
  await estreita.unmount()
})

test('celular: pergunta inteira na lista, ★ curta e opções antes do contexto', SESSAO_GESTOR, async ($, on) => {
  mundo(on, { nome: 'gestor' })
  await $.session.start(START)
  const longa = 'Posso atualizar a página inicial do site amanhã de manhã, antes de enviar o link para a equipe de revisão?'
  await $.tool.call({ tool: REG, id: 'site-atualizar', tarefa: 'Site novo', pergunta: longa, contexto: 'porque sim', opcoes: ['Pode', 'Não'], recomendada: 'Pode' })
  const ui = await $.ui.mount({ ...PANE, surface: 'mobile', props: { ...PANE.props, bodyColumns: 40 } })
  expect((await ui.find({ type: 'Button', key: 'p-site-atualizar' }))?.text).toContain(longa)
  expect((await ui.find({ type: 'Text', text: /recomendação/ }))).toBeUndefined()
  await ui.press({ key: 'p-site-atualizar' })
  const ordem = (await ui.findAll({})).map(n => n.key ?? n.text).filter(k => k === 'op-1' || k === 'porque sim')
  expect(ordem).toEqual(['op-1', 'porque sim'])
  await ui.unmount()
})
