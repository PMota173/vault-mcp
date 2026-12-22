// Retrieval eval. Usage: WEBHOOK_SECRET=... node eval/run.mjs https://vault-mcp.<sub>.workers.dev
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { score } from "./metrics.mjs";

const [url] = process.argv.slice(2);
const secret = process.env.WEBHOOK_SECRET;
if (!url || !secret) throw new Error("usage: WEBHOOK_SECRET=... node eval/run.mjs <PUBLIC_URL>");
const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url)));

const CONFIGS = [
  { name: "hybrid + rerank", mode: "hybrid", rerank: true },
  { name: "hybrid", mode: "hybrid", rerank: false },
  { name: "semantic + rerank", mode: "semantic", rerank: true },
  { name: "semantic only", mode: "semantic", rerank: false },
  { name: "keyword only", mode: "keyword", rerank: false },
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
const lines = [`# Retrieval eval — ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, "", `${golden.length} questions (\`eval/golden.json\`).`, "",
  "| Configuration | Recall@1 | Recall@3 | Recall@5 | MRR |", "|---|---|---|---|---|"];
const detail = [];
for (const cfg of CONFIGS) {
  const results = await run(cfg);
  const s = score(results, golden);
  lines.push(`| ${cfg.name} | ${pct(s.recall[1])} | ${pct(s.recall[3])} | ${pct(s.recall[5])} | ${s.mrr.toFixed(2)} |`);
  console.log(cfg.name, s.recall, s.mrr.toFixed(3));
  detail.push("", `## ${cfg.name}: questions not answered first`, "");
  golden.forEach((g, i) => {
    if (s.ranks[i] !== 1)
      detail.push(`- **${g.q}** (${g.kind}) — expected \`${g.expect[0]}\`, rank ${s.ranks[i] ?? "—"}; got: ${results[i].paths.slice(0, 3).map((p) => `\`${p}\``).join(", ") || "nothing"}`);
  });
}
const file = new URL(`./results/${new Date().toISOString().slice(0, 10)}.md`, import.meta.url);
writeFileSync(file, [...lines, ...detail, ""].join("\n"));
console.log("report:", file.pathname);
