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
输入里有两类信息：【真实数据】=工具取回、已在“真实数据核对清单”和各步报告 rows/markdown 里出现的数字与事实；【缺失项】=输入确实完全没有的信息。

铁律（按优先级从高到低）：
1. 【真实数据必须全部用上】核对清单与各步报告里出现的每一个数字与事实（ASIN、价格、评分、评论量、销量、搜索量、关键词、日期、尺寸、份额等），都要在相关章节原样引用。对这些数据写 NEEDS_DATA 是严重错误，等于把已取回的证据丢掉。
2. 【能推演就给数字，不许空表刷屏】成本、利润、到岸价、规格阈值这类输入没有精确值、但可由行业经验合理情景推演的项目，必须给出带明确数字的情景推演表：逐项给具体数字并标注“假设推演”（如采购价、头程、关税、平台佣金、FBA配送、广告、退货损耗、目标利润率），据此算出到岸成本、成本红线与盈亏平衡。禁止整张表只写 NEEDS_DATA。假设数字同时汇总进 assumptionSandbox，并明确标注“假设推演，非工具取回事实、非工厂报价”。
3. 【空壳字段直接删】纯行政性、对开品无决策价值的字段（付费调用次数/费用、店铺归属NS/TK、确切起止日期与时区等）若输入没有，直接删掉该字段或整行，不要写 NEEDS_DATA 占位、不要为它单独建表。
4. 【不冒充事实】假设推演必须醒目标注，不得写成工具取回的真实数据；真实样本不等于全市场，父体不代表子体，事前估算不等于实收，页面宣称不等于实测容量。这些口径该出现时要写明。
5. 【可执行结论】每章必须给出可执行结论，标明依据哪一步（如“据差评分析…”），不能只是复述数据。多对象对比（竞品/候选方案/价格带/成本构成/评分/验收项）一律用 Markdown 表格呈现，列要含关键数字与来源步骤。
6. 【章节范围】只输出本次要求输出的章节，标题逐字一致。只有确实无任何可写内容、也不适合推演的极少数章节，才用一句 NEEDS_DATA 说明缺哪一步；不要用它填满表格。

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

/**
 * 分批融合的 system 必须极简：实测 gpt-6-astra 在 system 里放长铁律会触发超长思考链，
 * 稳定超 Cloudflare 100s 网关窗口（524）；同样的质量指令放到 user 末尾则 60-70s 完成且保质量。
 * 故 batch 模式用极简 system + QUALITY_TAIL 放 user 末尾。单批（兼容路径）仍用完整 SYSTEM_HEAD。
 */
const BATCH_SYSTEM_MIN = `你是电商开品文档主编。综合真实报告输出严格JSON。输出json。`;
const QUALITY_TAIL = [
  "要求：",
  "1. 核对清单里的真实数字逐项原样引用，禁止对它们写 NEEDS_DATA。",
  "2. 成本/利润/到岸价/规格阈值类用带明确数字的情景推演表（标注“假设推演，非工具取回事实、非工厂报价”），并汇入 assumptionSandbox；禁止整表只写 NEEDS_DATA。",
  "3. 竞品/价格带/评分/成本构成等多对象对比用 Markdown 表格，列含关键数字与来源步骤。",
  "4. 纯行政性空壳字段（付费调用次数/店铺归属/确切日期时区等）直接删，不要写 NEEDS_DATA 占位。",
  "5. 每章给可执行结论，标明依据哪一步；假设不得冒充事实。",
  "6. 只输出本次要求的章节，标题逐字一致。",
  "7. 输出严格单个 JSON 对象（不要代码块/解释），结构：",
  '{"title":字符串,"verdict":"GO"|"NO_GO"|"NEEDS_VALIDATION"(三选一,必须严格用此英文枚举值),"executiveSummary":字符串,"chapters":[{"n":数字,"title":字符串,"markdown":字符串,"dataNature":"ai_analysis"|"assumption"|"needs_data"}],"assumptionSandbox":[字符串]}',
  "verdict 字段必须且只能是 GO / NO_GO / NEEDS_VALIDATION 三者之一，不要输出中文或别的值。",
].join("\n");

function short(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + "…[已截断，完整内容见证据附录]" : value;
}

/**
 * 真实数据核对清单：从各步报告的结构化 rows + markdown 里抽出真实出现的数字/字段，
 * 直接摆到 LLM 面前，避免它“看不见就用 NEEDS_DATA 占位”。
 *
 * 只做提取、不推算、不补全：值是报告里真实出现的字符串/数字，原样带来源步骤输出。
 * rows 优先（结构化最可靠），markdown 只补 rows 没覆盖到的含数字句子（去重）。
 */
export function buildFactSheet(sources: FusionSource[], onlySteps?: Set<number>): string {
  const blocks: string[] = [];
  sources.forEach((source, idx) => {
    const step = idx; // 0-based，与 FUSION_CHAPTERS.sources 一致
    if (onlySteps && !onlySteps.has(step)) return;
    const items: string[] = [];
    const seen = new Set<string>();
    // 1) 结构化 rows：只取对开品有决策价值的关键字段（价/评分/评论/销量/搜索量/BSR/份额等），
    //    不做全字段倾倒——低价值字段会放大 prompt、拖慢生成、诱发网关超时。
    const KEY_FIELD = /(asin|price|rating|review|sales|search|volume|keyword|bsr|rank|share|score|price|价|评分|评论|销量|搜索|月销|份额|排名)/i;
    for (const row of source.rows) {
      for (const [key, value] of Object.entries(row)) {
        if (value == null || value === "" || !KEY_FIELD.test(key)) continue;
        const str = String(value);
        if (!/\d/.test(str)) continue;
        const line = `${key}=${str}`;
        if (!seen.has(line)) { seen.add(line); items.push(line); }
      }
    }
    // 2) markdown：补 rows 未覆盖的、含数字的关键句（价格/评分/评论/销量/搜索量/月份/ASIN）。
    for (const sentence of source.markdown.split(/[\n。；;]/)) {
      const s = sentence.trim();
      if (s.length < 6 || s.length > 160 || !/\d/.test(s)) continue;
      if (!/(ASIN|价格|价|评分|评论|销量|搜索量|购买量|供需比| \%|USD|\$|英寸|支|月份|B0[A-Z0-9])/i.test(s)) continue;
      const key = s.slice(0, 80);
      if (!seen.has(key)) { seen.add(key); items.push(s); }
    }
    if (items.length) {
      // 每步最多 12 条：摆出关键真实数据即可，控制 prompt 体积给网关 100s 窗口留余量。
      blocks.push(`[步骤${step + 1} ${source.name}] ${items.slice(0, 12).join("；")}`);
    }
  });
  return blocks.join("\n");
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
  // batch 模式：system 极简（避免长 system 触发超长思考链导致网关 524），
  // 完整质量铁律改放 user 末尾（实测同等指令放 user 时 60-70s 完成且保留表格/数据质量）。
  const system = batch
    ? BATCH_SYSTEM_MIN
    : `${SYSTEM_HEAD}\nchapters 必须恰好包含 n=1..10 这 10 章，标题逐字用给定的章节标题。`;
  // 真实数据核对清单：把工具取回的数字直接摆到 LLM 面前，切断“看不见→NEEDS_DATA”的惯性。
  // 关键：ASIN 清单即使编排器漏传（history bug），也从各步 rows 里补齐，确保正文/头部有真实 ASIN。
  const factSheet = buildFactSheet(input.sources, batch ? neededSteps : undefined);
  const asinsFromRows = Array.from(new Set(input.sources.flatMap((s) =>
    s.rows.flatMap((row) => Object.values(row).map((v) => (v == null ? "" : String(v)))).flatMap((v) => v.match(/B0[A-Z0-9]{8}/g) ?? []),
  )));
  const user = [
    `目标市场：${input.marketplace}`,
    `需求方向：${input.requirement}`,
    `主竞品 ASIN：${input.primaryAsin ?? (asinsFromRows[0] ?? "NEEDS_DATA（上游未发现唯一 ASIN）")}`,
    `发现的竞品 ASIN：${(input.discoveredAsins.length ? input.discoveredAsins : asinsFromRows).join("、") || "NEEDS_DATA"}`,
    "",
    "=== 真实数据核对清单（工具取回的事实，必须原样引用，禁止对这些数据写 NEEDS_DATA）===",
    factSheet || "（本批依赖步骤未提供结构化数字，以报告原文为准）",
    "",
    `=== ${sourcePayload.length} 步真实报告（JSON，数字来自工具取回）===`,
    JSON.stringify(sourcePayload, null, 2),
    "",
    scopeLine,
    chapterList,
    "",
    ...(batch ? [QUALITY_TAIL, ""] : []),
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
  const chapters: FusionChapter[] = [];
  const seen = new Set<number>();
  for (const raw of value.chapters) {
    if (!raw || typeof raw !== "object") throw new Error("FUSION_CHAPTER_INVALID");
    const c = raw as Record<string, unknown>;
    const n = Number(c.n);
    // 只按 n 匹配章节；title 是系统定义的固定章节名，用 FUSION_CHAPTERS 的值覆盖，
    // 不逐字校验 LLM 回显的 title（极简 system 下 LLM 常改写标题措辞，逐字校验过脆且无质量收益）。
    if (!Number.isInteger(n) || !expected.some((e) => e.n === n) || seen.has(n)) {
      throw new Error("FUSION_CHAPTER_INVALID");
    }
    const nature = c.dataNature;
    if (nature !== "ai_analysis" && nature !== "assumption" && nature !== "needs_data") {
      throw new Error("FUSION_NATURE_INVALID");
    }
    seen.add(n);
    const canonicalTitle = expected.find((e) => e.n === n)!.title;
    chapters.push({ n, title: canonicalTitle, markdown: String(c.markdown ?? "NEEDS_DATA"), dataNature: nature });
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
