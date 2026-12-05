import test from "node:test";
import assert from "node:assert/strict";
import { buildFusionTask, parseFusionDocument, FUSION_CHAPTERS, type FusionInput } from "@/lib/skill-engine/fusion-protocol";
import { renderFusionReport } from "@/lib/skill-engine/fusion-report";

const input: FusionInput = {
  requirement: "三管腰挂箭袋",
  marketplace: "US",
  primaryAsin: "B00IEPFDLO",
  discoveredAsins: ["B00IEPFDLO", "B08HN3XQQP"],
  sources: [
    { slug: "amazon-niche-finder", name: "细分市场发现", markdown: "Easton B00IEPFDLO $24.72 月销196", rows: [] },
    { slug: "amazon-product-research", name: "产品深度研究", markdown: "价格带 $22.99–$45.50", rows: [] },
    { slug: "amazon-review-analyzer", name: "差评痛点分析", markdown: "差评：左右手冲突，Robert Fox 3星", rows: [] },
    { slug: "tariff-calculator-amazon", name: "关税与到岸成本", markdown: "到岸成本 NEEDS_DATA", rows: [] },
    { slug: "amazon-product-selection", name: "候选评分与利润", markdown: "结论 NEEDS_VALIDATION", rows: [] },
  ],
};

function validDoc() {
  return {
    title: "三管腰挂箭袋开品文档",
    verdict: "NEEDS_VALIDATION" as const,
    executiveSummary: "结论：**先打样验证左右手适配**，样本价格带 $22.99–$45.50。",
    chapters: FUSION_CHAPTERS.map((c) => ({ n: c.n, title: c.title, markdown: `据步骤数据，${c.title}：NEEDS_DATA。`, dataNature: "needs_data" as const })),
    assumptionSandbox: ["头程运费按 $3/kg 假设，未核实。"],
  };
}

test("融合任务把 5 步真实报告 JSON 交给 LLM 并给章节清单", () => {
  const { system, user } = buildFusionTask(input);
  assert.match(system, /NEEDS_DATA/);
  assert.match(system, /不得推算/);
  assert.match(user, /B00IEPFDLO/);
  assert.match(user, /三管腰挂箭袋/);
  assert.match(user, /Easton B00IEPFDLO \$24\.72/);
  assert.match(user, /10\. 批量下单放行清单/);
  assert.match(system, /chapters 必须恰好包含 n=1\.\.10/);
});

test("校验通过的融合文档被正确解析与排序", () => {
  const raw = "```json\n" + JSON.stringify(validDoc()) + "\n```";
  const doc = parseFusionDocument(raw);
  assert.equal(doc.chapters.length, 10);
  assert.equal(doc.chapters[0].n, 1);
  assert.equal(doc.chapters[9].n, 10);
  assert.equal(doc.verdict, "NEEDS_VALIDATION");
  assert.equal(doc.assumptionSandbox.length, 1);
});

test("章节缺章/标题错/枚举非法时抛错，不伪造", () => {
  const bad = validDoc();
  bad.chapters = bad.chapters.slice(0, 9);
  assert.throws(() => parseFusionDocument(JSON.stringify(bad)), /FUSION_CHAPTERS_INCOMPLETE/);

  const bad2 = validDoc();
  (bad2.chapters[0] as { title: string }).title = "随便编的章";
  assert.throws(() => parseFusionDocument(JSON.stringify(bad2)), /FUSION_CHAPTER_INVALID/);

  const bad3 = validDoc();
  (bad3.chapters[0] as { dataNature: string }).dataNature = "fabricated";
  assert.throws(() => parseFusionDocument(JSON.stringify(bad3)), /FUSION_NATURE_INVALID/);
});

test("渲染的 HTML 分层标注 AI 结论与来源，并自动生成第11章与原生附录", () => {
  const doc = parseFusionDocument(JSON.stringify(validDoc()));
  const html = renderFusionReport(doc, {
    requirement: input.requirement,
    marketplace: input.marketplace,
    primaryAsin: input.primaryAsin,
    discoveredAsins: input.discoveredAsins,
    sources: input.sources,
    historyIds: input.sources.map((s, i) => ({ name: s.name, id: `hist-${i}` })),
    model: "gpt-6-astra",
    generatedAt: "2026-12-05T12:00:00Z",
    workflowErrors: [],
  });
  assert.match(html, /01 · 决策与使用边界/);
  assert.match(html, /11 · 来源与审计/);
  assert.match(html, /假设沙盘/);
  assert.match(html, /证据附录 · 原生数据（未经 AI 转述）/);
  assert.match(html, /AI 分析结论|数据缺失/);
  assert.match(html, /hist-0/);
  assert.match(html, /gpt-6-astra/);
  assert.match(html, /default-src 'none'/);
  assert.ok(!html.includes("<script"), "不应含脚本");
});
