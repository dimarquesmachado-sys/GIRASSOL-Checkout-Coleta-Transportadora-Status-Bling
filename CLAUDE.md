# CLAUDE.md — como trabalhar neste repositório (App de Expedição, Magazine Girassol)

O que o app é, o que nunca pode quebrar e as regras de revisão estão no [`AGENTS.md`](AGENTS.md) — **leia inteiro antes de
mexer**. Este arquivo existe porque é ele que toda conversa do Claude lê ao começar.

## Antes de escrever: o quadro das conversas (o dono — 23/12/2026)

"De um jeito de fazer q as conversas nao colidam e q vc consiga ler e outras consigam ler o q se esta fazendo aqui."
Várias conversas trabalham ao mesmo tempo nos quatro repositórios do dono (Mover-Pedidos, Devoluções, Shopee e este) e não
se enxergam; o que todas enxergam é o GitHub. O quadro mora no **Mover-Pedidos** (`scripts/quadro.js`, com `gh`) e vale pros
quatro — clone o Mover-Pedidos se a conversa ainda não o tem.

- **Ao começar e antes de cada tarefa:** `node scripts/quadro.js ver` — o que as outras conversas fizeram e estão fazendo.
- **Antes da 1ª linha:** `node scripts/quadro.js pegar --repo expedicao --o-que "…" --conversa "…" <arquivos e fichas>`.
  **Colidiu, não avance:** pegue outra coisa, espere o PR do outro entrar, ou diga ao dono.
- **No PR:** `Quadro: #N` no corpo. **Terminou ou desistiu:** `node scripts/quadro.js soltar N`.
- A regra inteira está no `CLAUDE.md` do Mover-Pedidos ("O quadro das conversas"). O que já foi feito da auditoria do Codex de
  dezembro (qual PR tratou cada ficha A001–A354) está lá também: `docs/AUDITORIA-CODEX-2026-12-ESTADO.md`.

## O fluxo (do dono — vale pra todo PR)

- Nunca direto na `main`. Branch → PR com o título **"PR #NNN — …"** → o Codex revisa a cada push → **o dono mergeia**.
- **`npm test` antes de todo push** (`node test/roda-testes.js`). Vermelho não sobe.
- `git add` arquivo por arquivo, pelo nome — nunca `git add -A`. Nunca force-push.
- Um assunto por PR. Pedido novo com PR aberto = PR novo.
- Nenhuma rota, teste ou log devolve chave, senha ou token — nem um pedaço.
- Com o dono: português do Brasil, em poucas linhas; toda vez que falar em merge, a URL completa do PR, conferida na hora.
