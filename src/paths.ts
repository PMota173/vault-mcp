import { config } from "./config";

export class VaultError extends Error {}

const BLOCKED = [".obsidian/", ".claude/", ".git/", ".github/"];

/** Normalizes a vault-relative path and rejects anything outside plain .md notes. */
export function normalizePath(input: string): string {
  const p = input.normalize("NFC").trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("/")) throw new VaultError(`Invalid path: "${input}" (use a path relative to the vault).`);
  const parts = p.split("/");
  if (parts.some((s) => s === ".." || s === "." || s === "")) throw new VaultError(`Invalid path: "${input}".`);
  if (!p.endsWith(".md")) throw new VaultError(`Only .md files: "${input}".`);
  if (BLOCKED.some((b) => p.startsWith(b)) || parts[0].startsWith(".")) throw new VaultError(`Blocked folder: "${input}".`);
  return p;
}

/** Paths the server may read but never write: templates run code in Obsidian, agent files steer local AI sessions. */
export function assertWritable(p: string) {
  const name = p.split("/").pop()!;
  if (config().readOnly.some((r) => (r.endsWith("/") ? p.startsWith(r) : name === r)))
    throw new VaultError(`"${p}" is read-only over MCP (template or agent instructions).`);
}

/** Templater runs <% %> / <%* %> blocks in new files on the PC, so written text may never contain them. */
export function assertNoTemplaterCode(text: string) {
  if (text.includes("<%")) throw new VaultError('The text contains "<%" (Templater code), which is blocked for security.');
}

export const isProtected = (p: string) => {
  const f = config().protectedFolder;
  return !!f && (p === f || p.startsWith(`${f}/`));
};
export const isIndexable = (p: string) =>
  p.endsWith(".md") && ![...BLOCKED, ...config().notIndexed].some((b) => p.startsWith(b)) && !p.split("/")[0].startsWith(".");
export const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
