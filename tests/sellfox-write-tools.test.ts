import test from "node:test";
import assert from "node:assert/strict";
import {
  adsWriteMcpTools, isAdsWriteTool, adsPlanDigest, executeAdsWriteTool, type ScopedProposal,
} from "@/lib/sellfox/write-tools";

const approved: ScopedProposal = {
  id: "p1", organizationId: "org", workspaceId: "ws",
  action: "LOWER_BID", entityType: "SP:keyword", externalId: "123456",
  status: "APPROVED", current: { bid: 1.0 }, proposed: { bidMultiplier: 0.7 },
};

const base = () => ({
  findApproved: async (_ids: string[]) => [approved],
  generate: async () => ({ created: 1 }),
  capability: () => ({ enabled: false, transport: "unimplemented" as const, note: "未开启" }),
});

test("ads write tools are declared with correct hints and strict schemas", () => {
  assert.equal(adsWriteMcpTools.length, 4);
  for (const tool of adsWriteMcpTools) assert.equal(tool.inputSchema.additionalProperties, false);
  const capability = adsWriteMcpTools.find(t => t.name === "write_capabilities")!;
  assert.equal(capability.annotations?.readOnlyHint, true, "能力清单是只读的");
  for (const name of ["ads_proposal_generate", "ads_proposal_review", "ads_proposal_execute"]) {
    assert.equal(adsWriteMcpTools.find(t => t.name === name)?.annotations?.readOnlyHint, false);
  }
  assert.equal(isAdsWriteTool("ads_proposal_execute"), true);
  assert.equal(isAdsWriteTool("research_read"), false);
});

test("write_capabilities honestly reports NOT_IMPLEMENTED domains and never claims a store write", async () => {
  const result = await executeAdsWriteTool("write_capabilities", { workspaceId: "ws" }, base());
  const caps = result.capabilities as { domain: string; status: string; realExecutor: boolean; tools: string[] }[];
  assert.equal(result.ok, true);
  const ads = caps.find(c => c.domain === "ads_bid_proposal")!;
  assert.equal(ads.status, "protocol_ready_transport_not_implemented");
  assert.equal(ads.realExecutor, false);
  for (const domain of ["listing_update", "fba_shipment_create", "promotion_coupon_create"]) {
    const d = caps.find(c => c.domain === domain)!;
    assert.equal(d.status, "not_implemented");
    assert.equal(d.realExecutor, false);
    assert.deepEqual(d.tools, []);
  }
  assert.ok(caps.some(c => c.domain === "workspace_data_sync" && c.status === "ready" && c.realExecutor));
});

test("review returns deterministic digest and honest NOT_IMPLEMENTED capability, no write", async () => {
  const deps = base();
  let decided = 0;
  const result = await executeAdsWriteTool("ads_proposal_review", { workspaceId: "ws", ids: ["p1"] }, { ...deps, decide: () => { decided += 1; throw new Error("SHOULD_NOT_DECIDE"); } });
  assert.equal(result.ok, true);
  const preview = result.preview as Record<string, unknown>;
  assert.equal(typeof preview.digest, "string");
  assert.equal((preview.digest as string).length, 64);
  assert.equal((preview.capability as Record<string, unknown>).transport, "unimplemented");
  assert.equal(decided, 0, "review 绝不触发执行闸门");
  assert.equal(adsPlanDigest({ ids: ["p1"], proposals: [approved] }), preview.digest);
  assert.equal(adsPlanDigest({ ids: ["p1"], proposals: [approved] }), adsPlanDigest({ ids: ["p1"], proposals: [approved] }));
});

test("execute fails closed: applied=0 and NOT_ENABLED, never claims success", async () => {
  const deps = base();
  let decided = 0;
  const digest = adsPlanDigest({ ids: ["p1"], proposals: [approved] });
  const result = await executeAdsWriteTool("ads_proposal_execute", {
    workspaceId: "ws", ids: ["p1"], expectedDigest: digest, expectedRevision: 0,
    userConfirmation: "用户明确回复：确认按该计划执行",
  }, { ...deps, decide: (input) => { decided += 1; const { decideAdsExecution } = require("@/lib/sellfox/ads-write"); return decideAdsExecution(input); } });
  assert.equal(decided, 1);
  assert.equal(result.applied, 0);
  assert.equal(result.ok, false);
  const execution = result.execution as Record<string, unknown>;
  assert.equal((execution.items as { code: string }[])[0].code, "NOT_ENABLED");
  assert.match(String(result.note), /未发生任何写回/);
});

test("execute rejects stale digest/revision and missing human confirmation before any gate call", async () => {
  const deps = base();
  let decided = 0;
  const gate = { ...deps, decide: () => { decided += 1; throw new Error("SHOULD_NOT_DECIDE"); } };
  const digest = adsPlanDigest({ ids: ["p1"], proposals: [approved] });
  await assert.rejects(
    executeAdsWriteTool("ads_proposal_execute", { workspaceId: "ws", ids: ["p1"], expectedDigest: "0".repeat(64), expectedRevision: 0, userConfirmation: "x" }, gate),
    /STALE_ADS_PLAN/,
  );
  await assert.rejects(
    executeAdsWriteTool("ads_proposal_execute", { workspaceId: "ws", ids: ["p1"], expectedDigest: digest, expectedRevision: 0, userConfirmation: "  " }, gate),
    /HUMAN_CONFIRMATION_REQUIRED/,
  );
  assert.equal(decided, 0, "任何校验失败都不得触达执行闸门");
});

test("execute rejects cross-workspace or non-approved proposals", async () => {
  const deps = { ...base(), findApproved: async () => [{ ...approved, workspaceId: "other" }] };
  await assert.rejects(
    executeAdsWriteTool("ads_proposal_review", { workspaceId: "ws", ids: ["p1"] }, deps),
    /NOT_FOUND_OR_NOT_APPROVED/,
  );
});

test("rejects credential-shaped arguments", async () => {
  await assert.rejects(
    executeAdsWriteTool("ads_proposal_generate", { workspaceId: "ws", apiKey: "secret" }, base()),
    /CREDENTIAL_FIELD_REJECTED/,
  );
});
