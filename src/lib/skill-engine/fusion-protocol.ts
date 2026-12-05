/**
 * 开品文档融合协议（纯函数，无网络/undici 依赖）。
 *
 * 职责：定义对标多宝鱼的 11 章结构，构造“把 5 步真实报告 JSON 交给 LLM 综合”的
 * prompt，并严格解析/校验 LLM 输出。所有数字只能来自输入报告；缺失必须 NEEDS_DATA。
 * LLM 调用与 HTML 渲染分别在 API 层与 fusion-report 完成，本文件保持可单测。
 */

/** 对标 outputs/arrow-quiver/product-development.html 的 11 章。第 11 章由渲染器自动生成。 */
export const FUSION_CHAPTERS = [
  { n: 1, title: "决策与使用边界", sources: [4, 0] },
  { n: 2, title: "目标用户与产品定义", sources: [0, 1] },
  { n: 3, title: "卖点与证据对应", sources: [1, 2] },
  { n: 4, title: "需求与竞争证据", sources: [0, 1] },
  { n: 5, title: "差评与改良价值", sources: [2] },
  { n: 6, title: "中国至美国到岸成本", sources: [3] },
  { n: 7, title: "单位利润与成本红线", sources: [3, 4] },
  { n: 8, title: "候选方案评分与取舍", sources: [4] },
  { n: 9, title: "打样验收标准", sources: [2, 4] },
  { n: 10, title: "批量下单放行清单", sources: [4, 2] },
] as const;

export type FusionSource = {
  slug: string;
  name: string;
  markdown: string;
  rows: Array<Record<string, string | number | null>>;
};

export type FusionInput = {
  requirement: string;
  marketplace: string;
  primaryAsin: string | null;
  discoveredAsins: string[];
  sources: FusionSource[];
};

export type FusionChapter = {
  n: number;
  title: string;
  markdown: string;
  dataNature: "ai_analysis" | "assumption" | "needs_data";
};

export type FusionDocument = {
  title: string;
  verdict: "GO" | "NO_GO" | "NEEDS_VALIDATION";
  executiveSummary: string;
  chapters: FusionChapter[];
  assumptionSandbox: string[];
};

const SYSTEM_HEAD = `你是电商开品文档主编。把下面分析步骤的真实报告，综合成可直接交给工厂/采购的开品文档。
铁律：
1. 只能使用输入报告里真实出现的数字与事实；任何数字不得推算、四舍五入、补全或编造。输入里没有的写 NEEDS_DATA。
2. 每章必须给出可执行结论，不能只是复述数据；结论要标明依据哪一步（如“据差评分析…”）。
3. 明确区分“原生数据”（工具取回的数字）与“AI 判断”（你的结论）；成本/利润/税率等未核实的假设单列到假设沙盘，不得混入结论当事实。
4. 样本不等于全市场；父体不代表子体；事前估算不等于实收。这些口径该出现时要写明。
5. 只输出下面列出的章节，不要多写也不要少写；缺失数据写 NEEDS_DATA 并说明缺哪一步。
6. 凡是多对象对比（竞品/候选方案/价格带/成本构成/评分/验收项），一律用 Markdown 表格呈现，不要写成罗列句；表格列要含关键数字与来源步骤。
输出严格是单个 JSON 对象，不要 Markdown 代码块，不要附加解释：
{
  "title": string,
  "verdict": "GO"|"NO_GO"|"NEEDS_VALIDATION",
  "executiveSummary": string,
  "chapters": [
    {"n": number, "title": string, "markdown": string, "dataNature": "ai_analysis"|"assumption"|"needs_data"}
  ],
  "assumptionSandbox": string[]
}`;

function short(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + "…[已截断，完整内容见证据附录]" : value;
}

/** 一次融合调用覆盖的章节区间（闭区间）。分批是为控制单次输出体积，避免网关超时。 */
export type FusionBatch = { start: number; end: number };

/** 把 10 章切成若干批，每批最多 maxChapters 章。默认 3 章/批 → 4 批。 */
export function planFusionBatches(maxChapters = 3): FusionBatch[] {
  const batches: FusionBatch[] = [];
  for (let start = 1; start <= FUSION_CHAPTERS.length; start += maxChapters) {
    batches.push({ start, end: Math.min(start + maxChapters - 1, FUSION_CHAPTERS.length) });
  }
  return batches;
}

/**
 * 构造融合任务：把真实报告序列化为 JSON 交给 LLM 综合。
 * 传 batch 时只列出该批章节、只注入这些章节声明依赖的步骤报告（缩小 context 与输出体积）；
 * 不传则覆盖全部 10 章（兼容单批调用）。
 */
export function buildFusionTask(input: FusionInput, batch?: FusionBatch): { system: string; user: string } {
  const chapters = FUSION_CHAPTERS.filter((c) => (!batch || (c.n >= batch.start && c.n <= batch.end)));
  const chapterList = chapters.map((c) => `${c.n}. ${c.title}`).join("\n");
  // 只保留本批章节 sources 声明依赖的步骤，进一步缩小输入。
  // FUSION_CHAPTERS.sources 是 0-based 步骤索引（0..4 对应 5 个步骤）。
  const neededSteps = new Set<number>(chapters.flatMap((c) => [...c.sources]));
  const sourcePayload = input.sources
    .map((s, i) => ({ s, step: i + 1 }))
    .filter(({ step }) => !batch || neededSteps.has(step - 1))
    .map(({ s, step }) => ({
      step,
      slug: s.slug,
      name: s.name,
      markdown: short(s.markdown, 6000),
      rows: s.rows.slice(0, 40),
    }));
  const scopeLine = batch
    ? `=== 本次只输出第 ${batch.start}–${batch.end} 章（标题逐字一致），不要输出其他章节 ===`
    : "=== 必须输出的 10 章（标题逐字一致；第 11 章来源与审计由系统自动生成，不要输出）===";
  const system = batch
    ? `${SYSTEM_HEAD}\n本次只输出 n=${batch.start}..${batch.end} 这 ${chapters.length} 章，标题逐字用给定章节标题。`
    : `${SYSTEM_HEAD}\nchapters 必须恰好包含 n=1..10 这 10 章，标题逐字用给定的章节标题。`;
  const user = [
    `目标市场：${input.marketplace}`,
    `需求方向：${input.requirement}`,
    `主竞品 ASIN：${input.primaryAsin ?? "NEEDS_DATA（上游未发现唯一 ASIN）"}`,
    `发现的竞品 ASIN：${input.discoveredAsins.join("、") || "NEEDS_DATA"}`,
    "",
    `=== ${sourcePayload.length} 步真实报告（JSON，数字来自工具取回）===`,
    JSON.stringify(sourcePayload, null, 2),
    "",
    scopeLine,
    chapterList,
    "",
    "请输出融合 JSON。",
  ].join("\n");
  return { system, user };
}

/** 严格解析 LLM 输出：章节数/标题/枚举不合规即抛错，不降级为伪造文档。batch 模式下校验该批章节区间。 */
export function parseFusionDocument(text: string, batch?: FusionBatch): FusionDocument {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("FUSION_JSON_MISSING");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("FUSION_JSON_INVALID");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("FUSION_JSON_INVALID");
  const value = parsed as Record<string, unknown>;
  const verdict = value.verdict;
  if (verdict !== "GO" && verdict !== "NO_GO" && verdict !== "NEEDS_VALIDATION") {
    throw new Error("FUSION_VERDICT_INVALID");
  }
  if (!Array.isArray(value.chapters)) throw new Error("FUSION_CHAPTERS_INVALID");
  const expected = FUSION_CHAPTERS.filter((c) => !batch || (c.n >= batch.start && c.n <= batch.end));
  const allowed = new Map<string, number>(expected.map((c) => [c.title, c.n]));
  const chapters: FusionChapter[] = [];
  const seen = new Set<number>();
  for (const raw of value.chapters) {
    if (!raw || typeof raw !== "object") throw new Error("FUSION_CHAPTER_INVALID");
    const c = raw as Record<string, unknown>;
    const n = Number(c.n);
    const title = String(c.title ?? "").trim();
    if (!Number.isInteger(n) || !allowed.has(title) || allowed.get(title) !== n || seen.has(n)) {
      throw new Error("FUSION_CHAPTER_INVALID");
    }
    const nature = c.dataNature;
    if (nature !== "ai_analysis" && nature !== "assumption" && nature !== "needs_data") {
      throw new Error("FUSION_NATURE_INVALID");
    }
    seen.add(n);
    chapters.push({ n, title, markdown: String(c.markdown ?? "NEEDS_DATA"), dataNature: nature });
  }
  // 每批必须恰好覆盖它声明的章节集合，缺章即失败（不伪造）。
  if (chapters.length !== expected.length || expected.some((c) => !seen.has(c.n))) {
    throw new Error("FUSION_CHAPTERS_INCOMPLETE");
  }
  chapters.sort((a, b) => a.n - b.n);
  const assumptionSandbox = Array.isArray(value.assumptionSandbox)
    ? value.assumptionSandbox.filter((x): x is string => typeof x === "string").slice(0, 30)
    : [];
  return {
    title: String(value.title ?? "开品文档").slice(0, 200),
    verdict,
    executiveSummary: String(value.executiveSummary ?? "").slice(0, 4000),
    chapters,
    assumptionSandbox,
  };
}

/**
 * 合并分批解析结果成完整 FusionDocument。
 * 元信息（title/verdict/executiveSummary/assumptionSandbox）取第一批；章节必须覆盖 n=1..10。
 */
export function mergeFusionBatches(parts: FusionDocument[]): FusionDocument {
  if (!parts.length) throw new Error("FUSION_BATCHES_EMPTY");
  const byN = new Map<number, FusionChapter>();
  for (const part of parts) {
    for (const c of part.chapters) {
      if (byN.has(c.n)) throw new Error("FUSION_CHAPTER_DUPLICATE");
      byN.set(c.n, c);
    }
  }
  const required = FUSION_CHAPTERS.map((c) => c.n);
  if (required.some((n) => !byN.has(n))) throw new Error("FUSION_CHAPTERS_INCOMPLETE");
  const chapters = required.map((n) => byN.get(n)!);
  const assumptionSandbox = parts.flatMap((p) => p.assumptionSandbox).slice(0, 30);
  return {
    title: parts[0].title,
    verdict: parts[0].verdict,
    executiveSummary: parts[0].executiveSummary,
    chapters,
    assumptionSandbox,
  };
}
