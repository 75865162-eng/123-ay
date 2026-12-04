import { test } from "node:test";
import assert from "node:assert/strict";
import { hasQuantitativeMarketClaim } from "@/lib/selection-research/engine";
import type { CallRecord, Run, StageResult } from "@/lib/selection-research/types";

function makeCall(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    id: "mkt-1", projectId: "p", stage: 2, skill: "s", service: "sellersprite", provider: "sellersprite", tool: "sellersprite__asin_list",
    arguments: {}, requestedAt: "", status: "SUCCEEDED", paid: false, reservedUnits: 0, billing: "FREE", retryCount: 0,
    inputSchema: { type: "object" }, rawResponse: { items: [{ asin: "B0X", price: 89.99, monthlySales: 179980 }] }, ...overrides,
  };
}
function makeRun(mode: Run["mode"], calls: CallRecord[]): Run {
  return {
    version: 1, id: "r", revision: 0, scope: { organizationId: "o", workspaceId: "w", ownerId: "u" },
    requirement: "", marketplace: "US", mode, createdAt: "", updatedAt: "", status: "RUNNING", stage: 2,
    skills: [], registry: [], policies: {}, limits: {}, calls, results: [], decisions: [], actions: [],
  };
}
const emptyResult: StageResult = { summary: "", claims: [] };

test("fixture 隔离样本不受量化闸门限制", () => {
  const run = makeRun("fixture", [makeCall()]);
  const result: StageResult = { ...emptyResult, claims: [{ text: "已保存隔离样本响应", kind: "observed", evidenceIds: ["mkt-1"] }] };
  assert.equal(hasQuantitativeMarketClaim(run, result), true);
});

test("live 无成功市场取数时不触发闸门", () => {
  const run = makeRun("live", [makeCall({ status: "FAILED", provider: "sellersprite" })]);
  assert.equal(hasQuantitativeMarketClaim(run, emptyResult), true);
});

test("live 有市场取数但只写'返回了数据'的空话 → 拦截", () => {
  const run = makeRun("live", [makeCall()]);
  const result: StageResult = { ...emptyResult, claims: [
    { text: "西柚返回了竞品的价格/评分/销量数据", kind: "observed", evidenceIds: ["mkt-1"] },
    { text: "卖家精灵类目检索命中完整路径", kind: "observed", evidenceIds: ["mkt-1"] },
  ] };
  assert.equal(hasQuantitativeMarketClaim(run, result), false);
});

test("live 有市场取数且含真实业务数字 → 通过", () => {
  const run = makeRun("live", [makeCall()]);
  const result: StageResult = { ...emptyResult, claims: [
    { text: "代表竞品现价带 $37.59–$99.59、中位 $57.06", kind: "observed", evidenceIds: ["mkt-1"] },
    { text: "头部 ASIN 月销约 179,980、评分 4.3、评论 5413 条", kind: "observed", evidenceIds: ["mkt-1"] },
  ] };
  assert.equal(hasQuantitativeMarketClaim(run, result), true);
});

test("数字若只挂在 ERP/assumption 上不算，必须引用市场成功证据", () => {
  const run = makeRun("live", [makeCall()]);
  const result: StageResult = { ...emptyResult, claims: [
    { text: "ERP 店铺表有 179980 行数据", kind: "observed", evidenceIds: ["erp-1"] },
    { text: "假设月销 5000", kind: "assumption", evidenceIds: [] },
  ] };
  assert.equal(hasQuantitativeMarketClaim(run, result), false);
});

test("live 有市场取数但响应无数字（空协议替身）不触发闸门", () => {
  const run = makeRun("live", [makeCall({ rawResponse: { records: [], note: "no market facts" } })]);
  const result: StageResult = { ...emptyResult, claims: [{ text: "Protocol responses received; no market facts asserted.", kind: "observed", evidenceIds: ["mkt-1"] }] };
  assert.equal(hasQuantitativeMarketClaim(run, result), true);
});

test("阶段3+ 不受量化闸门限制", () => {
  const run = { ...makeRun("live", [makeCall()]), stage: 4 };
  assert.equal(hasQuantitativeMarketClaim(run, emptyResult), true);
});
