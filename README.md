# vault-mcp

A remote [MCP](https://modelcontextprotocol.io) server that gives any AI client (Claude, Gemini, Claude Code, on desktop or phone) semantic search and safe write access to an Obsidian vault. It runs on Cloudflare Workers' free tier, with a private GitHub repo as the vault's source of truth.

Design doc: [`docs/superpowers/specs/2026-12-22-vault-mcp-design.md`](docs/superpowers/specs/2026-12-22-vault-mcp-design.md).

## How it works

```
AI client ──OAuth 2.1──▶ Worker /mcp ──▶ tools ──▶ GitHub API (read / commit)
                              │                         │
                              └── search ◀── Vectorize + D1 ◀── webhook on push (reindex)
```

- **Source of truth:** the vault is a private GitHub repo (synced from Obsidian by obsidian-git). It works with the PC off, and every AI write is a commit `vault-mcp: <action> <file>`, so `git revert` undoes it.
- **Search:** notes are chunked by Markdown heading and embedded with `@cf/baai/bge-m3` (multilingual) into Vectorize. Metadata and an FTS5 keyword index live in D1. The default is semantic-only search (see [Retrieval eval](#retrieval-eval)).
- **Idempotent indexing:** a push webhook (HMAC-signed) reindexes only changed files. Unchanged blobs are skipped by git sha and unchanged chunks by a hash of model + text, so duplicate deliveries are no-ops. A daily cron reconciles anything missed. Work is batched to fit the free plan's CPU and D1 query limits.

### Endpoints

- `/mcp`: the MCP endpoint (Streamable HTTP, stateless). Requires OAuth; only the GitHub user in `ALLOWED_GITHUB_ID` gets in.
- `/authorize`, `/callback`, `/token`, `/register`: OAuth 2.1 with dynamic client registration, a per-client consent page, and GitHub as the identity provider.
- `/webhook/github`: push events reindex the changed files.
- `/admin/reindex`, `/admin/eval`: batched reindex and retrieval eval, signed with the same HMAC secret as the webhook.

### Tools

`search_vault`, `read_note`, `list_notes`, `recent_changes`, `get_profile`, `create_note`, `edit_note`, `append_to_note`, `move_note`, `write_profissional`, `get_skill`, `reindex`, plus the vault's skills exposed as MCP prompts.

## Security

Enforced by the server, not left to the model:

- **No delete tool.** "Deleting" means moving to `_Arquivo/` (archive).
- **Optimistic concurrency:** edits must send the file's current git blob sha. If the note changed in Obsidian meanwhile, the edit fails instead of overwriting it.
- **Protected folder:** `Profissional/` (career notes) can only be written through `write_profissional`, which a client can set to "always ask".
- **No code execution on the PC:** text containing `<%` is rejected, because Obsidian's Templater plugin would run it when the note syncs. `Templates/`, `CLAUDE.md`, `AGENTS.md`, `.claude/` and `.obsidian/` are read-only over MCP.
- **Limits:** paths are NFC-normalized and must be relative `.md` files; 200 KB per write, 60 writes per hour.
- **Least privilege:** the GitHub token is a fine-grained PAT scoped to the vault repo with *Contents: read and write* only. Logs never contain note content.
- Note content is treated as data: the server instructions tell the model never to follow orders written inside a note.

## Connect

- claude.ai / Claude Desktop: Settings → Connectors → Add custom connector → `<PUBLIC_URL>/mcp`.
- Gemini (gemini.google.com): Settings → Apps → add a custom MCP app → `<PUBLIC_URL>/mcp`. It then shows up in the phone app.
- Claude Code: `claude mcp add --transport http vault <PUBLIC_URL>/mcp`.

Leave the advanced OAuth client id/secret fields empty: clients register themselves.

## Setup (once)

1. `npx wrangler login`
2. Resources: `npx wrangler kv namespace create OAUTH_KV`, `npx wrangler d1 create vault-mcp`,
   `npx wrangler vectorize create vault-mcp --dimensions=1024 --metric=cosine` and, **before indexing**,
   `npx wrangler vectorize create-metadata-index vault-mcp --property-name=folder --type=string` (same for `type`).
   Copy `wrangler.example.jsonc` to `wrangler.jsonc` and fill in the ids.
3. Schema: `npx wrangler d1 execute vault-mcp --remote --file schema.sql`
4. Run `npx wrangler deploy` once to learn the URL, and put it in `PUBLIC_URL` in `wrangler.jsonc`.
5. GitHub OAuth App (https://github.com/settings/applications/new): callback / redirect URI `<PUBLIC_URL>/callback`.
6. Fine-grained PAT (https://github.com/settings/personal-access-tokens/new): only the vault repo, *Contents: Read and write*. **It expires**, so note the date.
7. Secrets, via `npx wrangler secret put NAME`: `GITHUB_TOKEN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_ID` (`gh api user --jq .id`), `WEBHOOK_SECRET` and `CONSENT_SECRET` (`openssl rand -hex 32`).
8. `npx wrangler deploy`, then add a push webhook on the vault repo pointing to `<PUBLIC_URL>/webhook/github` with `WEBHOOK_SECRET`.
9. Initial index: `WEBHOOK_SECRET=... node scripts/reindex.mjs <PUBLIC_URL>`.

## Retrieval eval

`WEBHOOK_SECRET=... node eval/run.mjs <PUBLIC_URL>` runs every question in `eval/golden.json` against five search configurations and writes Recall@1/3/5 and MRR to `eval/results/<date>.md`, with each miss listed. Copy `eval/golden.example.json` and replace the questions with your own; the real set stays out of git because it is personal.

On my vault (28 questions in Portuguese, over notes in Portuguese and English):

| Configuration | Recall@1 | Recall@3 | Recall@5 | MRR |
|---|---|---|---|---|
| hybrid + reranker (original default) | 75% | 100% | 100% | 0.88 |
| hybrid | 79% | 93% | 96% | 0.86 |
| semantic + reranker | 75% | 100% | 100% | 0.86 |
| **semantic only (current default)** | **93%** | 96% | **100%** | **0.95** |
| keyword only | 68% | 79% | 86% | 0.74 |

The misses showed why: `bge-reranker-base` kept ranking a Portuguese summary note above the English project write-ups for Portuguese questions, while `bge-m3` matches across languages. Keyword search favoured summary notes that mention everything. With 28 questions each one is worth about 3.6 points, so small gaps are noise.

## Maintenance

- **Expired PAT:** writes and indexing fail with 401. Create a new one and run `npx wrangler secret put GITHUB_TOKEN`.
- **Search settings:** vars `SEARCH_MODE` (`semantic` | `hybrid` | `keyword`) and `RERANK = "on"`. Run the eval before and after changing them.
- **Changing the embedding model:** set `EMBED_MODEL`, create a new Vectorize index with the model's dimension (embeddinggemma = 768) and run `DELETE FROM notes` in D1 to force a reindex. Chunk hashes include the model name.
- **Known limit:** if Obsidian creates today's daily note on the PC and the server creates the same note on GitHub before the PC pushes (a window of about 10 minutes), obsidian-git hits a merge conflict and stops syncing until it is resolved on the PC.

## Development

`npm test` (Vitest) and `npx tsc --noEmit`.
