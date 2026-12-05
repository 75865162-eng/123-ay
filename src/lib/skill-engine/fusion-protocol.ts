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

const SYSTEM = `你是电商开品文档主编。把下面 5 个分析步骤的真实报告，综合成一份可直接交给工厂/采购的开品文档。
铁律：
1. 只能使用输入报告里真实出现的数字与事实；任何数字不得推算、四舍五入、补全或编造。输入里没有的写 NEEDS_DATA。
2. 每章必须给出可执行结论，不能只是复述数据；结论要标明依据哪一步（如“据差评分析…”）。
3. 明确区分“原生数据”（工具取回的数字）与“AI 判断”（你的结论）；成本/利润/税率等未核实的假设单列到假设沙盘，不得混入结论当事实。
4. 样本不等于全市场；父体不代表子体；事前估算不等于实收。这些口径该出现时要写明。
5. 不足 10 章时不要删章，缺失章节写 NEEDS_DATA 并说明缺哪一步的数据。
6. 凡是多对象对比（竞品/候选方案/价格带/成本构成/评分/验收项），一律用 Markdown 表格呈现，不要写成罗列句；表格列要含关键数字与来源步骤。尽量让第3、4、6、7、8、9章各含至少一张表。
输出严格是单个 JSON 对象，不要 Markdown 代码块，不要附加解释：
{
  "title": string,
  "verdict": "GO"|"NO_GO"|"NEEDS_VALIDATION",
  "executiveSummary": string,
  "chapters": [
    {"n": number, "title": string, "markdown": string, "dataNature": "ai_analysis"|"assumption"|"needs_data"}
  ],
  "assumptionSandbox": string[]
}
chapters 必须恰好包含 n=1..10 这 10 章，标题逐字用给定的章节标题。`;

function short(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + "…[已截断，完整内容见证据附录]" : value;
}

/** 构造融合任务：把 5 步真实报告序列化为 JSON 交给 LLM 综合，并给出章节清单。 */
export function buildFusionTask(input: FusionInput): { system: string; user: string } {
  const chapterList = FUSION_CHAPTERS.map((c) => `${c.n}. ${c.title}`).join("\n");
  const sourcePayload = input.sources.map((s, i) => ({
    step: i + 1,
    slug: s.slug,
    name: s.name,
    markdown: short(s.markdown, 6000),
    rows: s.rows.slice(0, 40),
  }));
  const user = [
    `目标市场：${input.marketplace}`,
    `需求方向：${input.requirement}`,
    `主竞品 ASIN：${input.primaryAsin ?? "NEEDS_DATA（上游未发现唯一 ASIN）"}`,
    `发现的竞品 ASIN：${input.discoveredAsins.join("、") || "NEEDS_DATA"}`,
    "",
    "=== 5 步真实报告（JSON，数字来自工具取回）===",
    JSON.stringify(sourcePayload, null, 2),
    "",
    "=== 必须输出的 10 章（标题逐字一致；第 11 章来源与审计由系统自动生成，不要输出）===",
    chapterList,
    "",
    "请输出融合 JSON。",
  ].join("\n");
  return { system: SYSTEM, user };
}

/** 严格解析 LLM 输出：章节数/标题/枚举不合规即抛错，不降级为伪造文档。 */
export function parseFusionDocument(text: string): FusionDocument {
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
  const allowed = new Set<string>(FUSION_CHAPTERS.map((c) => c.title));
  const chapters: FusionChapter[] = [];
  const seen = new Set<number>();
  for (const raw of value.chapters) {
    if (!raw || typeof raw !== "object") throw new Error("FUSION_CHAPTER_INVALID");
    const c = raw as Record<string, unknown>;
    const n = Number(c.n);
    const title = String(c.title ?? "").trim();
    if (!Number.isInteger(n) || n < 1 || n > 10 || seen.has(n) || !allowed.has(title)) {
      throw new Error("FUSION_CHAPTER_INVALID");
    }
    const nature = c.dataNature;
    if (nature !== "ai_analysis" && nature !== "assumption" && nature !== "needs_data") {
      throw new Error("FUSION_NATURE_INVALID");
    }
    seen.add(n);
    chapters.push({ n, title, markdown: String(c.markdown ?? "NEEDS_DATA"), dataNature: nature });
  }
  if (chapters.length !== 10) throw new Error("FUSION_CHAPTERS_INCOMPLETE");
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
