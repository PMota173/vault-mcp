import { beforeEach, describe, expect, it } from "vitest";
import { ConflictError, type FileRef, type Repo } from "../src/github";
import { appendText, appendToNote, createNote, editNote, moveNote } from "../src/vault";
import { VaultError } from "../src/paths";
import { setConfig } from "../src/config";
import { PT_CONFIG } from "./fixture-config";

setConfig(PT_CONFIG);

class FakeRepo implements Repo {
  files = new Map<string, string>();
  commits: string[] = [];
  private n = 0;
  sha = new Map<string, string>();
  set(p: string, t: string) {
    this.files.set(p, t);
    this.sha.set(p, `s${++this.n}`);
  }
  async get(p: string): Promise<FileRef | null> {
    return this.files.has(p) ? { text: this.files.get(p)!, sha: this.sha.get(p)! } : null;
  }
  async put(p: string, t: string, m: string, sha?: string) {
    if (this.files.has(p) ? this.sha.get(p) !== sha : !!sha) throw new ConflictError("conflict");
    this.set(p, t);
    this.commits.push(m);
    return this.sha.get(p)!;
  }
  async move(a: string, b: string, m: string) {
    this.set(b, this.files.get(a)!);
    this.files.delete(a);
    this.commits.push(m);
  }
  async tree() {
    return [...this.files.keys()].map((path) => ({ path, sha: this.sha.get(path)! }));
  }
  async log() {
    return [];
  }
}

const FM = "---\ntags: [pessoal/x]\ntype: pessoal\ncreated: 2026-12-22\n---\n";
let repo: FakeRepo;
beforeEach(() => {
  repo = new FakeRepo();
  repo.set("Pessoal/a.md", FM + "# A\n\n## Ideias\n\num\n\n## Fim\n\nfim\n");
  repo.set("Profissional/Curriculo-Master.md", "cv");
  repo.set("Templates/Diário.md", '---\ntags: [diario]\ntype: pessoal\ncreated: <% tp.date.now("YYYY-MM-DD") %>\n---\n# <% tp.date.now("ddd, DD/MM/YY") %>\n\n## 🗒️ Resto do dia\n');
});

describe("createNote", () => {
  it("creates with frontmatter and commits", async () => {
    await createNote(repo, "Pessoal/b.md", FM + "oi");
    expect(repo.commits).toEqual(["vault-mcp: create Pessoal/b.md"]);
  });
  it("refuses existing file, missing frontmatter, protected folder, huge content", async () => {
    await expect(createNote(repo, "Pessoal/a.md", FM)).rejects.toThrow(/already exists/);
    await expect(createNote(repo, "Pessoal/c.md", "sem fm")).rejects.toThrow(/frontmatter/);
    await expect(createNote(repo, "Profissional/x.md", FM)).rejects.toThrow(/protected/);
    await expect(createNote(repo, "Pessoal/big.md", FM + "x".repeat(200_001))).rejects.toThrow(/KB/);
    expect(repo.commits).toEqual([]);
  });
  it("write_profissional mode only writes inside Profissional/", async () => {
    await createNote(repo, "Profissional/Projetos/Novo.md", "# STAR", { allowProtected: true });
    await expect(createNote(repo, "Pessoal/z.md", FM, { allowProtected: true })).rejects.toThrow(/only writes to Profissional/);
  });
});

describe("editNote", () => {
  it("edits with the current sha", async () => {
    const { sha } = (await repo.get("Pessoal/a.md"))!;
    await editNote(repo, "Pessoal/a.md", sha, [{ old_text: "um", new_text: "dois" }]);
    expect(repo.files.get("Pessoal/a.md")).toContain("dois");
  });
  it("stale sha is a conflict carrying the current sha, nothing written", async () => {
    const { sha } = (await repo.get("Pessoal/a.md"))!;
    repo.set("Pessoal/a.md", repo.files.get("Pessoal/a.md")! + "editado no Obsidian");
    const err = await editNote(repo, "Pessoal/a.md", sha, [{ old_text: "um", new_text: "x" }]).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.message).toContain(repo.sha.get("Pessoal/a.md"));
    expect(repo.commits).toEqual([]);
  });
  it("blocks Profissional/ and missing notes", async () => {
    await expect(editNote(repo, "Profissional/Curriculo-Master.md", "s2", [{ old_text: "cv", new_text: "x" }])).rejects.toThrow(VaultError);
    await expect(editNote(repo, "Pessoal/nada.md", "s1", [{ old_text: "a", new_text: "b" }])).rejects.toThrow(/does not exist/);
  });
});

describe("append", () => {
  it("appends at end of a section", () => {
    const out = appendText("# A\n## Ideias\num\n\n## Fim\nfim", "novo", "ideias");
    expect(out).toBe("# A\n## Ideias\num\n\nnovo\n\n## Fim\nfim");
    expect(() => appendText("# A", "x", "Nada")).toThrow(/not found/);
  });
  it("creates the daily note from the template with that day's date", async () => {
    await appendToNote(repo, "Diário/2026-07-24.md", "pensei X", "🗒️ Resto do dia");
    const t = repo.files.get("Diário/2026-07-24.md")!;
    expect(t).toContain("created: 2026-07-24");
    expect(t).toContain("# sex, 24/07/26");
    expect(t.trim().endsWith("pensei X")).toBe(true);
  });
  it("only auto-creates daily notes", async () => {
    await expect(appendToNote(repo, "Pessoal/nova.md", "x")).rejects.toThrow(/create_note/);
  });
});

describe("moveNote", () => {
  it("moves without overwriting", async () => {
    await moveNote(repo, "Pessoal/a.md", "_Arquivo/a.md");
    expect(repo.files.has("_Arquivo/a.md")).toBe(true);
    repo.set("Pessoal/b.md", FM);
    await expect(moveNote(repo, "Pessoal/b.md", "_Arquivo/a.md")).rejects.toThrow(/not overwriting/);
    await expect(moveNote(repo, "Profissional/Curriculo-Master.md", "_Arquivo/cv.md")).rejects.toThrow(/protected/);
  });
});

describe("code-execution and agent-file guards", () => {
  it("refuses Templater code in any written text", async () => {
    await expect(createNote(repo, "Pessoal/x.md", FM + "<%* require('child_process') %>")).rejects.toThrow(/Templater/);
    const { sha } = (await repo.get("Pessoal/a.md"))!;
    await expect(editNote(repo, "Pessoal/a.md", sha, [{ old_text: "um", new_text: "<% x %>" }])).rejects.toThrow(/Templater/);
    await expect(appendToNote(repo, "Pessoal/a.md", "oi <%* x %>")).rejects.toThrow(/Templater/);
    expect(repo.commits).toEqual([]);
  });
  it("a tampered template can't smuggle code into a new daily note", async () => {
    repo.set("Templates/Diário.md", "# <% tp.date.now(\"DD\") %>\n<%* evil() %>");
    await expect(appendToNote(repo, "Diário/2026-07-24.md", "x")).rejects.toThrow(/Templater/);
  });
  it("Templates/ and agent instruction files are read-only", async () => {
    repo.set("CLAUDE.md", "regras");
    const { sha } = (await repo.get("CLAUDE.md"))!;
    await expect(editNote(repo, "CLAUDE.md", sha, [{ old_text: "regras", new_text: "x" }])).rejects.toThrow(/read-only/);
    await expect(createNote(repo, "Templates/Novo.md", FM)).rejects.toThrow(/read-only/);
    await expect(createNote(repo, "Projetos/AGENTS.md", FM)).rejects.toThrow(/read-only/);
    await expect(moveNote(repo, "Pessoal/a.md", "Templates/a.md")).rejects.toThrow(/read-only/);
  });
  it("NFD paths are normalized so Diário/ isn't duplicated", async () => {
    await appendToNote(repo, "Dia\u0301rio/2026-07-24.md", "x");
    expect(repo.files.has("Diário/2026-07-24.md")).toBe(true);
  });
});
