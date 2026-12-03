import test from "node:test";
import assert from "node:assert/strict";
import { NextResponse } from "next/server";
import { handleResearchBearerMcp, type ResearchBearerDependencies, type ResearchMcpIdentity } from "@/lib/lili/research-bearer-mcp";

const baseIdentity: ResearchMcpIdentity = { id: "cred", userId: "u", organizationId: "org", workspaceId: "ws", revision: 1, tools: ["research_read"] };
const user = { id: "u", organizationId: "org", organizationName: "O", role: "owner", email: "e@x.test", name: "N" };
function fixture(tools: string[], adsWrite?: ResearchBearerDependencies["adsWrite"]) {
  const deps: ResearchBearerDependencies = {
    authenticate: async () => ({ ...baseIdentity, tools }),
    permission: async () => ({ ok: true, user }),
    audit: async () => {},
    adsWrite,
    // research 工具调用不触达；写工具分支在它之前拦截，因此这里不会误用。
    dispatch: async () => NextResponse.json({ run: { id: "r", status: "COMPLETED", results: [] } }),
  };
  return deps;
}
async function rpc(deps: ResearchBearerDependencies, method: string, params?: unknown) {
  const body = { jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) };
  const request = new Request("http://x/api/lili/mcp", { method: "POST", headers: { authorization: "Bearer amcp_x", "content-type": "application/json" } });
  return handleResearchBearerMcp(request, body, deps);
}

test("initialize declares writeEnabled=false by default and true only when write tools are granted", async () => {
  const off = await (await rpc(fixture(["research_read"]), "initialize", { protocolVersion: "2025-06-18" })).json();
  assert.equal(off.result._meta.writeEnabled, false);
  assert.deepEqual(off.result._meta.writeTools.sort(), ["ads_proposal_execute", "ads_proposal_generate", "ads_proposal_review"]);
  assert.equal(off.result._meta.writeTransport, "not_implemented");

  const on = await (await rpc(fixture(["ads_proposal_review", "ads_proposal_execute"]), "initialize", { protocolVersion: "2025-06-18" })).json();
  assert.equal(on.result._meta.writeEnabled, true);
});

test("tools/list exposes capability tool to all, and write tools only to granted credentials", async () => {
  const none = await (await rpc(fixture(["research_read"]), "tools/list")).json();
  assert.equal(none.result.tools.some((t: { name: string }) => t.name.startsWith("ads_proposal_")), false);
  // 能力清单只读，任何有效凭证可见（对齐多宝鱼工具目录透明）。
  assert.equal(none.result.tools.some((t: { name: string }) => t.name === "write_capabilities"), true);

  const granted = await (await rpc(fixture(["ads_proposal_review", "ads_proposal_execute", "ads_proposal_generate"]), "tools/list")).json();
  const writeTools = granted.result.tools.filter((t: { name: string }) => t.name.startsWith("ads_proposal_"));
  assert.deepEqual(writeTools.map((t: { name: string }) => t.name).sort(), ["ads_proposal_execute", "ads_proposal_generate", "ads_proposal_review"]);
  assert.equal(writeTools.every((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint === false), true);
  assert.equal(writeTools.find((t: { name: string }) => t.name === "ads_proposal_review").inputSchema.properties.workspaceId.const, "ws");
});

test("write_capabilities is callable without a write grant", async () => {
  let seen = "";
  const deps = fixture(["research_read"], async (_req, name) => { seen = name; return { ok: true, capabilities: [] }; });
  const response = await rpc(deps, "tools/call", { name: "write_capabilities", arguments: { workspaceId: "ws" } });
  assert.equal(response.status, 200);
  assert.equal(seen, "write_capabilities");
});

test("write tool call is refused when the credential does not grant it — adapter never invoked", async () => {
  let invoked = 0;
  const deps = fixture(["research_read"], async () => { invoked += 1; return { ok: true }; });
  const response = await rpc(deps, "tools/call", { name: "ads_proposal_execute", arguments: { workspaceId: "ws", ids: ["p1"], expectedDigest: "0".repeat(64), expectedRevision: 0, userConfirmation: "yes" } });
  assert.equal(response.status, 403);
  assert.equal(invoked, 0, "未授权写工具绝不触达适配层");
});

test("granted write tool is dispatched to the fail-closed adapter and returns its HONEST result", async () => {
  let seen = "";
  const deps = fixture(["ads_proposal_execute"], async (_req, name, args) => { seen = name; return { ok: false, applied: 0, execution: { items: [{ code: "NOT_IMPLEMENTED" }] }, note: "未发生任何写回" }; });
  const response = await rpc(deps, "tools/call", { name: "ads_proposal_execute", arguments: { workspaceId: "ws", ids: ["p1"], expectedDigest: "a".repeat(64), expectedRevision: 0, userConfirmation: "确认" } });
  assert.equal(response.status, 200);
  assert.equal(seen, "ads_proposal_execute");
  const body = await response.json();
  const out = JSON.parse(body.result.content[0].text);
  assert.equal(out.applied, 0);
  assert.equal(out.ok, false);
  assert.match(out.note, /未发生任何写回/);
});

test("missing write adapter fails closed with WRITE_ADAPTER_UNAVAILABLE", async () => {
  const response = await rpc(fixture(["ads_proposal_review"]), "tools/call", { name: "ads_proposal_review", arguments: { workspaceId: "ws", ids: ["p1"] } });
  const body = await response.json();
  const out = JSON.parse(body.result.content[0].text);
  assert.equal(out.error, "WRITE_ADAPTER_UNAVAILABLE");
});
