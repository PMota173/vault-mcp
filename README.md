# vault-mcp

Servidor MCP remoto do vault do Obsidian do Pedro. Cloudflare Workers (plano grátis) + GitHub como fonte da verdade.
Design: `docs/superpowers/specs/2026-12-22-vault-mcp-design.md`.

## Como funciona

- `/mcp` — endpoint MCP (OAuth obrigatório; só o usuário GitHub em `ALLOWED_GITHUB_ID`).
- `/authorize`, `/callback`, `/token`, `/register` — OAuth (consentimento por cliente, login com GitHub).
- `/webhook/github` — push no repo reindexa os arquivos alterados (assinatura HMAC).
- `/admin/reindex` — reindexação em lotes de 10 (mesma assinatura). Cron diário às 06:00 UTC faz o mesmo.
- Toda escrita vira commit `vault-mcp: <ação> <arquivo>`. Desfazer: `git revert`.

## Conectar

- claude.ai / app / Desktop: Configurações → Conectores → Adicionar conector personalizado → `<PUBLIC_URL>/mcp`.
- Claude Code: `claude mcp add --transport http vault <PUBLIC_URL>/mcp`.

## Setup (uma vez)

1. `npx wrangler login`
2. Recursos: `npx wrangler kv namespace create OAUTH_KV`, `npx wrangler d1 create vault-mcp`,
   `npx wrangler vectorize create vault-mcp --dimensions=1024 --metric=cosine` e, **antes de indexar**,
   `npx wrangler vectorize create-metadata-index vault-mcp --property-name=folder --type=string` (idem `type`);
   copie `wrangler.example.jsonc` para `wrangler.jsonc` e coloque os ids nele.
3. Schema: `npx wrangler d1 execute vault-mcp --remote --file schema.sql`
4. `npx wrangler deploy` uma vez para descobrir a URL; ponha em `PUBLIC_URL` no `wrangler.jsonc`.
5. GitHub OAuth App (https://github.com/settings/applications/new): callback `<PUBLIC_URL>/callback`.
6. Fine-grained PAT (https://github.com/settings/personal-access-tokens/new): só o repo do vault, *Contents: Read and write*. **Expira** — anote a data.
7. Secrets: `GITHUB_TOKEN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_ID` (`gh api user --jq .id`),
   `WEBHOOK_SECRET`, `CONSENT_SECRET` (`openssl rand -hex 32`) via `npx wrangler secret put NOME`.
8. `npx wrangler deploy`, webhook de push no repo apontando para `<PUBLIC_URL>/webhook/github` com o `WEBHOOK_SECRET`.
9. Índice inicial: `WEBHOOK_SECRET=... node scripts/reindex.mjs <PUBLIC_URL>`.

## Eval de busca

`WEBHOOK_SECRET=... node eval/run.mjs <PUBLIC_URL>` roda as perguntas de `eval/golden.json` (copie de `eval/golden.example.json` e troque pelas suas; fica fora do git por ser pessoal) em cada configuração e grava Recall@1/3/5 e MRR em `eval/results/<data>.md`. Acrescente perguntas reais ao golden set conforme usar.

## Manutenção

- **PAT expirado**: escritas e indexação falham com 401. Gere outro e `npx wrangler secret put GITHUB_TOKEN`.
- **Conflito de merge no Obsidian**: o obsidian-git para de sincronizar e mostra aviso; resolva o conflito no PC.
- Busca: padrão só semântica, sem reranker (venceu o eval de 2026-12-22). Mudar: vars `SEARCH_MODE` (`semantic` | `hybrid` | `keyword`) e `RERANK = "on"`. Rode o eval antes e depois. Trocar modelo de embedding: var `EMBED_MODEL`, índice Vectorize novo com a dimensão do modelo
  (embeddinggemma = 768) e `DELETE FROM notes` no D1 para forçar a reindexação; o hash dos trechos inclui o modelo.

## Travas de segurança (no servidor)

- Sem ferramenta de apagar; `Profissional/` só por `write_profissional`; escrita exige o sha atual.
- Texto com `<%` é recusado: o Templater executaria esse código no PC quando o Obsidian puxasse a nota.
- `Templates/`, `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.obsidian/` são somente leitura por MCP.
- 60 escritas/hora, 200 KB por escrita.

## Limite conhecido

- Se o Obsidian criar a nota do dia no PC e o MCP criar a mesma nota no GitHub antes do push (janela de ~10 min),
  o obsidian-git encontra conflito e para de sincronizar até você resolver.
- Testes: `npm test`. Typecheck: `npx tsc --noEmit`.
