import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { defaultHandler } from "./auth";
import type { Env, Props } from "./env";
import { GitHubRepo } from "./github";
import { reconcile } from "./index-store";
import { buildServer } from "./tools";
import { setConfig } from "./config";

const apiHandler = {
  async fetch(req: Request, env: Env, ctx: ExecutionContext & { props?: Props }): Promise<Response> {
    // Defense in depth: login already enforces the allowlist.
    if (ctx.props?.id !== env.ALLOWED_GITHUB_ID.trim()) return new Response("forbidden", { status: 403 });
    return createMcpHandler(() => buildServer(env), { route: "/mcp" })(req, env, ctx);
  },
};

let provider: OAuthProvider<Env> | undefined;
// Built on first request: the resource URL comes from env.PUBLIC_URL.
const getProvider = (env: Env) =>
  (provider ??= new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: apiHandler as never,
    defaultHandler: defaultHandler as never,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: ["vault"],
    refreshTokenTTL: 60 * 60 * 24 * 90,
    resourceMetadata: { resource: `${env.PUBLIC_URL}/mcp`, authorization_servers: [env.PUBLIC_URL], resource_name: "Obsidian vault" },
  }));

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    setConfig(env.VAULT_CONFIG); // indexing (webhook, admin) reads it too, not only the MCP tools
    return getProvider(env).fetch(req, env, ctx);
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    setConfig(env.VAULT_CONFIG);
    ctx.waitUntil(reconcile(env, new GitHubRepo(env.GITHUB_TOKEN.trim(), env.GITHUB_REPO)).then((r) => console.log("reconcile", r)));
  },
};
