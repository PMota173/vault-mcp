import { describe, expect, it } from "vitest";
import { normalizePath, isProtected, isIndexable, VaultError } from "../src/paths";
import { applyEdits, chunkNote, parseNote, renderTemplate, localDate } from "../src/markdown";
import { ftsQuery, rrf } from "../src/rank";
import { setConfig } from "../src/config";
import { PT_CONFIG } from "./fixture-config";

setConfig(PT_CONFIG);

describe("paths", () => {
  it.each(["../x.md", "/etc/x.md", "a/../b.md", ".obsidian/app.json", ".obsidian/x.md", ".claude/skills/x.md", "Foo.MD", "nota.txt", "", "a//b.md"])(
    "rejects %s",
    (p) => {
      if (p === "a//b.md") return expect(normalizePath(p)).toBe("a/b.md");
      expect(() => normalizePath(p)).toThrow(VaultError);
    },
  );
  it("accepts and normalizes", () => {
    expect(normalizePath("./Diário/2026-07-24.md")).toBe("Diário/2026-07-24.md");
  });
  it("protected and indexable", () => {
    expect(isProtected("Profissional/Projetos/x.md")).toBe(true);
    expect(isProtected("ProfissionalX.md")).toBe(false);
    expect(isIndexable("Templates/Diário.md")).toBe(false);
    expect(isIndexable("Pessoal/a.md")).toBe(true);
    expect(isIndexable(".obsidian/a.md")).toBe(false);
  });
});

describe("parseNote", () => {
  it("reads inline and block tags, links, title", () => {
    const n = parseNote("x/Livro.md", "---\ntags:\n  - leitura/ficcao\n  - cosmere\ntype: leitura\n---\n# Oathbringer\nver [[Outra Nota|alias]] e [[Outra Nota#sec]]");
    expect(n.tags).toEqual(["leitura/ficcao", "cosmere"]);
    expect(n.fm.type).toBe("leitura");
    expect(n.title).toBe("Oathbringer");
    expect(n.links).toEqual(["Outra Nota"]);
  });
  it("survives malformed or missing frontmatter", () => {
    expect(parseNote("a.md", "---\ntags: [a\n---\ntexto").body).toBe("texto");
    expect(parseNote("Pasta/Sem fm.md", "só texto").title).toBe("Sem fm");
  });
});

describe("chunkNote", () => {
  it("splits by heading with title prefix", () => {
    const c = chunkNote("D.md", "# Dia\nintro\n## Aprendi\nalgo\n### Detalhe\nmais\n```\n# não é título\n```");
    expect(c.map((x) => x.heading)).toEqual(["Dia", "Dia > Aprendi", "Dia > Aprendi > Detalhe"]);
    expect(c[1].text.startsWith("Dia — Dia > Aprendi\n\nalgo")).toBe(true);
    expect(c[2].text).toContain("# não é título");
  });
  it("splits long sections and never returns empty", () => {
    const long = Array.from({ length: 30 }, (_, i) => `parágrafo ${i} ` + "x".repeat(200)).join("\n\n");
    const c = chunkNote("L.md", long);
    expect(c.length).toBeGreaterThan(1);
    expect(c.every((x) => x.text.length < 2600)).toBe(true);
    expect(chunkNote("Vazia.md", "---\na: 1\n---\n")).toHaveLength(1);
  });
});

describe("applyEdits", () => {
  it("applies in order", () => {
    expect(applyEdits("a b c", [{ old_text: "b", new_text: "B" }, { old_text: "B c", new_text: "x" }])).toBe("a x");
  });
  it("rejects missing and repeated text, naming the edit", () => {
    expect(() => applyEdits("a b", [{ old_text: "z", new_text: "" }])).toThrow(/Edit 1: old_text not found/);
    expect(() => applyEdits("a a", [{ old_text: "b", new_text: "" }])).toThrow(VaultError);
    expect(() => applyEdits("aa b", [{ old_text: "b", new_text: "c" }, { old_text: "a", new_text: "" }])).toThrow(/Edit 2: .*more than once/);
    expect(() => applyEdits("a", [])).toThrow(VaultError);
  });
});

describe("renderTemplate", () => {
  it("fills dates in São Paulo time", () => {
    const tpl = 'created: <% tp.date.now("YYYY-MM-DD") %>\n# <% tp.date.now("ddd, DD/MM/YY") %>';
    // 2026-07-25 02:00 UTC is still 24/07 (Friday) in São Paulo
    expect(renderTemplate(tpl, new Date("2026-07-25T02:00:00Z"))).toBe("created: 2026-07-24\n# sex, 24/07/26");
  });
});

describe("localDate", () => {
  it("uses the configured timezone and locale", () => {
    setConfig({ timezone: "UTC", locale: "en-US" });
    expect(localDate(new Date("2026-07-25T02:00:00Z"))).toMatchObject({ YYYY: "2026", MM: "07", DD: "25", ddd: "Sat" });
    setConfig(PT_CONFIG);
    expect(localDate(new Date("2026-07-25T02:00:00Z")).ddd).toBe("sex");
  });
});

describe("rank", () => {
  it("rrf favours items present in both lists", () => {
    expect(rrf([["a", "b", "c"], ["c", "d"]])[0]).toBe("c");
  });
  it("ftsQuery quotes terms and drops syntax", () => {
    expect(ftsQuery('RAG "x" OR (Meerkat)*')).toBe('"rag" OR "or" OR "meerkat"');
    expect(ftsQuery("?")).toBe("");
  });
});
