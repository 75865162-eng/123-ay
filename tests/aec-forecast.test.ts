import assert from "node:assert/strict";
import test from "node:test";

import {
  baseWeight, cleanBaseDaily, forecastBySeasonality, validateWeights,
  type AecSalesSample,
} from "@/lib/aec/forecast";

const W12 = [10, 20, 30, 40, 50, 60, 70, 80, 100, 90, 60, 30]; // 文档 2.1 演示权重
const cleanSamples: AecSalesSample[] = Array.from({ length: 60 }, (_, i) => ({
  date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, units: 100,
}));

test("AEC 权重校验：12 个 10–100 整数", () => {
  assert.equal(validateWeights(W12).ok, true);
  assert.equal(validateWeights([10, 20]).ok, false);
  assert.equal(validateWeights([...W12.slice(0, 11), 5]).ok, false);
  assert.equal(validateWeights([...W12.slice(0, 11), 101]).ok, false);
  assert.equal(validateWeights([...W12.slice(0, 11), "100"]).ok, true); // 字符串数字可被接受
});

test("AEC 基准权重 = 12 月均值", () => {
  assert.equal(baseWeight(W12), 640 / 12); // 10+20+30+40+50+60+70+80+100+90+60+30 = 640
});

test("AEC 低基数保护：全是断货样本 → 拒绝放大，LOW_CONFIDENCE + 空预测", () => {
  const samples: AecSalesSample[] = [
    { date: "2026-01-01", units: 16, stockout: true },
    { date: "2026-01-02", units: 16, stockout: true },
  ];
  const r = forecastBySeasonality(samples, { weights: W12, mode: "STANDARDIZED" });
  assert.equal(r.status, "LOW_CONFIDENCE");
  assert.equal(r.baseDailyDemand, null);
  assert.equal(r.monthly.length, 0);
  assert.equal(r.horizonTotals.BASE, null);
  assert.ok(r.reasons.some(x => x.includes("拒绝按权重放大")));
});

test("AEC 广告关闭样本被剔除，不作为需求基准", () => {
  const samples: AecSalesSample[] = [
    { date: "2026-01-01", units: 100 },
    { date: "2026-01-02", units: 100 },
    { date: "2026-01-03", units: 5, adsOff: true },
    { date: "2026-01-04", units: 100 },
  ];
  const c = cleanBaseDaily(samples);
  assert.equal(c.excluded, 1);
  assert.equal(c.usable, 3);
  assert.equal(c.daily, 100); // 不受 5 件异常值拖低
});

test("AEC 权重比例正确：全年标准化 W=100 月需求是 W=10 月的 10 倍", () => {
  const r = forecastBySeasonality(cleanSamples, { weights: W12, mode: "STANDARDIZED" });
  assert.equal(r.status, "READY");
  assert.equal(r.confidence, "HIGH"); // 60 个干净样本、无剔除 → HIGH
  const jan = r.monthly[0]; // 权重10
  const sep = r.monthly[8]; // 权重100
  assert.ok(Math.abs(jan.weight - 10) < 1e-9);
  assert.ok(Math.abs(sep.weight - 100) < 1e-9);
  // 同天数月（1月31天 vs 9月30天），按权重比×天数比
  const ratio = sep.base! / jan.base!;
  assert.ok(Math.abs(ratio - (100 / 10) * (30 / 31)) < 0.01, `ratio=${ratio}`);
});

test("AEC 三场景单调：保守 <= 基准 <= 增长", () => {
  const r = forecastBySeasonality(cleanSamples, { weights: W12, mode: "STANDARDIZED" },
    { conservative: 0.8, base: 1, growth: 1.25 });
  for (const m of r.monthly) {
    assert.ok(m.conservative! <= m.base! && m.base! <= m.growth!);
  }
  assert.ok(r.horizonTotals.CONSERVATIVE! < r.horizonTotals.BASE!);
  assert.ok(r.horizonTotals.BASE! < r.horizonTotals.GROWTH!);
});

test("AEC 基准月对比模式：以 baseMonth 权重为分母", () => {
  const standardized = forecastBySeasonality(cleanSamples, { weights: W12, mode: "STANDARDIZED" });
  const baseMonthMode = forecastBySeasonality(cleanSamples, { weights: W12, mode: "BASE_MONTH", baseMonth: 1 });
  // 两种模式在 baseMonth=1 且 W_base≠W_1 时结果不同
  assert.notEqual(standardized.monthly[8].base, baseMonthMode.monthly[8].base);
  // BASE_MONTH 模式：9月/1月 = 权重比(100/10)=10（同为31/30天需修正，用权重比验证）
  const ratio = baseMonthMode.monthly[8].base! / baseMonthMode.monthly[0].base!;
  assert.ok(Math.abs(ratio - 10 * (30 / 31)) < 0.01);
});

test("AEC 权重突变不自动放大预算：预测只是需求值，无广告/采购动作字段", () => {
  const r = forecastBySeasonality(cleanSamples, { weights: W12, mode: "STANDARDIZED" });
  // 结果对象不含任何 budget/bid/quantity 自动动作字段（动作由决策层+审批产生）
  const keys = Object.keys(r);
  assert.ok(!keys.some(k => /budget|bid|purchase|order/i.test(k)));
});
