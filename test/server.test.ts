import { it, expect } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { buildServer } from "../src/tools";
import { PT_CONFIG } from "./fixture-config";

it("lists tools and prompts over HTTP (legacy 2025 client)", async () => {
  const h = createMcpHandler(() => buildServer({ GITHUB_TOKEN: "x", GITHUB_REPO: "a/b", VAULT_CONFIG: PT_CONFIG } as never));
  const call = (body: unknown) =>
    h.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) }));
  const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  const it1 = await init.text();
  expect(it1).toContain("second brain");
  const tools = await (await call({ jsonrpc: "2.0", id: 2, method: "tools/list" })).text();
  const names = [...tools.matchAll(/"name":"([a-z_]+)"/g)].map((m) => m[1]);
  console.log(names.join(","));
  expect(names).toContain("write_protected");
  const prompts = await (await call({ jsonrpc: "2.0", id: 3, method: "prompts/list" })).text();
  expect(prompts).toContain("revisao_semanal");
});

it("defaults: no protected-folder tool and no skills", async () => {
  const h = createMcpHandler(() => buildServer({ GITHUB_TOKEN: "x", GITHUB_REPO: "a/b" } as never));
  const post = (body: unknown) =>
    h.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) }));
  await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  const tools = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).text();
  const names = [...tools.matchAll(/"name":"([a-z_]+)"/g)].map((m) => m[1]);
  expect(names).not.toContain("write_protected");
  expect(names).not.toContain("get_skill");
  expect(tools).toContain("Journal/YYYY-MM-DD.md");
});
