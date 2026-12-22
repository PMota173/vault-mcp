/** Per-vault conventions. Set via the VAULT_CONFIG var in wrangler.jsonc; anything left out uses these defaults. */
export interface VaultConfig {
  /** Free text about the vault and its owner, added to the instructions every AI client receives. */
  about: string;
  timezone: string; // dates for daily notes and templates
  locale: string; // weekday names for the template token ddd
  dailyFolder: string; // daily notes live at <dailyFolder>/YYYY-MM-DD.md
  dailyTemplate: string; // rendered when append_to_note creates today's note
  profileNote: string; // what get_profile returns
  archiveFolder: string; // "deleting" moves notes here
  protectedFolder: string; // writable only through write_protected; "" disables it
  readOnly: string[]; // "Folder/" prefixes or bare file names, never written over MCP
  notIndexed: string[]; // folder prefixes left out of search
  requiredFrontmatter: string[]; // keys a new note must have (outside the protected folder)
  noteTypes: string[]; // allowed values of the `type` filter; [] means any string
  skillsDir: string; // <skillsDir>/<name-with-dashes>/SKILL.md
  skills: Record<string, string>; // skill name -> one-line description, served by get_skill and as MCP prompts
}

export const DEFAULTS: VaultConfig = {
  about: "",
  timezone: "UTC",
  locale: "en-US",
  dailyFolder: "Journal",
  dailyTemplate: "Templates/Daily.md",
  profileNote: "About me.md",
  archiveFolder: "Archive",
  protectedFolder: "",
  readOnly: ["Templates/", "CLAUDE.md", "AGENTS.md", "GEMINI.md"],
  notIndexed: ["Templates/", "Attachments/"],
  requiredFrontmatter: [],
  noteTypes: [],
  skillsDir: ".claude/skills",
  skills: {},
};

// Module-level is safe: one deployment serves one vault, so every request sets the same value.
let cfg: VaultConfig = DEFAULTS;
export const config = () => cfg;

export function setConfig(raw?: Partial<VaultConfig> | string) {
  const v = typeof raw === "string" ? (JSON.parse(raw) as Partial<VaultConfig>) : raw;
  cfg = { ...DEFAULTS, ...v };
  return cfg;
}
