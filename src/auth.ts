import { AuthorizationError, authorizationErrorRedirect, CimdFetchError, type AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { GitHubRepo, verifySignature } from "./github";
import { BATCH, indexPath, reconcile, search, type Mode } from "./index-store";

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const html = (body: string, headers = new Headers(), status = 200) => {
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vault do Pedro</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:10vh auto;padding:0 16px}button{font:inherit;min-height:44px;padding:0 18px;margin-right:8px;border-radius:8px;border:1px solid #1240e0}button[value=approve]{background:#1240e0;color:#fff}</style>${body}`,
    { status, headers },
  );
};
// Single-user server: consent is remembered per client for this one subject.
const remember = (env: Env) => ({ secret: env.CONSENT_SECRET.trim(), subject: "owner" });

async function s256(v: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function toGitHub(env: Env, req: Request, authRequest: AuthRequest, headers?: Headers) {
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const up = await env.OAUTH_PROVIDER.beginUpstream(authRequest, { data: { verifier }, headers });
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", env.GITHUB_CLIENT_ID.trim());
  u.searchParams.set("redirect_uri", new URL("/callback", req.url).href);
  u.searchParams.set("state", up.state);
  u.searchParams.set("code_challenge", await s256(verifier));
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("allow_signup", "false");
  up.headers.set("Location", u.href);
  return new Response(null, { status: 302, headers: up.headers });
}

async function authorize(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  if (req.method === "GET") {
    const authRequest = await oauth.parseAuthRequest(req);
    if (await oauth.isConsentRemembered(req, authRequest, remember(env))) return toGitHub(env, req, authRequest);
    const d = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const origin = d.clientDomain ? `Publicado por <b>${esc(d.clientDomain)}</b>.` : "Este app se registrou sozinho; o nome não é verificado.";
    return html(
      `<h1>Liberar o vault para ${esc(d.clientName)}?</h1>
<p>${origin} O acesso vai para <b>${esc(d.redirectHost)}</b>.</p>
${d.redirectIsLoopback ? "<p><b>Isso manda o acesso para um app no seu computador.</b> Continue só se você acabou de conectar por ele.</p>" : ""}
<p>Ele vai poder ler e escrever no seu vault. Em seguida você entra com o GitHub.</p>
<form method="post"><input type="hidden" name="handle" value="${esc(consent.handle)}">
<button name="decision" value="approve">Permitir</button><button name="decision" value="deny">Negar</button></form>`,
      consent.headers,
    );
  }
  const form = await req.formData();
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(req, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(req, handle, { remember: remember(env) });
  return toGitHub(env, req, approved.request, approved.headers);
}

async function callback(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(req);
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) {
    headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
    return new Response(null, { status: 302, headers });
  }
  const tok = (await (
    await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "vault-mcp" },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID.trim(),
        client_secret: env.GITHUB_CLIENT_SECRET.trim(),
        code,
        redirect_uri: new URL("/callback", req.url).href,
        code_verifier: data.verifier,
      }),
    })
  ).json()) as { access_token?: string };
  if (!tok.access_token) return html("<h1>Falha no login do GitHub.</h1><p>Tente conectar de novo.</p>", headers, 400);
  const user = (await (
    await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${tok.access_token}`, "User-Agent": "vault-mcp" } })
  ).json()) as { id: number; login: string };
  if (String(user.id) !== env.ALLOWED_GITHUB_ID.trim()) {
    headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
    return new Response(null, { status: 302, headers });
  }
  // The GitHub user token is dropped: it only proved identity. Vault access uses the repo-scoped PAT.
  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: String(user.id),
    metadata: { login: user.login },
    scope: original.scope,
    props: { login: user.login, id: String(user.id) },
  });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

async function webhook(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await req.text();
  if (!(await verifySignature(env.WEBHOOK_SECRET.trim(), body, req.headers.get("X-Hub-Signature-256")))) return new Response("bad signature", { status: 401 });
  const repo = new GitHubRepo(env.GITHUB_TOKEN.trim(), env.GITHUB_REPO);
  const path = new URL(req.url).pathname;
  if (path === "/admin/reindex") return Response.json(await reconcile(env, repo));
  if (path === "/admin/eval") {
    // retrieval eval: ranked note paths per query, for one search configuration
    const { queries, mode, rerank } = JSON.parse(body) as { queries: string[]; mode?: Mode; rerank?: boolean };
    const out = [];
    for (const q of queries.slice(0, 5)) {
      const hits = await search(env, q, { limit: 20, mode, rerank });
      out.push({ q, paths: [...new Set(hits.map((h) => h.path))] });
    }
    return Response.json(out);
  }
  if (req.headers.get("X-GitHub-Event") !== "push") return new Response("ignored");
  const push = JSON.parse(body) as { ref: string; commits?: { added: string[]; modified: string[]; removed: string[] }[] };
  if (push.ref !== "refs/heads/main") return new Response("ignored");
  const paths = [...new Set((push.commits ?? []).flatMap((c) => [...c.added, ...c.modified, ...c.removed]))];
  ctx.waitUntil(
    (async () => {
      // big pushes: index a batch now, the daily cron (or reindex) picks up the rest
      for (const p of paths.slice(0, BATCH)) {
        try {
          await indexPath(env, repo, p);
        } catch (e) {
          console.error("webhook index failed", p, (e as Error).message);
        }
      }
    })(),
  );
  return new Response(`queued ${Math.min(paths.length, BATCH)} of ${paths.length}`, { status: 202 });
}

/** Everything outside /mcp: OAuth pages, webhook, admin. */
export const defaultHandler = {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(req.url);
    try {
      if (pathname === "/authorize") return await authorize(req, env);
      if (pathname === "/callback") return await callback(req, env);
      if ((pathname === "/webhook/github" || pathname.startsWith("/admin/")) && req.method === "POST") return await webhook(req, env, ctx);
      if (pathname === "/") return new Response("vault-mcp ok. Conecte um cliente MCP em /mcp.");
      return new Response("not found", { status: 404 });
    } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
      if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
        const msg = e instanceof AuthorizationError ? e.description : "Não deu pra verificar esse app.";
        return html(`<h1>Não deu certo</h1><p>${esc(msg ?? "Pedido inválido.")}</p><p>Comece a conexão de novo pelo app.</p>`, new Headers(), 400);
      }
      throw e;
    }
  },
};
