import type { AiModelSettings } from "@/lib/ai-settings";
import { fetchAiApi } from "@/lib/server/ai-fetch";
import { buildAiRequestHeaders, buildAiTextEndpoint, buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import { canonicalResearchTool } from "./engine";
import { researchValidationMessages } from "./validation-feedback";
import type { Action, Agent } from "./types";
import { parseAction } from "./fixture";
import { extractSkillExecutionSections } from "@/lib/skill-body-digest";

const PROMPT_CONTEXT_LIMIT = 180_000;
const TOOL_CATALOG_LIMIT = 10_000;
const TOOL_PARAM_LIMIT = 5;
const SKILL_MARKDOWN_LIMIT = 16_000;
// Each live MCP tool call can return 100KB-560KB (competitor lists, keyword reports). The old
// head-only 8KB slice dropped every price/sales/rating field (they appear after the first 8KB),
// so the model only saw metadata and emitted NEEDS_DATA reports. Keep a structured, high-density
// digest instead: real data fields (asin/price/rating/sales/keyword...) fit in 12KB, and 12 calls
// stay under PROMPT_CONTEXT_LIMIT (12KB*12=144KB + catalog/skill ~26KB < 180KB).
const RAW_RESPONSE_LIMIT = 12_000;
const DIGEST_MAX_ROWS = 50;
/** Fields worth feeding to the analysis model. Everything else (traffic/trends/images) is dropped. */
const DIGEST_DATA_FIELDS = new Set([
  "asin", "primaryAsin", "sku", "brand", "title", "name", "keyword", "categoryId", "nodePath",
  "categoryName", "productCount", "price", "priceDistribution", "rating", "stars", "ratings",
  "reviewCount", "reviews", "fba", "amzSales", "sales", "salesRevenue", "units", "bsr", "bsrId",
  "sellers", "fulfillmentType", "streetDate", "month", "resultStatus", "value", "min", "max",
  "total", "status", "cost_credits", "chargedUnits", "remainingUnits", "dataMonth", "dataMode",
  // Keyword / ABA metrics (xiyou get_keyword_info, sellersprite keyword reports).
  "searchTerm", "searchTermZh", "weeklySearchVolume", "searchFrequencyRank", "costPerClick",
  "maxSuggestedBid", "minSuggestedBid", "clickConversionRate", "organicRotation",
  "organicRotationTier", "competitiveDifficulty", "competitiveDifficultyTier", "abaReport",
  "reportFromDate", "reportToDate", "clickShare", "conversionShare", "grain", "fields",
  "freshness", "lastSyncAt", "warnings", "missingTools", "evidence", "skill", "readiness",
]);

/**
 * Build the duobaoyu.ai-style compact tool catalog: the model sees tool NAMES (plus the canonical
 * skill name and a few parameter names) and picks a few per step. Live MCP registries expose 100+
 * tools whose full inputSchema can reach >120KB for a single tool; embedding them verbatim pushed
 * the prompt past 180KB and failed every live research run with RESEARCH_CONTEXT_TOO_LARGE_REQUIRES_REVIEW.
 *
 * Two representations are returned:
 *  - `tools`: minimal objects (name + empty inputSchema) so the model knows callable names and the
 *    host still re-validates arguments against the live registry schema at dispatch time (engine.ts).
 *  - `catalogText`: a <10KB plain-text table of `runtimeName => canonical | params` lines. This is the
 *    skill-field -> datasource-field map: Skills declare canonical tools (market_find_products etc.),
 *    the registry exposes runtime names (sellersprite__asin.list etc.), and canonicalResearchTool maps
 *    between them. Keeping both lets the model answer a Skill's canonical field with the real tool name.
 *    Each parameter is annotated with a compact type code and a `!` when required, so the model builds
 *    correctly-typed arguments on the first call (e.g. integer pages, non-empty string ids).
 */
const PARAM_TYPE_CODES: Record<string, string> = { string: "s", integer: "i", number: "n", boolean: "b", array: "a", object: "o" };

/**
 * Short Use-when hints distilled from the LIVE MCP tool schemas (verified via tools/list).
 * The previous catalog kept only names + param names + type codes, dropping the schema's own
 * "Use when / Avoid when" semantics and enums. That made the model send a long natural-language
 * product description where a category name / title / ASIN was required, yielding total=0 in
 * xiyou and broad Patio/Lawn&Garden hits in SellerSprite. Only research-critical tools carry a
 * hint so the catalog stays under TOOL_CATALOG_LIMIT; the host still re-validates every argument
 * against the real schema at dispatch time (engine.ts).
 */
const TOOL_HINTS: Record<string, string> = {
  market_find_node: "类目发现:keyword=类目名(非长产品词),取categoryId完整路径",
  market_find_products: "商品检索:keyword=标题词,matchType=PHRASE/FUZZY/EXACT,searchType=TITLE/ASIN/BRAND,可传categoryId/dataMonth",
  market_scan_node: "类目热销榜:dimension=product/brand/seller(必填,别用sales),categoryId=完整路径,topN≤100",
  market_research_keyword: "关键词当前指标:keywords=≤20词查搜索量/购买率;month空=当前月",
  market_mine_keywords: "词找词扩词:seedKeyword=种子词,仅在需扩词时用",
  market_aba_trend: "关键词ABA周趋势",
  market_get_asin: "ASIN详情:asins=ASIN列表",
  market_get_reviews: "ASIN评论:asin=ASIN",
  market_list_competitors: "ASIN相关竞品",
  "xiyou__search_products": "商品筛选:query=品牌/标题/ASIN(勿用长描述),country=US/CA/MX/BR/UK/DE/FR/IT/ES,filters.categoryIds=一级类目ID",
  "xiyou__discover_breakout_products": "潜力爆款:country=站点码,filters.categoryIds须一级类目(level=1),随机10个",
  "xiyou__get_keyword_info": "关键词基础指标:搜索量/ABA/竞争度/建议竞价",
  "xiyou__find_keyword_opportunities": "找关键词机会:按类目/搜索量/ABA/CPC条件筛词",
  "xiyou__find_related_keywords": "以词找词:seedKeyword=种子词,相关词长尾词",
  "xiyou__get_category_market_size_trends": "类目市场规模趋势:月度销量/销售额",
};

/** Enum params short enough to inline; long enums (marketplace/orderField) stay in the hint + real schema. */
const KEY_ENUM_PARAMS = new Set(["matchType", "searchType", "interval", "days", "unit", "dimension", "dimensionType", "bidType", "cycle"]);

function compactParams(tool: Record<string, unknown>, withEnum: boolean): string {
  const source = tool.inputSchema;
  if (!source || typeof source !== "object" || Array.isArray(source)) return "";
  const schema = source as Record<string, unknown>;
  const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
    ? schema.properties as Record<string, unknown> : {};
  const required = Array.isArray(schema.required) ? new Set(schema.required.filter((v): v is string => typeof v === "string")) : new Set<string>();
  const keys = Object.keys(properties);
  // Required first so the model always sees fields it MUST send within the budget.
  keys.sort((a, b) => Number(required.has(b)) - Number(required.has(a)));
  return keys.slice(0, TOOL_PARAM_LIMIT).map((key) => {
    const prop = properties[key];
    const obj = prop && typeof prop === "object" && !Array.isArray(prop) ? prop as Record<string, unknown> : {};
    const type = typeof obj.type === "string" ? obj.type as string : "string";
    let token = `${key}:${PARAM_TYPE_CODES[type] ?? "s"}${required.has(key) ? "!" : ""}`;
    if (withEnum && KEY_ENUM_PARAMS.has(key) && Array.isArray(obj.enum) && obj.enum.length >= 2 && obj.enum.length <= 8) {
      token += `[${obj.enum.map(String).join("|")}]`;
    }
    return token;
  }).join(",");
}

function buildToolCatalog(tools: Record<string, unknown>[]): { tools: Record<string, unknown>[]; catalogText: string } {
  const minimal = tools.map((tool) => ({ name: typeof tool.name === "string" ? tool.name : "", inputSchema: { type: "object" } }));
  const nameOf = (t: Record<string, unknown>) => typeof t.name === "string" ? t.name : "";
  const isKey = (name: string) => {
    const canonical = canonicalResearchTool(name);
    return !!(canonical && TOOL_HINTS[canonical]) || !!TOOL_HINTS[name];
  };
  const line = (t: Record<string, unknown>, rich: boolean) => {
    const name = nameOf(t);
    const canonical = canonicalResearchTool(name);
    const arrow = canonical && canonical !== name ? ` => ${canonical}` : "";
    if (!rich) return `${name}${arrow} | ${compactParams(t, false)}`;
    const hintKey = canonical && TOOL_HINTS[canonical] ? canonical : name;
    const hint = TOOL_HINTS[hintKey] ? ` # ${TOOL_HINTS[hintKey]}` : "";
    return `${name}${arrow} | ${compactParams(t, true)}${hint}`;
  };
  // Tier 1: research-critical tools get Use-when hints + short enums, the rest stay compact.
  let catalogText = tools.map((t) => line(t, isKey(nameOf(t)))).join("\n");
  if (Buffer.byteLength(catalogText, "utf8") > TOOL_CATALOG_LIMIT) {
    // Tier 2: keep critical tools rich, degrade all others to names only.
    catalogText = tools.map((t) => isKey(nameOf(t)) ? line(t, true) : nameOf(t)).join("\n");
  }
  if (Buffer.byteLength(catalogText, "utf8") > TOOL_CATALOG_LIMIT) {
    // Tier 3 fallback: names only, still under budget and enough for name-based dispatch.
    catalogText = tools.map(nameOf).join("\n");
  }
  return { tools: minimal, catalogText };
}

/** Unwrap an MCP tool response into its payload object (structuredContent preferred, else content[0].text JSON). */
export function unwrapMcpPayload(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const result = (raw as Record<string, unknown>).result;
  if (!result || typeof result !== "object") return raw;
  const r = result as Record<string, unknown>;
  if (r.structuredContent && typeof r.structuredContent === "object") return r.structuredContent;
  const content = r.content;
  if (Array.isArray(content) && content.length) {
    const first = content[0] as Record<string, unknown>;
    const text = typeof first?.text === "string" ? first.text : "";
    if (text && (text.trimStart().startsWith("{") || text.trimStart().startsWith("["))) {
      try { return JSON.parse(text); } catch { /* fall through to raw */ }
    }
  }
  return raw;
}

/** Keep only data fields; collapse known big arrays so the digest carries real numbers, not metadata. */
export function digestRecord(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    if (!value.length) return [];
    return value.slice(0, DIGEST_MAX_ROWS).map((row) => digestRecord(row, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    // Big narrative arrays (trends/traffic/timeline) would blow the budget; keep a compact hint.
    if (["trends", "traffic", "asinsTrends", "periods", "imageUrl", "amzCategoryTree", "internalCategoryTree", "badges"].includes(key)) continue;
    if (DIGEST_DATA_FIELDS.has(key) || depth === 0 || ["data", "items", "list", "page", "billing"].includes(key)) {
      const compacted = digestRecord(val, depth + 1);
      if (compacted !== undefined) out[key] = compacted;
    }
  }
  return out;
}

export function compactRawResponse(raw: unknown): unknown {
  if (raw === undefined || raw === null) return raw;
  const payload = unwrapMcpPayload(raw);
  // Always feed the unwrapped payload: MCP responses duplicate the same JSON in both
  // structuredContent and content[0].text; returning raw doubles the tokens for no gain.
  const digest = digestRecord(payload);
  let text = typeof digest === "string" ? digest : JSON.stringify(digest);
  const truncated = text.length > RAW_RESPONSE_LIMIT;
  if (truncated) {
    text = text.slice(0, RAW_RESPONSE_LIMIT) + "…[结构化摘要已按字符预算截断，完整证据见持久化 rawResponse]";
  }
  return { structuredDigest: true, truncated, note: truncated
    ? "原始响应过大，已提取真实数据字段（价格/销量/评分/关键词等）供分析；完整原始证据以持久化调用的 rawResponse 为准。"
    : "已解包 MCP 响应，仅保留真实数据字段，剔除重复的 content.text 与图片/趋势冗余。", data: text };
}

function compactSkillForPrompt(skill: Record<string, unknown>): Record<string, unknown> {
  if (typeof skill?.markdown !== "string") return skill;
  // 按执行段裁剪而非从头截 N 字符：SKILL.md 末尾的粒粒步骤/工具/护栏才是本阶段要执行的，
  // 截前 N 字符会精确丢掉它们，只留下通用英文模板。无执行段命中时 extract 内部会回退并按预算截断。
  const digest = extractSkillExecutionSections(skill.markdown, SKILL_MARKDOWN_LIMIT);
  return { ...skill, markdown: digest.text, bodyScope: "execution-sections-only" };
}

/** Existing ERP AI transport, credentials remain exclusively in request headers. */
export function createResearchAiAgent(settings: AiModelSettings, request: typeof fetchAiApi = fetchAiApi): Agent {
  return { async next(context) {
    if (!settings.apiKey) throw new Error("RESEARCH_AI_NOT_CONFIGURED");
    // Keep full evidence persisted, but avoid repeating registry/Skill snapshots inside every AI request.
    const run = context.run;
    const catalog = buildToolCatalog(context.tools as unknown as Record<string, unknown>[]);
    const compactSkill = compactSkillForPrompt(context.skill as unknown as Record<string, unknown>);
    const prompt = JSON.stringify({
      skill: compactSkill,
      tools: catalog.tools,
      toolCatalog: catalog.catalogText,
      toolUsage: "只从 tools/catalogText 中选择实际注册的运行时工具名发起 call；catalogText 每行格式为 `运行时工具名 => skill规范名 | 参数名:类型(!必填)[枚举] # 用途与关键约束`。# 后面是该工具的用途和参数取值要点，必须遵守（例如类目发现传类目名而非长产品词、site 用站点码枚举、商品检索 query 用品牌/标题/ASIN）。Skill 用到的 market_* 等规范字段必须通过这里的 => 映射回运行时工具名，再用对应参数取数；不要用未注册的名字。参数最终以运行时真实 schema 为准，主机会在 dispatch 时校验。",
      run: {
        id: run.id,
        validationFeedback: run.validationFeedback ? {
          ...run.validationFeedback,
          message: researchValidationMessages[run.validationFeedback.code] ?? "上次结构校验失败，请修正后重新提交。",
        } : undefined,
        brief: run.brief, requirement: run.requirement, asin: run.asin, marketplace: run.marketplace, stage: run.stage,
        requiredProviders: run.requiredProviders, selectedCandidateId: run.selectedCandidateId, results: run.results,
        calls: run.calls?.map(({ id, stage, provider, tool, arguments: args, status, rawResponse, errorCode }) => ({
          id, stage, provider, tool, arguments: args, status, errorCode,
          rawResponse: tool === "meta_load_skill" && args.skill_name === context.skill.name
            ? { note: "Exact Skill body is supplied in context.skill." }
            : compactRawResponse(rawResponse),
        })),
      },
    });
    if (prompt.length > PROMPT_CONTEXT_LIMIT) throw new Error("RESEARCH_CONTEXT_TOO_LARGE_REQUIRES_REVIEW");
    const chat = settings.wireApi === "chat_completions";
    const response = await request(buildAiTextEndpoint(settings), {
      method: "POST", signal: AbortSignal.timeout(25_000), headers: buildAiRequestHeaders(settings),
      body: JSON.stringify(chat ? { model: settings.model, messages: [{ role: "system", content: context.instructions }, { role: "user", content: prompt }], response_format: { type: "json_object" } }
        : { ...buildResponsesRequestOptions(settings), model: settings.model, instructions: context.instructions, input: prompt, text: { format: { type: "json_object" } } }),
    });
    // Persist only a bounded host-generated status code, never provider text or secrets.
    if (!response.ok) throw new Error("RESEARCH_AI_HTTP_" + (Number.isInteger(response.status) && response.status >= 400 && response.status <= 599 ? response.status : "INVALID"));
    const value = await response.json() as { choices?: { message?: { content?: string } }[]; output_text?: string; output?: { content?: { text?: string }[] }[] };
    const text = chat ? value.choices?.[0]?.message?.content : value.output_text ?? value.output?.flatMap((part) => part.content ?? []).map((part) => part.text ?? "").join("\n");
    if (!text || text.includes(settings.apiKey)) throw new Error("UNSAFE_OR_EMPTY_AI_RESPONSE");
    return parseAction(text) as unknown as Action;
  } };
}
