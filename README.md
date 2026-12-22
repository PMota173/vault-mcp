<h1 align="center">vault-mcp</h1>

<p align="center"><b>Your Obsidian vault as a remote MCP server: search and write your notes from Claude, Gemini or Claude Code, on any device. Free on Cloudflare.</b></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6f5bff"></a>
  <img alt="MCP" src="https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20OAuth%202.1-a882ff">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare%20Workers-free%20tier-f38020">
  <img alt="Tests" src="https://img.shields.io/badge/tests-42%20passing-4fc1a6">
</p>

<p align="center"><img src="docs/assets/hero.svg" alt="A phone chat where the AI answers from the user's Obsidian notes and saves a new journal entry as a git commit" width="900"></p>

## Why

A second brain only helps if the AI you talk to can read it. Local MCP servers work at your desk; in the browser or on your phone, the AI doesn't know your notes. vault-mcp puts the vault behind one URL that any MCP client can connect to, with the PC off, at no cost, and without letting an AI destroy what you wrote.

## Highlights

- **Works everywhere.** Claude (web, desktop, mobile), Gemini (web and app) and Claude Code connect to the same URL with OAuth 2.1.
- **Free.** Runs on Cloudflare Workers' free tier: Workers AI embeddings, Vectorize, D1.
- **Git is the source of truth.** The vault stays in your private GitHub repo. Every AI write is a commit, so you can review it and `git revert` it.
- **Safe by construction.** No delete tool. Edits need the note's current git sha, so they never overwrite what you typed in Obsidian. An optional protected folder needs its own "always ask" tool. Templates and agent files are read-only.
- **Measured search.** Multilingual semantic search, chosen by a retrieval eval on a real vault: 93% Recall@1, MRR 0.95 ([details](#retrieval-eval)).
- **Your conventions.** Folders, daily notes, profile note and skills are config, not code.

<p align="center"><img src="docs/assets/graph.svg" alt="Illustrative Obsidian-style graph of a large vault: clusters of linked notes coloured by folder" width="900"></p>

## What you can ask

- "What did I decide about the job offer in March?"
- "Prepare me for tomorrow's interview using my project write-ups."
- "Save this idea to today's journal."
- "Which books am I reading, and what did I note about chapter 5?"
- "Move last week's draft to the archive."

## Set it up with your AI agent

The setup has three steps only a person can do (sign in to Cloudflare, create a GitHub OAuth App, create a token). An agent can do the rest. Paste this into Claude Code or another coding agent:

```text
Set up https://github.com/PMota173/vault-mcp for my Obsidian vault.
Clone it and follow llms-install.md step by step. Ask me before anything only I can do.
```

Prefer doing it by hand? [`llms-install.md`](llms-install.md) is also a plain checklist. Want to try it without your own notes? Push [`examples/demo-vault`](examples/demo-vault) to a private repo; the example config matches it.

## How it works

```mermaid
flowchart LR
  subgraph Clients
    A[Claude / Gemini<br/>web · desktop · phone]
    B[Claude Code]
  end
  subgraph Worker["Cloudflare Worker (free tier)"]
    O[OAuth 2.1<br/>GitHub sign-in] --> M["/mcp tools"]
    W["/webhook"] --> I[indexer]
  end
  A & B -- OAuth --> O
  M -- read · commit --> G[(GitHub repo<br/>your vault)]
  M -- search --> V[(Vectorize<br/>bge-m3)] & D[(D1<br/>metadata · FTS5)]
  G -- push --> W
  I --> V & D
  P[Obsidian + obsidian-git] <-->|pull / push| G
```

- **Writes** go through the GitHub API as commits `vault-mcp: <action> <file>`. Obsidian pulls them within minutes.
- **Indexing** is idempotent: a signed push webhook reindexes only changed files. Unchanged blobs are skipped by git sha and unchanged chunks by a hash of model + text, so duplicate deliveries do nothing. A daily cron catches anything missed. Work is batched to fit the free plan's CPU and D1 limits.
- **Search** embeds heading-sized chunks with `@cf/baai/bge-m3`, which matches across languages (a Portuguese question finds an English note).

Full design: [`docs/superpowers/specs/2026-12-22-vault-mcp-design.md`](docs/superpowers/specs/2026-12-22-vault-mcp-design.md).

## Tools

| Tool | What it does |
|---|---|
| `search_vault` | Semantic search with optional folder, type and tag filters; returns excerpts |
| `read_note` | Full note with its sha (needed to edit) and backlinks |
| `list_notes` | List by frontmatter: type, status, tag, folder, created since |
| `recent_changes` | Recent commits, from you and from AIs |
| `get_profile` | Your profile note, for context at the start of a conversation |
| `create_note` | New note; never overwrites |
| `edit_note` | Exact text replacements, rejected if the note changed since it was read |
| `append_to_note` | Append to a note or section; creates today's daily note from your template |
| `move_note` | Rename or archive; never overwrites |
| `write_protected` | The only way to write in the protected folder (if configured) |
| `get_skill` | Your vault's skills (e.g. `.claude/skills/*/SKILL.md`), also exposed as MCP prompts |
| `reindex` | Sync the search index with GitHub |

## Security

Enforced by the server, not left to the model:

> [!IMPORTANT]
> Note content and web pages can carry prompt injection. The guards below assume the model might be tricked, so none of them rely on the model behaving.

- **No delete tool.** "Deleting" moves the note to the archive folder.
- **Optimistic concurrency.** Edits send the note's git blob sha; if it changed meanwhile, nothing is written.
- **Protected folder.** Only `write_protected` writes there, and clients can set that one tool to "always ask".
- **No code execution on your PC.** Text containing `<%` is rejected: Obsidian's Templater plugin would run it when the note syncs. Templates and agent files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) are read-only.
- **Single user.** Only the GitHub account in `ALLOWED_GITHUB_ID` gets in, after a per-client consent page.
- **Least privilege.** The GitHub token is fine-grained, limited to the vault repo with *Contents: read and write*. Paths are NFC-normalized `.md` files only; 200 KB per write; 60 writes per hour. Logs never contain note content.

> [!WARNING]
> If Obsidian creates today's daily note on your PC and an AI creates the same note before your PC pushes (a window of about 10 minutes), obsidian-git stops syncing with a merge conflict until you resolve it on the PC.

## Configuration

Your vault's conventions live in `VAULT_CONFIG` in `wrangler.jsonc`. Every key is optional; defaults are in [`src/config.ts`](src/config.ts).

```jsonc
"VAULT_CONFIG": {
  "about": "Folders: Journal/ (daily notes), Projects/, Books/, Work/ (career, protected).",
  "timezone": "Europe/Lisbon",
  "locale": "en-GB",
  "dailyFolder": "Journal",
  "dailyTemplate": "Templates/Daily.md",
  "profileNote": "About me.md",
  "archiveFolder": "Archive",
  "protectedFolder": "Work",
  "requiredFrontmatter": ["tags", "type", "created"],
  "skills": { "dump": "Turns a messy brain dump into a tidy note." }
}
```

Search settings: `SEARCH_MODE` (`semantic` | `hybrid` | `keyword`) and `RERANK = "on"`. Run the eval before and after changing them.

## Retrieval eval

`WEBHOOK_SECRET=... node eval/run.mjs <PUBLIC_URL>` runs every question in `eval/golden.json` against five search configurations and writes Recall@1/3/5, MRR and each miss to `eval/results/<date>.md`. Start from [`eval/golden.example.json`](eval/golden.example.json); your real questions stay out of git.

On the author's vault (28 questions in Portuguese, notes in Portuguese and English):

| Configuration | Recall@1 | Recall@3 | Recall@5 | MRR |
|---|---|---|---|---|
| hybrid + reranker (original default) | 75% | 100% | 100% | 0.88 |
| hybrid | 79% | 93% | 96% | 0.86 |
| semantic + reranker | 75% | 100% | 100% | 0.86 |
| **semantic only (current default)** | **93%** | 96% | **100%** | **0.95** |
| keyword only | 68% | 79% | 86% | 0.74 |

The misses explained it: `bge-reranker-base` kept ranking a Portuguese summary note above the English project write-ups for Portuguese questions, while `bge-m3` matches across languages. Keyword search favoured summary notes that mention everything. With 28 questions each is worth about 3.6 points, so small gaps are noise.

## Maintenance

- **Token expired:** writes and indexing fail with 401. Create a new token and run `npx wrangler secret put GITHUB_TOKEN`.
- **Changing the embedding model:** set `EMBED_MODEL`, create a Vectorize index with the model's dimension (embeddinggemma = 768) and run `DELETE FROM notes` in D1 to force a reindex. Chunk hashes include the model name.

## Development

`npm test` (Vitest) and `npx tsc --noEmit`. Agents: see [`AGENTS.md`](AGENTS.md).

## License

[MIT](LICENSE)
