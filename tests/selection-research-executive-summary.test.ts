import { test } from "node:test";
import assert from "node:assert/strict";
import { executiveSummaryBlock } from "@/lib/selection-research/report";
import type { Run, StageResult } from "@/lib/selection-research/types";

const labels = ["细分市场", "深度市场研究", "评论与改良机会", "关税与到岸成本", "决策与风险"];

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    version: 1, id: "r", revision: 0, mode: "live",
    scope: { organizationId: "o", workspaceId: "w", ownerId: "u" },
    requirement: "测试", marketplace: "US", createdAt: "", updatedAt: "", status: "COMPLETED", stage: 5,
    skills: [], registry: [], policies: {}, limits: {}, calls: [], decisions: [], actions: [],
    ...overrides,
  } as Run;
}
const result = (o: Partial<StageResult>): StageResult => ({ summary: "", claims: [], ...o });

test("结论速览提取每阶段 summary 首句判断，按阶段排序", () => {
  const run = makeRun({ results: [
    result({ summary: "优先验证50ft规格，不宜直接立项；样本显示需求强劲。" }),
    result({ summary: "价格带能覆盖差异化空间，但评论存量构成门槛。" }),
    result({ summary: "待验证。" }),
    result({ summary: "税率待确认。" }),
    result({ summary: "NEEDS_VALIDATION：先补齐关税与评论原文。" }),
  ] });
  const html = executiveSummaryBlock(run, labels);
  assert.match(html, /五阶段判断链/);
  assert.ok(html.indexOf("优先验证50ft规格") < html.indexOf("价格带能覆盖差异化空间"));
  assert.match(html, /1\. 细分市场/);
  assert.match(html, /5\. 决策与风险/);
});

test("候选方向清单渲染阶段1的 candidates（名称与id）", () => {
  const run = makeRun({ results: [
    result({ summary: "判断。", candidates: [{ id: "50ft", name: "可伸缩50ft套装" }, { id: "75ft", name: "75ft加长款" }] }),
    result({ summary: "" }), result({ summary: "" }), result({ summary: "" }), result({ summary: "" }),
  ] });
  const html = executiveSummaryBlock(run, labels);
  assert.match(html, /研究方向/);
  assert.match(html, /可伸缩50ft套装/);
  assert.match(html, /75ft加长款/);
  assert.match(html, /50ft/);
});

test("决策与停止点从 verdict 与含判断关键词的 claim 提炼", () => {
  const run = makeRun({ results: [
    result({ summary: "", claims: [{ text: "当前样本不构成进入门槛结论", kind: "observed", evidenceIds: [] }] }),
    result({ summary: "", claims: [] }), result({ summary: "", claims: [] }), result({ summary: "", claims: [] }),
    result({ summary: "", verdict: "NEEDS_VALIDATION", claims: [
      { text: "优先验证50ft，利润不成立则停止进入", kind: "assumption", evidenceIds: [] },
      { text: "价格带$37.59–$99.59", kind: "observed", evidenceIds: ["c1"] },
    ] }),
  ] });
  const html = executiveSummaryBlock(run, labels);
  assert.match(html, /最终决策/);
  assert.match(html, /NEEDS_VALIDATION/);
  assert.match(html, /决策与停止点/);
  assert.match(html, /利润不成立则停止进入/);
});

test("数字结论表仅纳入 observed/calculated 含数字 claim，附证据锚点", () => {
  const run = makeRun({ results: [
    result({ summary: "", claims: [
      { text: "周搜索量4,611、CPC $4.29", kind: "observed", evidenceIds: ["c1"] },
      { text: "假设月销5000", kind: "assumption", evidenceIds: [] },
      { text: "中位价$57.06", kind: "calculated", evidenceIds: ["c2"] },
    ] }),
    result({ summary: "" }), result({ summary: "" }), result({ summary: "" }), result({ summary: "" }),
  ] });
  const html = executiveSummaryBlock(run, labels);
  assert.match(html, /周搜索量4,611/);
  assert.match(html, /中位价\$57\.06/);
  assert.ok(!html.includes("假设月销5000"), "assumption 不应进数字结论表");
  assert.match(html, /href="#e-c1"/);
});

test("空结论时给出降级提示，不输出空表", () => {
  const run = makeRun({ results: [result({ summary: "" }), result({ summary: "" }), result({ summary: "" }), result({ summary: "" }), result({ summary: "" })] });
  const html = executiveSummaryBlock(run, labels);
  assert.match(html, /未产出含具体数字的结论|暂无/);
});

test("所有 AI 文本经过 HTML 转义", () => {
  const run = makeRun({ results: [
    result({ summary: "<script>alert(1)</script>", claims: [{ text: "<b>x</b> & y 数字100", kind: "observed", evidenceIds: ["c&1"] }] }),
    result({ summary: "" }), result({ summary: "" }), result({ summary: "" }), result({ summary: "" }),
  ] });
  const html = executiveSummaryBlock(run, labels);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<b>x</b>"));
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});
