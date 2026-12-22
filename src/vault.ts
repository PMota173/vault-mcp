import { config } from "./config";
import { ConflictError, type Repo } from "./github";
import { applyEdits, parseNote, renderTemplate, type Edit } from "./markdown";
import { assertNoTemplaterCode, assertWritable, isProtected, normalizePath, VaultError } from "./paths";

export const MAX_BYTES = 200_000;
const dailyDate = (p: string) => {
  const m = /^(.+)\/(\d{4}-\d{2}-\d{2})\.md$/.exec(p);
  return m && m[1] === config().dailyFolder ? m[2] : null;
};

export interface WriteOpts {
  /** Only write_protected sets this. */
  allowProtected?: boolean;
}

export interface WriteResult {
  path: string;
  sha: string;
  /** Set by moveNote: the old path, to drop from the index. */
  from?: string;
}

function check(path: string, opts: WriteOpts): string {
  const p = normalizePath(path);
  assertWritable(p);
  if (isProtected(p) && !opts.allowProtected)
    throw new VaultError(`"${p}" is in ${config().protectedFolder}/, which is protected. Use write_protected (asks for the owner's approval).`);
  if (!isProtected(p) && opts.allowProtected) throw new VaultError(`write_protected only writes to ${config().protectedFolder}/.`);
  return p;
}

function size(text: string) {
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw new VaultError(`Content larger than ${MAX_BYTES / 1000} KB.`);
}

export async function createNote(repo: Repo, path: string, content: string, opts: WriteOpts = {}): Promise<WriteResult> {
  const p = check(path, opts);
  size(content);
  assertNoTemplaterCode(content);
  if (!isProtected(p)) {
    const { fm } = parseNote(p, content);
    const missing = config().requiredFrontmatter.filter((k) => fm[k] === undefined || fm[k] === null);
    if (missing.length) throw new VaultError(`A new note needs frontmatter with: ${missing.join(", ")} (created as YYYY-MM-DD).`);
  }
  if (await repo.get(p)) throw new VaultError(`"${p}" already exists. Use read_note + edit_note or append_to_note.`);
  try {
    return { path: p, sha: await repo.put(p, content, `vault-mcp: create ${p}`) };
  } catch (e) {
    if (e instanceof ConflictError) throw new VaultError(`"${p}" already exists.`);
    throw e;
  }
}

export async function editNote(repo: Repo, path: string, baseSha: string, edits: Edit[], opts: WriteOpts = {}): Promise<WriteResult> {
  const p = check(path, opts);
  const cur = await repo.get(p);
  if (!cur) throw new VaultError(`"${p}" does not exist.`);
  edits.forEach((e) => assertNoTemplaterCode(e.new_text));
  if (cur.sha !== baseSha)
    throw new ConflictError(`"${p}" changed since it was read (current sha ${cur.sha}). Read it again with read_note and redo the edit.`);
  const next = applyEdits(cur.text, edits);
  size(next);
  return { path: p, sha: await repo.put(p, next, `vault-mcp: edit ${p}`, cur.sha) };
}

/** Inserts text at the end of the section whose heading text matches (case-insensitive), or at the end of the note. */
export function appendText(doc: string, text: string, heading?: string): string {
  const add = text.trim();
  if (!heading) return `${doc.replace(/\s*$/, "")}\n\n${add}\n`;
  const lines = doc.split("\n");
  const want = heading.replace(/^#+\s*/, "").trim().toLowerCase();
  const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim().toLowerCase() === want);
  if (at < 0) throw new VaultError(`Section "${heading}" not found. Use read_note to see the headings, or omit heading.`);
  const level = lines[at].match(/^#+/)![0].length;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s/);
    if (m && m[1].length <= level) {
      end = i;
      break;
    }
  }
  while (end > at + 1 && lines[end - 1].trim() === "") end--;
  lines.splice(end, 0, "", add);
  return lines.join("\n");
}

export async function appendToNote(repo: Repo, path: string, text: string, heading?: string, opts: WriteOpts = {}): Promise<WriteResult> {
  const p = check(path, opts);
  assertNoTemplaterCode(text);
  for (let attempt = 0; ; attempt++) {
    let cur = await repo.get(p);
    let base = cur?.text;
    if (!cur) {
      const date = dailyDate(p);
      if (!date) throw new VaultError(`"${p}" does not exist. Use create_note.`);
      const tpl = await repo.get(config().dailyTemplate);
      const day = new Date(`${date}T12:00:00Z`); // the note's own date, not today; noon UTC is that date in any timezone within ±11h
      base = renderTemplate(tpl?.text ?? '---\ncreated: <% tp.date.now("YYYY-MM-DD") %>\n---\n', day);
    }
    assertNoTemplaterCode(base!); // a tampered template must not smuggle code into a new note
    const next = appendText(base!, text, heading);
    size(next);
    try {
      return { path: p, sha: await repo.put(p, next, `vault-mcp: append ${p}`, cur?.sha) };
    } catch (e) {
      // appending is order-independent, so one retry on a concurrent change is safe
      if (e instanceof ConflictError && attempt === 0) continue;
      throw e;
    }
  }
}

export async function moveNote(repo: Repo, from: string, to: string, opts: WriteOpts = {}): Promise<WriteResult> {
  const a = check(from, opts);
  const b = check(to, opts);
  if (a === b) throw new VaultError("Origem e destino iguais.");
  const src = await repo.get(a);
  if (!src) throw new VaultError(`"${a}" does not exist.`);
  if (await repo.get(b)) throw new VaultError(`"${b}" already exists; not overwriting.`);
  await repo.move(a, b, `vault-mcp: move ${a} -> ${b}`);
  return { path: b, sha: src.sha, from: a };
}
