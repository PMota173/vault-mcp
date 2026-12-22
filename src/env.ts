import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  VECTORIZE: VectorizeIndex;
  AI: Ai;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  PUBLIC_URL: string; // https://vault-mcp.<account>.workers.dev, no trailing slash
  GITHUB_REPO: string; // "owner/name"
  GITHUB_TOKEN: string; // fine-grained PAT, this repo only, Contents read/write
  GITHUB_CLIENT_ID: string; // OAuth App for sign-in
  GITHUB_CLIENT_SECRET: string;
  ALLOWED_GITHUB_ID: string; // numeric GitHub user id allowed in
  WEBHOOK_SECRET: string;
  CONSENT_SECRET: string; // 32+ chars, remembers consent per client
  EMBED_MODEL?: string;
  RERANK?: string; // "on" enables the reranker (off by default: it hurt PT→EN in the eval)
  VAULT_CONFIG?: Partial<import("./config").VaultConfig>; // vault conventions, see src/config.ts
  SEARCH_MODE?: string; // semantic (default) | hybrid | keyword
}

/** What completeAuthorization stores for the signed-in user. */
export interface Props extends Record<string, unknown> {
  login: string;
  id: string;
}
