import assert from "node:assert/strict";
import test from "node:test";

import {
  AEC_RISK_PRIORITY, classifyHealth, evaluateInventoryHealth, mergeChildHealth,
  type AecInventoryHealth,
} from "@/lib/aec/inventory-health";

const demand30 = Array.from({ length: 30 }, () => 20); // 日均20 → 月600件

test("AEC 库存分档：2.5/3.5/5 月阈值", () => {
  assert.equal(classifyHealth(2.0, 2.0, false), "INSUFFICIENT");
  assert.equal(classifyHealth(2.5, 2.5, false), "HEALTHY");
  assert.equal(classifyHealth(3.5, 3.5, false), "HEALTHY");
  assert.equal(classifyHealth(4.0, 4.0, false), "OVERSTOCK");
  assert.equal(classifyHealth(6.0, 6.0, false), "SEVERE_OVERSTOCK");
  assert.equal(classifyHealth(null, null, false), "NEEDS_DATA");
});

test("AEC 风险优先：总供给看着够，但断货早于到货 → 马上断货", () => {
  // FBA 只有 300 件（15 天），30 天后到 1000 件，总供给超 2 月
  const r = evaluateInventoryHealth({
    fbaAvailable: 300,
    inbound: [{ quantity: 1000, eta: "2026-02-10" }],
    dailyDemand: demand30,
    today: "2026-01-01",
  });
  assert.equal(r.level, "STOCKOUT_IMMINENT");
  assert.ok(r.stockoutDate);
  assert.ok(r.reasons.some(x => x.includes("断货")));
});

test("AEC 无 ETA 在途不计入确定供给", () => {
  const r = evaluateInventoryHealth({
    fbaAvailable: 600,
    inbound: [{ quantity: 5000, eta: null }],
    dailyDemand: demand30,
    today: "2026-01-01",
  });
  assert.equal(r.effectiveInbound, 0);
  assert.equal(r.ignoredInbound, 5000);
  assert.equal(r.level, "INSUFFICIENT"); // 只看 600/20/30=1 月 → 不足，验证不被 5000 抬高成冗余
  assert.equal(r.supplyCoverageMonths, r.fbaCoverageMonths);
});

test("AEC 晚于断货日到达的在途不提前抵扣（逐日模拟）", () => {
  const r = evaluateInventoryHealth({
    fbaAvailable: 100, // 5 天售罄
    inbound: [{ quantity: 500, eta: "2026-01-20" }], // 第20天才到
    dailyDemand: demand30,
    today: "2026-01-01",
  });
  assert.equal(r.stockoutDate, "2026-01-06"); // 第6天(100/20=5, 第6天用完)
  const day1 = r.projection[0];
  const day20 = r.projection[19];
  assert.equal(day1.inbound, 0);
  assert.equal(day20.inbound, 500);
});

test("AEC 风险优先合并：父 ASIN 下任一子 SKU 断货 → 家族=马上断货", () => {
  const mk = (level: AecInventoryHealth["level"]): AecInventoryHealth => ({
    level, label: "", fbaCoverageMonths: null, supplyCoverageMonths: null,
    effectiveInbound: null, ignoredInbound: null, stockoutDate: null,
    daysOfCover: null, projection: [], reasons: [],
  });
  assert.equal(mergeChildHealth([mk("HEALTHY"), mk("STOCKOUT_IMMINENT"), mk("OVERSTOCK")]), "STOCKOUT_IMMINENT");
  assert.ok(AEC_RISK_PRIORITY.STOCKOUT_IMMINENT < AEC_RISK_PRIORITY.HEALTHY);
});

test("AEC 缺数据不造数：无 FBA 或无需求 → NEEDS_DATA", () => {
  const r = evaluateInventoryHealth({ fbaAvailable: null, inbound: [], dailyDemand: demand30, today: "2026-01-01" });
  assert.equal(r.level, "NEEDS_DATA");
  assert.equal(r.projection.length, 0);
});

test("AEC 严重积压独立标记（>5月不被'合适'覆盖）", () => {
  const r = evaluateInventoryHealth({
    fbaAvailable: 6000, inbound: [], dailyDemand: demand30, today: "2026-01-01",
  });
  assert.equal(r.level, "SEVERE_OVERSTOCK");
});
