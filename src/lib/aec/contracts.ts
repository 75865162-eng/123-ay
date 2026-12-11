/**
 * AEC 商品经营策略中枢 — 领域契约（纯类型 + 常量，无 DB 依赖）。
 * 标签维度不写死进 ProductRecord；来源/锁定/有效期/规则版本全部显式表达。
 */

export type AecScope = { organizationId: string; workspaceId: string; actorUserId: string };

/** 标签维度。系统组合生成综合标签，不开发几十种组合枚举。 */
export const AEC_TAG_DIMENSIONS = ["LIFECYCLE", "STRATEGY", "SEASON", "GOAL"] as const;
export type AecTagDimension = (typeof AEC_TAG_DIMENSIONS)[number];

/** 标签来源。人工锁定后系统不得覆盖。 */
export const AEC_TAG_SOURCES = ["MANUAL", "SYSTEM", "AGENT_PROPOSAL"] as const;
export type AecTagSource = (typeof AEC_TAG_SOURCES)[number];

/** 各维度合法标签代码。综合标签由这四维度组合而成。 */
export const AEC_LIFECYCLE_CODES = ["NEW", "GROWTH", "MATURE", "DECLINE"] as const;
export const AEC_STRATEGY_CODES = [
  "CLEARANCE", "OBSERVE", "EXPAND", "CAP_AD", "PROFIT_FIRST", "STOP_REPLENISH",
] as const;
export const AEC_SEASON_CODES = [
  "YEAR_ROUND", "OFF_SEASON", "PEAK_SEASON", "PRE_PEAK", "POST_PEAK",
] as const;
export const AEC_GOAL_CODES = ["PROFIT_MAX", "SALES_GROWTH", "TURNOVER", "RISK_CONTROL"] as const;

export const AEC_CODES_BY_DIMENSION: Record<AecTagDimension, readonly string[]> = {
  LIFECYCLE: AEC_LIFECYCLE_CODES,
  STRATEGY: AEC_STRATEGY_CODES,
  SEASON: AEC_SEASON_CODES,
  GOAL: AEC_GOAL_CODES,
};

/** 标签中文显示名，前端直接使用，避免各处硬编码。 */
export const AEC_CODE_LABELS: Record<string, string> = {
  NEW: "新品期", GROWTH: "成长期", MATURE: "成熟期", DECLINE: "衰退期",
  CLEARANCE: "清库存", OBSERVE: "新品观察", EXPAND: "积极扩量", CAP_AD: "控制广告",
  PROFIT_FIRST: "利润优先", STOP_REPLENISH: "停止补货",
  YEAR_ROUND: "全年销售", OFF_SEASON: "淡季", PEAK_SEASON: "旺季",
  PRE_PEAK: "旺季前准备", POST_PEAK: "旺季结束",
  PROFIT_MAX: "利润最大化", SALES_GROWTH: "销售增长", TURNOVER: "库存周转", RISK_CONTROL: "风险控制",
};

export const AEC_DIMENSION_LABELS: Record<AecTagDimension, string> = {
  LIFECYCLE: "生命周期", STRATEGY: "经营策略", SEASON: "季节属性", GOAL: "经营目标",
};

/** 当前规则版本。标签计算与决策记录都带上，便于追溯"按哪版规则算的"。 */
export const AEC_RULE_VERSION = "aec-rules-v1";

export type AecTagInput = {
  dimension: AecTagDimension;
  code: string;
  source: AecTagSource;
  locked?: boolean;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  note?: string;
};

export type AecProfileInput = {
  accountId: string;
  marketplace: string;
  asin: string;
  sku: string;
  productRecordId?: string;
  note?: string;
};

/** 校验结果：纯函数，供 service 与单测共用。 */
export type ValidationResult = { ok: true; value: AecTagInput } | { ok: false; error: string };

export function normalizeDate(value: unknown): string | null | { error: string } {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { error: "有效期日期须为 YYYY-MM-DD。" };
  const t = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(t)) return { error: "有效期日期无效。" };
  return value;
}

/** 校验单条标签输入（维度/代码/来源/日期）。 */
export function validateTagInput(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== "object") return { ok: false, error: "标签记录格式无效。" };
  const r = raw as Record<string, unknown>;
  const dimension = String(r.dimension ?? "").trim().toUpperCase();
  const code = String(r.code ?? "").trim().toUpperCase();
  const source = String(r.source ?? "SYSTEM").trim().toUpperCase();
  if (!(AEC_TAG_DIMENSIONS as readonly string[]).includes(dimension)) {
    return { ok: false, error: `标签维度须为 ${AEC_TAG_DIMENSIONS.join("/")}。` };
  }
  if (!(AEC_CODES_BY_DIMENSION[dimension as AecTagDimension] as readonly string[]).includes(code)) {
    return { ok: false, error: `标签代码 ${code} 不属于维度 ${dimension}。` };
  }
  if (!(AEC_TAG_SOURCES as readonly string[]).includes(source)) {
    return { ok: false, error: `标签来源须为 ${AEC_TAG_SOURCES.join("/")}。` };
  }
  const from = normalizeDate(r.effectiveFrom);
  const to = normalizeDate(r.effectiveTo);
  // 注意 typeof null === "object"，必须先排除 null（表示未填写，合法）。
  if (from !== null && typeof from === "object") return { ok: false, error: from.error };
  if (to !== null && typeof to === "object") return { ok: false, error: to.error };
  if (from && to && from > to) return { ok: false, error: "生效日期不得晚于失效日期。" };
  return {
    ok: true,
    value: {
      dimension: dimension as AecTagDimension,
      code,
      source: source as AecTagSource,
      locked: Boolean(r.locked),
      effectiveFrom: from,
      effectiveTo: to,
      note: String(r.note ?? "").trim().slice(0, 500),
    },
  };
}

/** 计算综合标签文本（四维度组合），供列表与详情统一展示。 */
export function composeLabel(tags: Array<{ dimension: string; code: string }>): string {
  const order: AecTagDimension[] = ["LIFECYCLE", "STRATEGY", "SEASON", "GOAL"];
  const byDim = new Map(tags.map(t => [t.dimension, t.code]));
  const parts = order.map(d => byDim.get(d)).filter((c): c is string => Boolean(c));
  return parts.map(c => AEC_CODE_LABELS[c] ?? c).join(" · ");
}
