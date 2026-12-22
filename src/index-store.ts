import type { Env } from "./env";
import { sha1, type Repo } from "./github";
import { chunkNote, parseNote } from "./markdown";
import { folderOf, isIndexable } from "./paths";
import { rrf, ftsQuery } from "./rank";

const model = (env: Env) => (env.EMBED_MODEL ?? "@cf/baai/bge-m3") as "@cf/baai/bge-m3";
export const BATCH = 5; // free plan: 10 ms CPU and 50 D1 queries per invocation, so index few files per run

const str = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

async function embed(env: Env, texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 50) {
    const r = (await env.AI.run(model(env), { text: texts.slice(i, i + 50) })) as { data: number[][] };
    out.push(...r.data);
  }
  return out;
}

export async function removePath(env: Env, path: string) {
  const { results } = await env.DB.prepare("SELECT id FROM chunks WHERE path = ?").bind(path).all<{ id: string }>();
  const ids = results.map((r) => r.id);
  if (ids.length) await env.VECTORIZE.deleteByIds(ids);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM chunks WHERE path = ?").bind(path), // trigger clears chunks_fts
    env.DB.prepare("DELETE FROM notes WHERE path = ?").bind(path),
  ]);
}

/** Indexes one file. Idempotent: same blob sha → no-op; unchanged chunks are not re-embedded. */
export async function indexPath(env: Env, repo: Repo, path: string, knownSha?: string): Promise<"skipped" | "indexed" | "removed"> {
  if (!isIndexable(path)) return "skipped";
  const row = await env.DB.prepare("SELECT sha FROM notes WHERE path = ?").bind(path).first<{ sha: string }>();
  if (knownSha && row?.sha === knownSha) return "skipped";
  const file = await repo.get(path);
  if (!file) {
    await removePath(env, path);
    return "removed";
  }
  if (row?.sha === file.sha) return "skipped";

  const note = parseNote(path, file.text);
  const key = await sha1(path);
  const chunks = await Promise.all(
    // model in the hash: switching EMBED_MODEL re-embeds everything
    chunkNote(path, file.text).map(async (c) => ({ ...c, id: `${key}#${c.ord}`, hash: await sha1(model(env) + c.text) })),
  );
  const { results: old } = await env.DB.prepare("SELECT id, hash FROM chunks WHERE path = ?").bind(path).all<{ id: string; hash: string }>();
  const oldHash = new Map(old.map((o) => [o.id, o.hash]));
  const fresh = chunks.filter((c) => oldHash.get(c.id) !== c.hash);
  if (fresh.length) {
    const vectors = await embed(env, fresh.map((c) => c.text));
    const meta = { path, folder: path.split("/")[0], type: str(note.fm.type) ?? "" };
    await env.VECTORIZE.upsert(fresh.map((c, i) => ({ id: c.id, values: vectors[i], metadata: meta })));
  }
  const gone = old.map((o) => o.id).filter((id) => !chunks.some((c) => c.id === id));
  if (gone.length) await env.VECTORIZE.deleteByIds(gone);

  const fm = note.fm;
  const rows: D1PreparedStatement[] = [];
  for (let i = 0; i < chunks.length; i += 16) {
    // multi-row insert: 16 rows × 6 params stays under D1's 100 bound params per query
    const part = chunks.slice(i, i + 16);
    rows.push(
      env.DB.prepare(`INSERT INTO chunks (id, path, ord, heading, text, hash) VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`).bind(
        ...part.flatMap((c) => [c.id, path, c.ord, c.heading, c.text, c.hash]),
      ),
    );
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM chunks WHERE path = ?").bind(path),
    ...rows,
    env.DB.prepare(
      `INSERT INTO notes (path, sha, title, folder, type, status, created, tags, links, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET sha=excluded.sha, title=excluded.title, folder=excluded.folder, type=excluded.type, status=excluded.status,
       created=excluded.created, tags=excluded.tags, links=excluded.links, indexed_at=excluded.indexed_at`,
    ).bind(path, file.sha, note.title, folderOf(path), str(fm.type), str(fm.status), str(fm.created), JSON.stringify(note.tags), JSON.stringify(note.links), new Date().toISOString()),
  ]);
  return "indexed";
}

/** Brings the index in line with the repo tree, at most `limit` files per call. */
export async function reconcile(env: Env, repo: Repo, limit = BATCH) {
  const tree = (await repo.tree()).filter((f) => isIndexable(f.path));
  const { results } = await env.DB.prepare("SELECT path, sha FROM notes").all<{ path: string; sha: string }>();
  const db = new Map(results.map((r) => [r.path, r.sha]));
  const inTree = new Set(tree.map((f) => f.path));
  const removed = [...db.keys()].filter((p) => !inTree.has(p));
  for (const p of removed) await removePath(env, p);
  // random order: one note too heavy for the CPU limit can't block the others forever
  const changed = tree.filter((f) => db.get(f.path) !== f.sha).sort(() => Math.random() - 0.5);
  let indexed = 0;
  for (const f of changed.slice(0, limit)) {
    try {
      if ((await indexPath(env, repo, f.path, f.sha)) === "indexed") indexed++;
    } catch (e) {
      console.error("index failed", f.path, (e as Error).message); // one bad note must not stop the batch
    }
  }
  return { indexed, removed: removed.length, remaining: Math.max(0, changed.length - limit) };
}

export interface Filters {
  folder?: string;
  type?: string;
  tag?: string;
}

interface Hit {
  id: string;
  path: string;
  heading: string;
  text: string;
  title: string;
  type: string | null;
  folder: string;
  tags: string;
  created: string | null;
}

const matches = (h: Hit, f: Filters) =>
  (!f.folder || h.path.startsWith(f.folder.replace(/\/?$/, "/"))) &&
  (!f.type || h.type === f.type) &&
  (!f.tag || (JSON.parse(h.tags) as string[]).some((t) => t === f.tag || t.startsWith(`${f.tag}/`)));

/** Pushes what Vectorize can filter (top-level folder, type) into the query; the rest is filtered after. */
function vectorFilter(f: Filters): VectorizeVectorMetadataFilter | undefined {
  const filter: VectorizeVectorMetadataFilter = {};
  if (f.folder) filter.folder = f.folder.split("/")[0];
  if (f.type) filter.type = f.type;
  return Object.keys(filter).length ? filter : undefined;
}

export type Mode = "hybrid" | "semantic" | "keyword";

/** mode and rerank exist for the eval; tools use the defaults. */
export async function search(env: Env, q: string, f: Filters & { limit?: number; mode?: Mode; rerank?: boolean }) {
  const limit = Math.min(f.limit ?? 8, 20);
  // default from eval 2026-12-22: semantic-only beat hybrid and rerank (see eval/results)
  const mode = f.mode ?? (env.SEARCH_MODE as Mode | undefined) ?? "semantic";
  const fts = mode === "semantic" ? "" : ftsQuery(q);
  const [semantic, keyword] = await Promise.all([
    mode === "keyword"
      ? Promise.resolve({ matches: [] as { id: string }[] })
      : embed(env, [q]).then(([vec]) => env.VECTORIZE.query(vec, { topK: 30, filter: vectorFilter(f) })),
    fts
      ? env.DB.prepare("SELECT id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT 30").bind(fts).all<{ id: string }>()
      : Promise.resolve({ results: [] as { id: string }[] }),
  ]);
  const ids = rrf([semantic.matches.map((m) => m.id), keyword.results.map((r) => r.id)]).slice(0, 60);
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.path, c.heading, c.text, n.title, n.type, n.folder, n.tags, n.created FROM chunks c JOIN notes n ON n.path = c.path
     WHERE c.id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<Hit>();
  const byId = new Map(results.map((r) => [r.id, r]));
  let hits = ids.map((id) => byId.get(id)).filter((h): h is Hit => !!h && matches(h, f)).slice(0, 20);

  if ((f.rerank ?? env.RERANK === "on") && hits.length > 1) {
    try {
      // workers-types omits `query` from this model's input, though the API requires it
      const input = { query: q, contexts: hits.map((h) => ({ text: h.text })) } as unknown as Ai_Cf_Baai_Bge_Reranker_Base_Input;
      const r = (await env.AI.run("@cf/baai/bge-reranker-base", input)) as { response: { id: number; score: number }[] };
      hits = r.response.sort((a, b) => b.score - a.score).map((x) => hits[x.id]);
    } catch (e) {
      console.error("rerank failed", (e as Error).message); // fall back to fused order
    }
  }
  return hits.slice(0, limit).map((h) => ({
    path: h.path,
    title: h.title,
    heading: h.heading || undefined,
    created: h.created ?? undefined,
    tags: JSON.parse(h.tags) as string[],
    excerpt: h.text.slice(h.text.indexOf("\n\n") + 2, h.text.indexOf("\n\n") + 702),
  }));
}

export async function listNotes(env: Env, f: Filters & { status?: string; since?: string; limit?: number }) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.folder) where.push("(folder = ? OR folder LIKE ? || '/%')"), args.push(f.folder.replace(/\/$/, ""), f.folder.replace(/\/$/, ""));
  if (f.type) where.push("type = ?"), args.push(f.type);
  if (f.status) where.push("status = ?"), args.push(f.status);
  if (f.since) where.push("created >= ?"), args.push(f.since);
  if (f.tag) where.push("EXISTS (SELECT 1 FROM json_each(notes.tags) WHERE value = ? OR value LIKE ? || '/%')"), args.push(f.tag, f.tag);
  const { results } = await env.DB.prepare(
    `SELECT path, title, type, status, created, tags FROM notes ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created DESC, path LIMIT ?`,
  ).bind(...args, Math.min(f.limit ?? 100, 500)).all<{ path: string; title: string; type: string; status: string; created: string; tags: string }>();
  return results.map((r) => ({ ...r, tags: JSON.parse(r.tags) as string[] }));
}

export async function backlinks(env: Env, path: string): Promise<string[]> {
  const name = path.split("/").pop()!.replace(/\.md$/, "");
  const { results } = await env.DB.prepare(
    "SELECT path FROM notes WHERE EXISTS (SELECT 1 FROM json_each(notes.links) WHERE value = ? OR value = ?)",
  ).bind(name, path.replace(/\.md$/, "")).all<{ path: string }>();
  return results.map((r) => r.path);
}

/** Rolling-hour write budget; returns false when over. */
export async function takeWriteSlot(env: Env, max = 60): Promise<boolean> {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM writes WHERE ts > ?").bind(now - 3600_000).first<{ n: number }>();
  if ((row?.n ?? 0) >= max) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM writes WHERE ts <= ?").bind(now - 3600_000),
    env.DB.prepare("INSERT INTO writes (ts) VALUES (?)").bind(now),
  ]);
  return true;
}
