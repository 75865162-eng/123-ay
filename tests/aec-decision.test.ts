import assert from "node:assert/strict";
import test from "node:test";

import {
  AEC_PRIORITIES, dataQualityBlocked, detectConflicts, makeDecision, type AecDecisionInput,
} from "@/lib/aec/decision";

const lead = { productionDays: 30, domesticDays: 5, oceanDays: 25, safetyDays: 7 };

function baseInput(overrides: Partial<AecDecisionInput> = {}): AecDecisionInput {
  return {
    sku: "SKU-1", asOf: "2026-11-14",
    tags: { lifecycle: "MATURE", strategy: "EXPAND", season: "PRE_PEAK", goal: "PROFIT_MAX" },
    manualLocked: false,
    health: { level: "HEALTHY", stockoutDate: null, supplyCoverageMonths: 3 },
    dataQuality: { staleSnapshot: false, missingCost: false, adsReportStale: false },
    forecastTotals: { base: 18000, growth: 21600 },
    constraint: {
      sku: "SKU-1", asOf: "2026-11-14",
      ads: { spend: 200, sales: 1400, orders: 20, acosPct: 14, windowDays: 7 },
      inventory: { available: 400, inboundConfirmed: 0, agingDays: 40, snapshotAgeHours: 2, snapshotId: "snap-1" },
      economics: { unitPrice: 20, unitCost: 14, grossMarginPct: 30, targetNetMarginPct: 8, currency: "USD" },
      demand: { p50Daily: 10, p90Daily: 13, source: "forecast-v1" },
      lead,
    },
    ...overrides,
  };
}

test("AEC 冲突检测：扩量标签 + 马上断货 → 以断货为约束", () => {
  const r = detectConflicts(baseInput({ health: { level: "STOCKOUT_IMMINENT", stockoutDate: "2026-11-20", supplyCoverageMonths: 0.5 } }));
  assert.ok(r.some(x => x.includes("马上断货") && x.includes("不得扩量")));
});

test("AEC 冲突检测：人工锁定 → AI 不得覆盖", () => {
  const r = detectConflicts(baseInput({ manualLocked: true }));
  assert.ok(r.some(x => x.includes("人工锁定")));
});

test("AEC 数据质量门禁：过期/缺成本/广告未更新任一 → BLOCKED", () => {
  assert.equal(dataQualityBlocked({ staleSnapshot: true, missingCost: false, adsReportStale: false }).length, 1);
  assert.equal(dataQualityBlocked({ staleSnapshot: false, missingCost: true, adsReportStale: true }).length, 2);
  assert.equal(dataQualityBlocked({ staleSnapshot: false, missingCost: false, adsReportStale: false }).length, 0);
});

test("AEC 决策 P0：数据过期 → BLOCKED 且无约束数字", () => {
  const d = makeDecision(baseInput({ dataQuality: { staleSnapshot: true, missingCost: false, adsReportStale: false } }));
  assert.equal(d.status, "BLOCKED");
  assert.equal(d.priority, "P0");
  assert.equal(d.constraint, null);
});

test("AEC 决策 P1：马上断货 → NEEDS_REVIEW，扩量被压倒", () => {
  const d = makeDecision(baseInput({
    health: { level: "STOCKOUT_IMMINENT", stockoutDate: "2026-11-20", supplyCoverageMonths: 0.5 },
    constraint: { ...baseInput().constraint, inventory: { ...baseInput().constraint.inventory, available: 30 } },
  }));
  assert.equal(d.status, "NEEDS_REVIEW");
  assert.equal(d.priority, "P1");
  assert.equal(d.kind, "STOCKOUT_RISK");
  assert.ok(d.idempotencyKey.includes("STOCKOUT_IMMINENT"));
});

test("AEC 决策 P2：清库存策略被遵守（高库存+滞销场景，P1未触发）", () => {
  const b = baseInput();
  const d = makeDecision({
    ...b,
    tags: { ...b.tags, strategy: "CLEARANCE" },
    health: { level: "OVERSTOCK", stockoutDate: null, supplyCoverageMonths: 5 },
    constraint: {
      ...b.constraint,
      inventory: { ...b.constraint.inventory, available: 1000, agingDays: 120 },
    },
  });
  assert.equal(d.priority, "P2");
  assert.equal(d.kind, "CLEARANCE");
});

test("AEC 幂等键稳定：相同输入 → 相同键（防重复触发）", () => {
  const d1 = makeDecision(baseInput());
  const d2 = makeDecision(baseInput());
  assert.equal(d1.idempotencyKey, d2.idempotencyKey);
});

test("AEC 决策不产生广告动作数字本身：金额来自约束引擎", () => {
  const d = makeDecision(baseInput());
  // 决策层不自行造 bid/budget 数字，只允许引用 constraint 结果
  if (d.constraint) assert.ok("decision" in d.constraint && "allowedActions" in d.constraint);
  assert.ok(AEC_PRIORITIES.P1.includes("断货"));
});
