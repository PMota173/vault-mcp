# Installing vault-mcp: guide for AI agents

You are helping a person deploy vault-mcp for their own Obsidian vault. Follow the steps in order. Each step says what to run, how to check it worked, and what you must ask the person. Never invent values, and never paste secrets into the chat: the person types secrets into their own terminal.

Before you start, tell the person what they will end up with (their vault searchable and writable from Claude, Gemini and Claude Code, free on Cloudflare) and the three things only they can do: sign in to Cloudflare, create a GitHub OAuth App, and create a GitHub token.

## 0. Prerequisites

- Node.js 20+ and git: `node -v && git --version`.
- The vault must be in a **private** GitHub repo, kept in sync by the [obsidian-git](https://github.com/Vinzent03/obsidian-git) plugin. Ask the person for the repo as `owner/name`. If the vault is not on GitHub yet, help them create a private repo and set obsidian-git to pull every 5 minutes and push every 10.
- `gh` (GitHub CLI) is optional but makes steps 7 and 9 easier: `gh auth status`.

## 1. Clone and install

```sh
git clone https://github.com/PMota173/vault-mcp && cd vault-mcp && npm install
npm test
```
Check: tests pass.

## 2. Cloudflare sign-in

The person runs `npx wrangler login` (it opens a browser). Check: `npx wrangler whoami` shows their account.

## 3. Create the resources

```sh
npx wrangler kv namespace create OAUTH_KV
npx wrangler d1 create vault-mcp
npx wrangler vectorize create vault-mcp --dimensions=1024 --metric=cosine
npx wrangler vectorize create-metadata-index vault-mcp --property-name=folder --type=string
npx wrangler vectorize create-metadata-index vault-mcp --property-name=type --type=string
```
The metadata indexes must exist **before** the first indexing. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and put the KV id and D1 `database_id` from the output into it. Set `GITHUB_REPO`.

Then apply the schema: `npx wrangler d1 execute vault-mcp --remote --file schema.sql`.

## 4. Describe the vault (`VAULT_CONFIG`)

Look at the vault's folders (ask the person, or read the repo with `gh api repos/<owner>/<name>/git/trees/HEAD?recursive=1 --jq '.tree[].path'`), then fill `VAULT_CONFIG` in `wrangler.jsonc`. All keys are optional and documented in `src/config.ts`. Ask the person about:

- `dailyFolder` and `dailyTemplate`: where daily notes live (`<dailyFolder>/YYYY-MM-DD.md`).
- `timezone` and `locale`: used for dates and weekday names in daily notes.
- `profileNote`: a note about themselves that AIs read first. Offer to help them write one if it doesn't exist.
- `protectedFolder`: a folder AIs may write only through a separate tool the person can set to "always ask" (career notes, for example). Leave it `""` for none.
- `archiveFolder`: there is no delete tool; "deleting" moves notes here.
- `requiredFrontmatter`: keys every new note must have, if the vault uses a frontmatter convention.
- `skills`: if the vault has `.claude/skills/<name>/SKILL.md` files, list the ones useful from a phone, with a one-line description each (use underscores for dashes in names).
- `about`: one or two sentences on the folders and language of the notes. It goes into the instructions every AI client receives.

## 5. First deploy

`npx wrangler deploy`. Note the `https://vault-mcp.<subdomain>.workers.dev` URL, put it in `PUBLIC_URL` in `wrangler.jsonc`. If wrangler says the account has no workers.dev subdomain, ask the person to pick one in the Cloudflare dashboard (Workers & Pages → your subdomain) and deploy again.

## 6. GitHub OAuth App (the person does this)

Send them to https://github.com/settings/applications/new with:
- Homepage URL: `<PUBLIC_URL>`
- Authorization callback URL (GitHub may call it "Redirect URI"): `<PUBLIC_URL>/callback`
- Leave device flow off.

They copy the Client ID and generate a client secret.

## 7. GitHub token (the person does this)

https://github.com/settings/personal-access-tokens/new: fine-grained token, **only the vault repo**, permission *Contents: Read and write*, nothing else. Tell them to write down the expiry date: when it expires, writes and indexing stop until they replace it.

## 8. Secrets (the person types them)

Generate the two random secrets for them to paste, or have them run `openssl rand -hex 32` twice. Then, in the project folder, they run each command and paste the value when asked:

```sh
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put ALLOWED_GITHUB_ID     # their numeric id: gh api user --jq .id
npx wrangler secret put WEBHOOK_SECRET        # random, keep a copy for step 9
npx wrangler secret put CONSENT_SECRET        # random
```
Check: `npx wrangler secret list` shows all six names. Then `npx wrangler deploy` again.

## 9. Webhook and first index

Create a push webhook on the vault repo: URL `<PUBLIC_URL>/webhook/github`, content type `application/json`, secret = `WEBHOOK_SECRET`, push events only. With `gh`:

```sh
gh api repos/<owner>/<name>/hooks -f name=web -F active=true -f 'events[]=push' \
  -f config[url]=<PUBLIC_URL>/webhook/github -f config[content_type]=json -f config[secret]=<WEBHOOK_SECRET>
```
Then build the index: `WEBHOOK_SECRET=<value> node scripts/reindex.mjs <PUBLIC_URL>`. Check: it ends with `remaining: 0`.

## 10. Connect a client and verify

- Claude Code: `claude mcp add --scope user --transport http vault <PUBLIC_URL>/mcp`, then `/mcp` → vault → Authenticate.
- claude.ai / Claude Desktop: Settings → Connectors → Add custom connector → `<PUBLIC_URL>/mcp`.
- Gemini: gemini.google.com → Settings → Apps → add a custom MCP app → `<PUBLIC_URL>/mcp`.

Leave any OAuth client id/secret fields empty. The person approves the consent page, then signs in with GitHub.

Verify with the person: ask a question their notes answer (search works), then ask to append a line to today's daily note and confirm a commit `vault-mcp: append ...` appears in the vault repo.

## If something fails

- `/mcp` returns 403 after sign-in: `ALLOWED_GITHUB_ID` is not the signed-in user's numeric id.
- GitHub shows a 404 during sign-in: the client id was pasted with a space or newline, or the callback URL doesn't match `<PUBLIC_URL>/callback`.
- Writes fail with 401: the token expired or lacks *Contents: write* on the vault repo.
- Search returns nothing: the reindex did not finish, or the Vectorize metadata indexes were created after indexing (delete rows with `DELETE FROM notes` in D1 and reindex).
