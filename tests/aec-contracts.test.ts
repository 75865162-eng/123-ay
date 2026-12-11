import assert from "node:assert/strict";
import test from "node:test";

import {
  AEC_CODE_LABELS, AEC_RULE_VERSION, composeLabel, normalizeDate, validateTagInput,
} from "@/lib/aec/contracts";

test("AEC 标签维度/代码/来源校验：合法输入通过", () => {
  const r = validateTagInput({ dimension: "lifecycle", code: "mature", source: "SYSTEM" });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.value.dimension, "LIFECYCLE");
    assert.equal(r.value.code, "MATURE");
    assert.equal(r.value.source, "SYSTEM");
    assert.equal(r.value.locked, false);
  }
});

test("AEC 标签校验：错误维度拒绝", () => {
  const r = validateTagInput({ dimension: "INVALID", code: "MATURE", source: "SYSTEM" });
  assert.equal(r.ok, false);
});

test("AEC 标签校验：代码与维度不匹配拒绝", () => {
  const r = validateTagInput({ dimension: "LIFECYCLE", code: "CLEARANCE", source: "SYSTEM" });
  assert.equal(r.ok, false); // CLEARANCE 属 STRATEGY 不属 LIFECYCLE
});

test("AEC 标签校验：非法来源拒绝", () => {
  const r = validateTagInput({ dimension: "GOAL", code: "PROFIT_MAX", source: "HACKER" });
  assert.equal(r.ok, false);
});

test("AEC 日期校验：格式与区间", () => {
  assert.equal(normalizeDate("2026-01-01"), "2026-01-01");
  assert.equal(normalizeDate(null), null);
  assert.deepEqual(normalizeDate("2026/01/01"), { error: "有效期日期须为 YYYY-MM-DD。" });
  const bad = validateTagInput({ dimension: "GOAL", code: "PROFIT_MAX", source: "MANUAL", effectiveFrom: "2026-06-01", effectiveTo: "2026-01-01" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /不得晚于/);
});

test("AEC 人工锁定标签保留 locked 标记（service 据此拒系统覆盖）", () => {
  const r = validateTagInput({ dimension: "STRATEGY", code: "CLEARANCE", source: "MANUAL", locked: true });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value.locked, true);
});

test("AEC 综合标签：四维度按序组合成中文标签", () => {
  const label = composeLabel([
    { dimension: "GOAL", code: "PROFIT_MAX" },
    { dimension: "LIFECYCLE", code: "MATURE" },
    { dimension: "STRATEGY", code: "EXPAND" },
    { dimension: "SEASON", code: "PRE_PEAK" },
  ]);
  assert.equal(label, "成熟期 · 积极扩量 · 旺季前准备 · 利润最大化");
});

test("AEC 综合标签：缺维度只显示已有，不造数", () => {
  const label = composeLabel([{ dimension: "LIFECYCLE", code: "NEW" }]);
  assert.equal(label, "新品期");
});

test("AEC 所有标签代码都有中文显示名（前端不出现裸英文）", () => {
  const codes = [
    "NEW", "GROWTH", "MATURE", "DECLINE", "CLEARANCE", "OBSERVE", "EXPAND", "CAP_AD",
    "PROFIT_FIRST", "STOP_REPLENISH", "YEAR_ROUND", "OFF_SEASON", "PEAK_SEASON",
    "PRE_PEAK", "POST_PEAK", "PROFIT_MAX", "SALES_GROWTH", "TURNOVER", "RISK_CONTROL",
  ];
  for (const c of codes) assert.ok(AEC_CODE_LABELS[c], `${c} 缺少中文名`);
});

test("AEC 规则版本常量稳定（决策追溯用）", () => {
  assert.equal(AEC_RULE_VERSION, "aec-rules-v1");
});
