import { ConflictError, type Repo } from "./github";
import { applyEdits, parseNote, renderTemplate, type Edit } from "./markdown";
import { assertNoTemplaterCode, assertWritable, isProtected, normalizePath, VaultError } from "./paths";

export const MAX_BYTES = 200_000;
const DAILY = /^Diário\/\d{4}-\d{2}-\d{2}\.md$/;

export interface WriteOpts {
  /** Only write_profissional sets this. */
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
    throw new VaultError(`"${p}" está em Profissional/, que é protegida. Use write_profissional (pede aprovação do Pedro).`);
  if (!isProtected(p) && opts.allowProtected) throw new VaultError(`write_profissional só escreve em Profissional/.`);
  return p;
}

function size(text: string) {
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw new VaultError(`Conteúdo maior que ${MAX_BYTES / 1000} KB.`);
}

export async function createNote(repo: Repo, path: string, content: string, opts: WriteOpts = {}): Promise<WriteResult> {
  const p = check(path, opts);
  size(content);
  assertNoTemplaterCode(content);
  if (!isProtected(p)) {
    const { fm } = parseNote(p, content);
    if (!fm.type || !fm.created || !fm.tags)
      throw new VaultError("Nota nova precisa de frontmatter com tags, type e created (YYYY-MM-DD). Veja get_skill('dump').");
  }
  if (await repo.get(p)) throw new VaultError(`"${p}" já existe. Use read_note + edit_note ou append_to_note.`);
  try {
    return { path: p, sha: await repo.put(p, content, `vault-mcp: create ${p}`) };
  } catch (e) {
    if (e instanceof ConflictError) throw new VaultError(`"${p}" já existe.`);
    throw e;
  }
}

export async function editNote(repo: Repo, path: string, baseSha: string, edits: Edit[], opts: WriteOpts = {}): Promise<WriteResult> {
  const p = check(path, opts);
  const cur = await repo.get(p);
  if (!cur) throw new VaultError(`"${p}" não existe.`);
  edits.forEach((e) => assertNoTemplaterCode(e.new_text));
  if (cur.sha !== baseSha)
    throw new ConflictError(`"${p}" mudou desde a leitura (sha atual ${cur.sha}). Releia com read_note e refaça a edição.`);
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
  if (at < 0) throw new VaultError(`Seção "${heading}" não encontrada. Use read_note para ver os títulos, ou omita heading.`);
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
      if (!DAILY.test(p)) throw new VaultError(`"${p}" não existe. Use create_note.`);
      const tpl = await repo.get("Templates/Diário.md");
      const day = new Date(`${p.slice(7, 17)}T12:00:00-03:00`); // the note's own date, not today
      base = renderTemplate(tpl?.text ?? '---\ntags: [diario]\ntype: pessoal\ncreated: <% tp.date.now("YYYY-MM-DD") %>\n---\n', day);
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
  if (!src) throw new VaultError(`"${a}" não existe.`);
  if (await repo.get(b)) throw new VaultError(`"${b}" já existe; não sobrescrevo.`);
  await repo.move(a, b, `vault-mcp: move ${a} -> ${b}`);
  return { path: b, sha: src.sha, from: a };
}
