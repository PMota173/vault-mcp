// Full reindex, in batches (free plan CPU limit). Usage: WEBHOOK_SECRET=... node scripts/reindex.mjs https://vault-mcp.<sub>.workers.dev
import { createHmac } from "node:crypto";
const [url] = process.argv.slice(2);
const secret = process.env.WEBHOOK_SECRET;
if (!url || !secret) throw new Error("usage: WEBHOOK_SECRET=... node scripts/reindex.mjs <PUBLIC_URL>");
for (let i = 0; i < 100; i++) {
  const body = JSON.stringify({ at: Date.now() });
  const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  const r = await fetch(`${url}/admin/reindex`, { method: "POST", body, headers: { "X-Hub-Signature-256": sig, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  const j = await r.json();
  console.log(j);
  if (!j.remaining) break;
}
