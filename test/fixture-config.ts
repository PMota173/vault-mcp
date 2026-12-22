// A Portuguese vault like the author's, so tests cover non-default conventions (accents, protected folder, required frontmatter).
export const PT_CONFIG = {
  "timezone": "America/Sao_Paulo",
  "locale": "pt-BR",
  "dailyFolder": "Diário",
  "dailyTemplate": "Templates/Diário.md",
  "profileNote": "Sobre mim.md",
  "archiveFolder": "_Arquivo",
  "protectedFolder": "Profissional",
  "requiredFrontmatter": [
    "tags",
    "type",
    "created"
  ],
  "noteTypes": [
    "estudo",
    "projeto",
    "pessoal",
    "profissional",
    "referencia",
    "leitura"
  ],
  "skills": {
    "dump": "Takes a loose brain dump and saves it, structured, in the vault.",
    "revisao_semanal": "Weekly summary: what was captured, old notes worth revisiting, stalled items.",
    "registrar_leitura": "Creates/updates a book note in Leituras/ with progress, reactions and quotes.",
    "processar_inbox": "Organizes what is in _Inbox/: destination, frontmatter, tags.",
    "revisar_nota": "Fixes a note's grammar/clarity, always showing the proposal before applying it."
  }
};
