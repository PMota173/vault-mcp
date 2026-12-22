import type { Repo } from "./github";

export const SKILLS = {
  dump: "Recebe um despejo de pensamento solto e salva estruturado no vault.",
  revisao_semanal: "Resumo da semana: o que foi capturado, notas antigas pra revisitar, coisas paradas.",
  registrar_leitura: "Cria/atualiza nota de livro em Leituras/ com progresso, reações e citações.",
  processar_inbox: "Organiza o que está em _Inbox/: destino, frontmatter, tags.",
  revisar_nota: "Corrige gramática/clareza de uma nota, sempre mostrando a proposta antes de aplicar.",
} as const;
export type SkillName = keyof typeof SKILLS;

const PREAMBLE = `Você está executando uma skill do vault do Pedro por MCP remoto, não no Claude Code. Traduza as instruções abaixo para as ferramentas MCP:
- Ler arquivo → read_note; listar/achar notas → list_notes ou search_vault.
- Criar arquivo → create_note (frontmatter obrigatório: tags, type, created YYYY-MM-DD).
- Editar arquivo → read_note para pegar o sha, depois edit_note; acrescentar no Diário → append_to_note.
- Mover/renomear/arquivar → move_note. Não existe apagar: para "apagar", mova para _Arquivo/.
- Profissional/ → só write_profissional, e só com pedido explícito do Pedro.
- Índices (_Index, _Projetos, _Livros) são Dataview: não precisam ser editados.
- Commit/git é automático: cada escrita já vira um commit.
Hoje (America/Sao_Paulo) é {{today}}.

---

`;

export async function loadSkill(repo: Repo, name: SkillName, today: string): Promise<string> {
  const dir = name.replace(/_/g, "-");
  const file = await repo.get(`.claude/skills/${dir}/SKILL.md`);
  if (!file) return `Skill "${name}" não encontrada no vault.`;
  const body = file.text.replace(/^---[\s\S]*?---\n/, "");
  return PREAMBLE.replace("{{today}}", today) + body;
}
