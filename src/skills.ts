import { config } from "./config";
import type { Repo } from "./github";


const preamble = (today: string) => {
  const c = config();
  return `You are running a vault skill over remote MCP, not in Claude Code. Map the instructions below to the MCP tools:
- Read a file → read_note; list/find notes → list_notes or search_vault.
- Create a file → create_note (frontmatter required: tags, type, created YYYY-MM-DD).
- Edit a file → read_note to get the sha, then edit_note; append to the daily note → append_to_note.
- Move/rename/archive → move_note. There is no delete: to "delete", move to ${c.archiveFolder}/.
${c.protectedFolder ? `- ${c.protectedFolder}/ → only write_protected, and only when the owner explicitly asks.\n` : ""}- Index notes built from Dataview queries don't need editing.
- Commits are automatic: every write is already a commit.
Today (${c.timezone}) is ${today}.

---

`;
};

export async function loadSkill(repo: Repo, name: string, today: string): Promise<string> {
  const dir = name.replace(/_/g, "-");
  const file = await repo.get(`${config().skillsDir}/${dir}/SKILL.md`);
  if (!file) return `Skill "${name}" not found in the vault.`;
  const body = file.text.replace(/^---[\s\S]*?---\n/, "");
  return preamble(today) + body;
}
