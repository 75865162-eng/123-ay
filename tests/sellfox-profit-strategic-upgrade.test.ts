import test from "node:test";
import assert from "node:assert/strict";
import {
  sellfoxResampleTrend, sellfoxTrendForMetric, type TrendPoint,
} from "../src/lib/sellfox/row-actions";
import { groupRowsByAsin } from "../src/lib/sellfox/replica-row-group";
import { replicaPage } from "../src/lib/sellfox/replica-pages";

test("日/周/月重采样：日原样、周按月一开始、月按自然月求和，缺日不补零", () => {
  const points: TrendPoint[] = [
    { date: "2026-11-23", value: 10 }, // 周一
    { date: "2026-11-24", value: 20 },
    { date: "2026-11-28", value: null }, // 缺值
    { date: "2026-11-30", value: 5 },
    { date: "2026-12-01", value: 7 },
  ];
  const day = sellfoxResampleTrend(points, "day");
  assert.deepEqual(day, points, "day 原样返回");

  const week = sellfoxResampleTrend(points, "week");
  assert.deepEqual(week.map((p) => [p.date, p.value]), [
    ["2026-11-23", 30], // 10+20，null 跳过
    ["2026-11-30", 12], // 11-30(周一)5 + 12-01(周二)7 同属一周
  ]);

  const month = sellfoxResampleTrend(points, "month");
  assert.deepEqual(month.map((p) => [p.date, p.value]), [
    ["2026-11", 35],
    ["2026-12", 7],
  ]);
});

test("重采样：整段无真实值保留 null，不把缺日当 0", () => {
  const points: TrendPoint[] = [
    { date: "2026-11-23", value: null },
    { date: "2026-11-24", value: null },
  ];
  const week = sellfoxResampleTrend(points, "week");
  assert.equal(week.length, 1);
  assert.equal(week[0].value, null);
});

test("按指标取逐日序列：读真实 daily 映射，缺失为 null", () => {
  const row = { dailyProfit: { "2026-11-23": 12.5, "2026-11-24": null } };
  const series = sellfoxTrendForMetric(row, "dailyProfit", ["2026-11-22", "2026-11-23", "2026-11-24"]);
  assert.deepEqual(series, [
    { date: "2026-11-22", value: null },
    { date: "2026-11-23", value: 12.5 },
    { date: "2026-11-24", value: null },
  ]);
});

test("按ASIN汇总：金额/数量求和、率重算、保留成员、无ASIN单行成组", () => {
  const rows = [
    { id: "a1", asin: "B0AAAAAAAA", msku: "M1", saleRevenue: 100, grossProfit: 30, saleQuantity: 10, netRevenue: 90 },
    { id: "a2", asin: "B0AAAAAAAA", msku: "M2", saleRevenue: 200, grossProfit: 40, saleQuantity: 20, netRevenue: 180 },
    { id: "a3", asin: "B0BBBBBBBB", msku: "M3", saleRevenue: 50, grossProfit: 10, saleQuantity: 5, netRevenue: 45 },
    { id: "a4", msku: "M4", saleRevenue: 8, grossProfit: 2, saleQuantity: 1, netRevenue: 7 },
  ];
  const grouped = groupRowsByAsin(rows);
  assert.equal(grouped.length, 3, "两个同 ASIN 合并 + 一个 ASIN + 一个无ASIN");
  const g = grouped.find((r) => r.__asinKey === "B0AAAAAAAA")!;
  assert.equal(g.saleRevenue, 300);
  assert.equal(g.grossProfit, 70);
  assert.equal(g.saleQuantity, 30);
  assert.equal(g.netRevenue, 270);
  assert.equal(g.grossProfitRate, 70 / 300, "毛利率按合计重算");
  assert.equal(g.netProfitRate, 70 / 270, "净销售额毛利率按合计重算");
  assert.equal(g.msku, null, "多成员 MSKU 不声称单一值");
  assert.equal((g.__members ?? []).length, 2, "保留成员供展开");
  const noAsin = grouped.find((r) => (r.__members ?? [])[0]?.id === "a4")!;
  assert.equal((noAsin.__members ?? []).length, 1, "无ASIN行按自身成组不丢弃");
});

test("销售利润页配置：四项战略级功能所需字段与开关齐备", () => {
  const perf = replicaPage("performance")!;
  const keys = new Set(perf.columns.map((c) => c.key));
  // 表头说明：核心金额列必须带 hint（字段口径）。
  for (const key of ["saleRevenue", "netRevenue", "grossProfit", "grossProfitRate", "netProfitRate", "avgGrossProfit"]) {
    const col = perf.columns.find((c) => c.key === key)!;
    assert.ok(col.hint && col.hint.length > 5, `${key} 必须有表头说明 hint`);
  }
  // 分析入口 + 按ASIN汇总开关 + 平均毛利润列 + 缺字段标注。
  assert.ok(keys.has("analysis"), "必须有分析入口列");
  assert.ok(keys.has("avgGrossProfit"), "必须有平均毛利润列");
  assert.ok(perf.columns.find((c) => c.key === "notaxRevenue")?.kind === "missing", "不含税销售额缺字段需标注 missing 不造数");
  assert.ok(perf.checks.some((c) => c.id === "groupAsin" && !c.disabled), "必须有可用的按ASIN汇总开关");
  // 可见真实费用列已暴露。
  for (const key of ["adCost", "commodityCost", "headTripPrice", "amazonCommissionPrice", "refundPrice", "fbaStorageFeeAmount"]) {
    assert.ok(keys.has(key), `${key} 费用列应可选`);
  }
});
