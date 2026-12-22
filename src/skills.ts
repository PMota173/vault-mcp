import type { Repo } from "./github";

export const SKILLS = {
  dump: "Takes a loose brain dump and saves it, structured, in the vault.",
  revisao_semanal: "Weekly summary: what was captured, old notes worth revisiting, stalled items.",
  registrar_leitura: "Creates/updates a book note in Leituras/ with progress, reactions and quotes.",
  processar_inbox: "Organizes what is in _Inbox/: destination, frontmatter, tags.",
  revisar_nota: "Fixes a note's grammar/clarity, always showing the proposal before applying it.",
} as const;
export type SkillName = keyof typeof SKILLS;

const PREAMBLE = `You are running a vault skill over remote MCP, not in Claude Code. Map the instructions below to the MCP tools:
- Read a file → read_note; list/find notes → list_notes or search_vault.
- Create a file → create_note (frontmatter required: tags, type, created YYYY-MM-DD).
- Edit a file → read_note to get the sha, then edit_note; append to the daily note → append_to_note.
- Move/rename/archive → move_note. There is no delete: to "delete", move to _Arquivo/.
- Profissional/ → only write_profissional, and only when the owner explicitly asks.
- Indexes (_Index, _Projetos, _Livros) are Dataview queries: they don't need editing.
- Commits are automatic: every write is already a commit.
Today (America/Sao_Paulo) is {{today}}.

---

`;

export async function loadSkill(repo: Repo, name: SkillName, today: string): Promise<string> {
  const dir = name.replace(/_/g, "-");
  const file = await repo.get(`.claude/skills/${dir}/SKILL.md`);
  if (!file) return `Skill "${name}" not found in the vault.`;
  const body = file.text.replace(/^---[\s\S]*?---\n/, "");
  return PREAMBLE.replace("{{today}}", today) + body;
}
