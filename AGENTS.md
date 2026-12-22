# AGENTS.md

Guidance for AI coding agents working in this repo.

- **Installing for a user?** Follow [`llms-install.md`](llms-install.md), step by step.
- **Stack:** TypeScript on Cloudflare Workers. MCP over Streamable HTTP via `agents/mcp/server` + `@modelcontextprotocol/server` v2, OAuth via `@cloudflare/workers-oauth-provider`, Workers AI embeddings, Vectorize, D1 (SQLite + FTS5), GitHub REST API.
- **Layout:** `src/tools.ts` (MCP tools and server instructions), `src/vault.ts` (write rules), `src/paths.ts` (path validation and guards), `src/index-store.ts` (indexing and search), `src/github.ts` (repo access), `src/auth.ts` (OAuth pages, webhook, admin endpoints), `src/config.ts` (per-vault conventions).
- **Checks before you finish:** `npm test` and `npx tsc --noEmit`.
- **Never weaken the guards** in `src/paths.ts` and `src/vault.ts` without a test that proves the new behaviour is safe: no delete tool, sha-checked edits, the protected folder, read-only templates and agent files, and the `<%` (Templater code) block. They exist because note content and web pages can carry prompt injection.
- **Vault conventions belong in `VAULT_CONFIG`**, not in code. Don't hardcode folder names.
- **Search changes:** run the retrieval eval (`eval/run.mjs`) before and after, and report the numbers.
- `wrangler.jsonc`, `eval/golden.json` and `eval/results/` are personal and gitignored. Never commit them.
