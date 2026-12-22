// Retrieval eval. Usage: WEBHOOK_SECRET=... node eval/run.mjs https://vault-mcp.<sub>.workers.dev
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { score } from "./metrics.mjs";

const [url] = process.argv.slice(2);
const secret = process.env.WEBHOOK_SECRET;
if (!url || !secret) throw new Error("usage: WEBHOOK_SECRET=... node eval/run.mjs <PUBLIC_URL>");
const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url)));

const CONFIGS = [
  { name: "híbrida + rerank", mode: "hybrid", rerank: true },
  { name: "híbrida", mode: "hybrid", rerank: false },
  { name: "semântica + rerank", mode: "semantic", rerank: true },
  { name: "só semântica", mode: "semantic", rerank: false },
  { name: "só palavra-chave", mode: "keyword", rerank: false },
];

async function run(cfg) {
  const out = [];
  for (let i = 0; i < golden.length; i += 5) {
    const body = JSON.stringify({ queries: golden.slice(i, i + 5).map((g) => g.q), mode: cfg.mode, rerank: cfg.rerank });
    const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
    const r = await fetch(`${url}/admin/eval`, { method: "POST", body, headers: { "X-Hub-Signature-256": sig, "Content-Type": "application/json" } });
    if (!r.ok) throw new Error(`${cfg.name}: ${r.status} ${await r.text()}`);
    out.push(...(await r.json()));
  }
  return out;
}

const pct = (x) => `${Math.round(x * 100)}%`;
const lines = [`# Eval de busca — ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, "", `${golden.length} perguntas (\`eval/golden.json\`).`, "",
  "| Configuração | Recall@1 | Recall@3 | Recall@5 | MRR |", "|---|---|---|---|---|"];
const detail = [];
for (const cfg of CONFIGS) {
  const results = await run(cfg);
  const s = score(results, golden);
  lines.push(`| ${cfg.name} | ${pct(s.recall[1])} | ${pct(s.recall[3])} | ${pct(s.recall[5])} | ${s.mrr.toFixed(2)} |`);
  console.log(cfg.name, s.recall, s.mrr.toFixed(3));
  detail.push("", `## ${cfg.name}: perguntas que não acertaram de primeira`, "");
  golden.forEach((g, i) => {
    if (s.ranks[i] !== 1)
      detail.push(`- **${g.q}** (${g.kind}) — esperado \`${g.expect[0]}\`, rank ${s.ranks[i] ?? "—"}; veio: ${results[i].paths.slice(0, 3).map((p) => `\`${p}\``).join(", ") || "nada"}`);
  });
}
const file = new URL(`./results/${new Date().toISOString().slice(0, 10)}.md`, import.meta.url);
writeFileSync(file, [...lines, ...detail, ""].join("\n"));
console.log("relatório:", file.pathname);
