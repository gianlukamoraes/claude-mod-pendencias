export type Pendencia = {
  id: string
  tarefa: string
  pergunta: string
  opcoes: string[]
  recomendada?: string
  contexto?: string
  origem?: string
  criadaEm: number
}

export type Resolvida = { id: string; tarefa: string; pergunta: string; resposta: string; resolvidaEm: number }

declare module 'claude-code' {
  interface PluginState {
    'pendencias-gestor': {
      lista: Shaped<Pendencia[]>
      selecionada: string | null
      ligado: boolean
      painelVisivel: boolean
    }
  }
}
