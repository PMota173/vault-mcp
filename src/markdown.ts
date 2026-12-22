import { config } from "./config";
import { parse as parseYaml } from "yaml";
import { VaultError } from "./paths";

export interface Note {
  fm: Record<string, unknown>;
  body: string;
  title: string;
  tags: string[];
  links: string[];
}

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseNote(path: string, text: string): Note {
  let fm: Record<string, unknown> = {};
  let body = text;
  const m = text.match(FM);
  if (m) {
    body = text.slice(m[0].length);
    try {
      const y = parseYaml(m[1]);
      if (y && typeof y === "object" && !Array.isArray(y)) fm = y as Record<string, unknown>;
    } catch {
      // malformed frontmatter: index the body anyway
    }
  }
  const raw = fm.tags;
  const tags = (Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [])
    .map((t) => String(t).replace(/^#/, "").trim())
    .filter(Boolean);
  const links = [...new Set([...body.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((x) => x[1].trim()))];
  const h1 = body.match(/^#\s+(.+)$/m);
  const title = h1 ? h1[1].trim() : path.split("/").pop()!.replace(/\.md$/, "");
  return { fm, body, title, tags, links };
}

export interface Chunk {
  ord: number;
  heading: string;
  text: string;
}

const MAX = 2400; // ~600 tokens

/** Splits by markdown headings; long sections split on paragraphs. Each chunk is prefixed with title + heading path so it stands alone. */
export function chunkNote(path: string, text: string): Chunk[] {
  const { body, title } = parseNote(path, text);
  const sections: { heading: string; lines: string[] }[] = [];
  const trail: string[] = [];
  let cur = { heading: "", lines: [] as string[] };
  let inCode = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) inCode = !inCode;
    const h = !inCode && line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      sections.push(cur);
      trail.length = h[1].length - 1;
      trail[h[1].length - 1] = h[2].trim();
      cur = { heading: trail.filter(Boolean).join(" > "), lines: [] };
    } else cur.lines.push(line);
  }
  sections.push(cur);

  const chunks: Chunk[] = [];
  for (const s of sections) {
    const content = s.lines.join("\n").trim();
    if (!content) continue;
    const parts: string[] = [];
    let buf = "";
    for (const para of content.split(/\n\s*\n/)) {
      if (buf && buf.length + para.length > MAX) {
        parts.push(buf);
        buf = "";
      }
      buf = buf ? `${buf}\n\n${para}` : para;
      while (buf.length > MAX) {
        parts.push(buf.slice(0, MAX));
        buf = buf.slice(MAX);
      }
    }
    if (buf) parts.push(buf);
    for (const part of parts) {
      const prefix = s.heading ? `${title} — ${s.heading}` : title;
      chunks.push({ ord: chunks.length, heading: s.heading, text: `${prefix}\n\n${part}` });
    }
  }
  if (!chunks.length) chunks.push({ ord: 0, heading: "", text: title });
  return chunks;
}

export interface Edit {
  old_text: string;
  new_text: string;
}

/** Applies exact-text replacements in order; each old_text must occur exactly once. */
export function applyEdits(text: string, edits: Edit[]): string {
  if (!edits.length) throw new VaultError("No edits given.");
  edits.forEach((e, i) => {
    if (!e.old_text) throw new VaultError(`Edit ${i + 1}: old_text is empty.`);
    const first = text.indexOf(e.old_text);
    if (first < 0) throw new VaultError(`Edit ${i + 1}: old_text not found. Read the note again with read_note.`);
    if (text.indexOf(e.old_text, first + 1) >= 0)
      throw new VaultError(`Edit ${i + 1}: old_text occurs more than once; include more context.`);
    text = text.slice(0, first) + e.new_text + text.slice(first + e.old_text.length);
  });
  return text;
}

/** Date parts in the vault's timezone; ddd is the locale's short weekday without a trailing dot (pt-BR "sex." → "sex"). */
export function localDate(now = new Date()) {
  const { timezone, locale } = config();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]),
  );
  const ddd = new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: "short" }).format(now).replace(/\.$/, "");
  return { YYYY: p.year, MM: p.month, DD: p.day, YY: p.year.slice(2), ddd };
}

/** Replaces Templater's tp.date.now("FMT") calls; only the tokens our templates use. */
export function renderTemplate(tpl: string, now = new Date()): string {
  const d = localDate(now);
  return tpl.replace(/<%\s*tp\.date\.now\(["']([^"']+)["']\)\s*%>/g, (_, fmt: string) =>
    fmt.replace(/YYYY|ddd|MM|DD|YY/g, (t) => d[t as keyof typeof d]),
  );
}
