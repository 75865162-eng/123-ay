import test from "node:test";
import assert from "node:assert/strict";
import { buildFusionTask, buildFactSheet, parseFusionDocument, planFusionBatches, mergeFusionBatches, FUSION_CHAPTERS, type FusionInput } from "@/lib/skill-engine/fusion-protocol";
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
  assert.match(system, /真实数据必须全部用上/);
  assert.match(system, /能推演就给数字/);
  assert.match(system, /空壳字段直接删/);
  assert.match(user, /真实数据核对清单/);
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

test("章节缺章/非法n/枚举非法时抛错；LLM改写标题被规范化为系统标题", () => {
  const bad = validDoc();
  bad.chapters = bad.chapters.slice(0, 9);
  assert.throws(() => parseFusionDocument(JSON.stringify(bad)), /FUSION_CHAPTERS_INCOMPLETE/);

  const bad2 = validDoc();
  (bad2.chapters[0] as { n: number }).n = 99;
  assert.throws(() => parseFusionDocument(JSON.stringify(bad2)), /FUSION_CHAPTER_INVALID/);

  // 标题是系统定义的固定章节名，LLM 改写措辞不应导致整份报告失败，按 n 规范化覆盖。
  const rewritten = validDoc();
  (rewritten.chapters[0] as { title: string }).title = "随便编的章";
  const normalized = parseFusionDocument(JSON.stringify(rewritten));
  assert.equal(normalized.chapters[0].title, FUSION_CHAPTERS[0].title);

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

test("planFusionBatches 把10章切成连续不重叠的批次且完整覆盖", () => {
  for (const max of [2, 3, 4]) {
    const batches = planFusionBatches(max);
    assert.equal(batches[0].start, 1);
    assert.equal(batches[batches.length - 1].end, 10);
    const seen = new Set<number>();
    for (const b of batches) {
      assert.ok(b.end >= b.start && b.end - b.start + 1 <= max);
      for (let n = b.start; n <= b.end; n++) { assert.ok(!seen.has(n)); seen.add(n); }
    }
    assert.equal(seen.size, 10);
  }
});

test("buildFusionTask 分批只列本批章节并只注入相关步骤报告", () => {
  const batch = { start: 6, end: 8 }; // 成本/利润/评分 → 依赖步骤3(tariff)与4(selection)
  const { system, user } = buildFusionTask(input, batch);
  // batch 模式 system 极简（避免长 system 触发网关 524），章节范围与质量铁律都在 user 里。
  assert.ok(system.length < 120, "batch system 必须极简");
  assert.match(user, /第 6–8 章/);
  assert.match(user, /核对清单里的真实数字逐项原样引用/);
  assert.match(user, /6\. 中国至美国到岸成本/);
  assert.match(user, /8\. 候选方案评分与取舍/);
  assert.ok(!/1\. 决策与使用边界/.test(user), "不应列其他批章节");
  assert.match(user, /tariff-calculator-amazon/);
  assert.match(user, /amazon-product-selection/);
  assert.ok(!/amazon-niche-finder/.test(user), "不相关步骤不应注入");
});

test("真实数据核对清单从 rows + markdown 提取数字与ASIN，禁止空字段占位", () => {
  const rich: FusionInput = {
    ...input,
    sources: [
      { slug: "s0", name: "市场", markdown: "hip quiver 搜索量2235，平均评分4.5；archery quiver 搜索量3955。", rows: [] },
      { slug: "s1", name: "竞品", markdown: "已获取多个ASIN详情。", rows: [
        { asin: "B09CQ7DGD8", price: 22.99, rating: 4.7, reviews: 392 },
        { asin: "B0CWV1DSWM", price: "24.99 USD", rating: 4.9, monthly_sales: 259 },
      ] },
      ...input.sources.slice(2),
    ],
  };
  const sheet = buildFactSheet(rich.sources);
  assert.match(sheet, /搜索量2235/);
  assert.match(sheet, /搜索量3955/);
  assert.match(sheet, /asin=B09CQ7DGD8/);
  assert.match(sheet, /price=22\.99/);
  assert.match(sheet, /rating=4\.7/);
  assert.match(sheet, /reviews=392/);
  assert.match(sheet, /monthly_sales=259/);
  // 只注入指定步骤时，其他步骤的事实不出现
  const only = buildFactSheet(rich.sources, new Set([1]));
  assert.match(only, /asin=B09CQ7DGD8/);
  assert.ok(!/搜索量2235/.test(only));
});

test("分批解析校验本批章节，合并后覆盖1..10且元信息取首批", () => {
  const batches = planFusionBatches(3);
  const base = validDoc();
  const parts = batches.map((b) => {
    const part = { ...base, chapters: base.chapters.filter((c) => c.n >= b.start && c.n <= b.end) };
    return parseFusionDocument(JSON.stringify(part), b);
  });
  assert.deepEqual(parts.map((p) => p.chapters.length), batches.map((b) => b.end - b.start + 1));
  const merged = mergeFusionBatches(parts);
  assert.equal(merged.chapters.length, 10);
  assert.deepEqual(merged.chapters.map((c) => c.n), Array.from({ length: 10 }, (_, i) => i + 1));
  assert.equal(merged.title, base.title);
  assert.equal(merged.verdict, base.verdict);

  // 某批缺章 → 解析失败；合并缺批 → 合并失败
  const badPart = { ...base, chapters: base.chapters.filter((c) => c.n >= 1 && c.n <= 2) };
  assert.throws(() => parseFusionDocument(JSON.stringify(badPart), { start: 1, end: 3 }), /FUSION_CHAPTERS_INCOMPLETE/);
  assert.throws(() => mergeFusionBatches(parts.slice(0, -1)), /FUSION_CHAPTERS_INCOMPLETE/);
});
