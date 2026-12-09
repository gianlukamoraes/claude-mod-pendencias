# Pendências: mod do Claude Code (LEIA-ME)

## O que é

Quando o Claude precisa de uma decisão sua, a pergunta vai para um painel ao lado do chat, em vez de se perder no meio da conversa. O painel se chama "Pendências (N)" e mostra a pergunta mais antiga primeiro.

- Ao clicar numa pendência, você vê a pergunta inteira, a recomendação do Claude (★), um botão para cada resposta pronta e um campo para escrever outra resposta.
- A sua resposta volta para a mesma sessão como uma mensagem sua ("Pendência <id>: <resposta>"), e o item sai da lista.
- Se o painel estiver fechado, aparece uma faixa acima do prompt ("⚑ 2 pendências").
- As pendências ficam guardadas mesmo depois de `/clear` ou de reiniciar o Claude Code. Cada pasta de trabalho tem a sua lista.

Precisa do Claude Code com suporte a mods (plugins com `hooks/register.tsx`). Testado na versão 2.1.340.

## Instalar

1. No terminal, rode:

       claude plugin marketplace add gianlukamoraes/claude-mod-pendencias
       claude plugin install pendencias-gestor@pendencias

2. Opcional: para o seu nome aparecer nos textos, rode `/plugin configure pendencias-gestor@pendencias` dentro do Claude Code e preencha "Seu nome" (`responsavel`). Pelo terminal: `claude plugin install pendencias-gestor@pendencias --config responsavel=SeuNome`.
3. Abra uma sessão nova do Claude Code, ou dê `/clear` na que já estiver aberta.

Para atualizar depois: `claude plugin marketplace update pendencias` e abra uma sessão nova.

## Usar

Trabalhe normalmente. Quando o Claude fizer uma pergunta, ela aparece no painel. Você também pode pedir: "registre isso como pendência".

- `/pendencias` lista as perguntas abertas em texto e abre o painel. É útil em tela estreita.
- `/pendencias desligar` tira o painel, a faixa e a regra. As pendências abertas ficam guardadas.
- `/pendencias ligar` religa o mod.

## Responder

Você pode responder de três jeitos:

- **No painel:** clique na pendência e aperte uma das opções (ou o número dela), ou escreva no campo "outra resposta…".
- **Pelo comando:** `/pendencias <id> <resposta>`. Exemplo: `/pendencias site-publicar sim, hoje`.
- **No chat:** responda normalmente. O Claude tira a pendência da lista sozinho.

## Configurar (opcional)

| Opção | Padrão | O que faz |
|---|---|---|
| Sessão (`sessao`) | `*` | `*` liga o mod em qualquer sessão. Se você puser um nome, o mod liga só na sessão aberta com `claude -n <nome>` |
| Seu nome (`responsavel`) | vazio | Aparece nos textos ("o usuário (Ana)") |

Duas sessões abertas na mesma pasta dividem a mesma lista.

## Desinstalar

    claude plugin uninstall pendencias-gestor@pendencias
    claude plugin marketplace remove pendencias

## Licença

MIT. Veja o arquivo [LICENSE](LICENSE).
