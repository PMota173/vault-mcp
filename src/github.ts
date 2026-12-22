import { VaultError } from "./paths";

export class ConflictError extends VaultError {}

export interface FileRef {
  text: string;
  sha: string;
}

/** What the vault rules need from storage. GitHubRepo is the real one; tests use an in-memory fake. */
export interface Repo {
  get(path: string): Promise<FileRef | null>;
  /** Creates (no sha) or updates (sha = current blob sha). Returns the new blob sha. Throws ConflictError on a stale sha or an existing file on create. */
  put(path: string, text: string, message: string, sha?: string): Promise<string>;
  /** One commit that adds `to` and removes `from`. */
  move(from: string, to: string, message: string): Promise<void>;
  tree(): Promise<{ path: string; sha: string }[]>;
  log(days: number): Promise<{ date: string; message: string }[]>;
}

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

function b64encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const b64decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

export class GitHubRepo implements Repo {
  constructor(
    private token: string,
    private repo: string, // "owner/name"
    private branch = "main",
  ) {}

  private async api(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`https://api.github.com/repos/${this.repo}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "vault-mcp",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  }

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await this.api(path, init);
    if (!r.ok) throw new Error(`GitHub ${init?.method ?? "GET"} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json() as Promise<T>;
  }

  async get(path: string, ref = this.branch): Promise<FileRef | null> {
    const r = await this.api(`/contents/${enc(path)}?ref=${ref}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub GET ${path}: ${r.status}`);
    const j = (await r.json()) as { type: string; content?: string; sha: string; git_url: string };
    if (Array.isArray(j) || j.type !== "file") throw new VaultError(`"${path}" is not a file.`);
    let content = j.content ?? "";
    if (!content) content = (await this.json<{ content: string }>(`/git/blobs/${j.sha}`)).content; // >1 MB files
    return { text: b64decode(content), sha: j.sha };
  }

  async put(path: string, text: string, message: string, sha?: string): Promise<string> {
    const r = await this.api(`/contents/${enc(path)}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: b64encode(text), branch: this.branch, ...(sha ? { sha } : {}) }),
    });
    if (r.status === 409 || r.status === 422) {
      const msg = await r.text();
      if (r.status === 409 || /\bsha\b/.test(msg))
        throw new ConflictError(sha ? `"${path}" changed since it was read. Read it again with read_note and redo the edit.` : `"${path}" already exists.`);
      throw new Error(`GitHub PUT ${path}: ${r.status} ${msg.slice(0, 200)}`);
    }
    if (!r.ok) throw new Error(`GitHub PUT ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return ((await r.json()) as { content: { sha: string } }).content.sha;
  }

  async move(from: string, to: string, message: string): Promise<void> {
    const ref = await this.json<{ object: { sha: string } }>(`/git/ref/heads/${this.branch}`);
    const head = ref.object.sha;
    const commit = await this.json<{ tree: { sha: string } }>(`/git/commits/${head}`);
    // read both paths at the exact commit we build on, so a concurrent push can't be reverted or overwritten
    const src = await this.get(from, head);
    if (!src) throw new VaultError(`"${from}" does not exist.`);
    if (await this.get(to, head)) throw new VaultError(`"${to}" already exists; not overwriting.`);
    const tree = await this.json<{ sha: string }>(`/git/trees`, {
      method: "POST",
      body: JSON.stringify({
        base_tree: commit.tree.sha,
        tree: [
          { path: to, mode: "100644", type: "blob", sha: src.sha },
          { path: from, mode: "100644", type: "blob", sha: null },
        ],
      }),
    });
    const next = await this.json<{ sha: string }>(`/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message, tree: tree.sha, parents: [head] }),
    });
    const r = await this.api(`/git/refs/heads/${this.branch}`, { method: "PATCH", body: JSON.stringify({ sha: next.sha }) });
    if (r.status === 422) throw new ConflictError("The vault changed during the operation. Try again.");
    if (!r.ok) throw new Error(`GitHub PATCH ref: ${r.status}`);
  }

  async tree(): Promise<{ path: string; sha: string }[]> {
    const t = await this.json<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>(
      `/git/trees/${this.branch}?recursive=1`,
    );
    return t.tree.filter((e) => e.type === "blob").map(({ path, sha }) => ({ path, sha }));
  }

  async log(days: number): Promise<{ date: string; message: string }[]> {
    const since = new Date(Date.now() - days * 864e5).toISOString();
    const c = await this.json<{ commit: { message: string; author: { date: string } } }[]>(
      `/commits?sha=${this.branch}&since=${since}&per_page=50`,
    );
    return c.map((x) => ({ date: x.commit.author.date, message: x.commit.message }));
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Checks GitHub's X-Hub-Signature-256 header (HMAC-SHA256 of the raw body). */
export async function verifySignature(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = "sha256=" + hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

export const sha1 = async (s: string) => hex(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)));
