/**
 * AEC 需求预测层 — 12 月季节权重驱动（文档第二章）。
 * 纯函数、确定性、不造数：
 * - 权重是相对需求指数(10–100)，不是增长百分比。
 * - 低基数（断货/广告关闭/新品刚上架）禁止直接放大 → LOW_CONFIDENCE + NEEDS_DATA。
 * - 两种模式都保留：基准月对比 / 全年标准化。
 * - 三场景：保守/基准/增长，广告增量与历史总需求分开，不重复归因（文档 7.2）。
 */
import type { ForecastConfidence } from "@/lib/forecast/types";

export const AEC_SCENARIOS = ["CONSERVATIVE", "BASE", "GROWTH"] as const;
export type AecScenario = (typeof AEC_SCENARIOS)[number];

export type AecForecastMode = "BASE_MONTH" | "STANDARDIZED";

export type AecSeasonalityInput = {
  /** 12 个整数权重 [1月..12月]，每个 10–100。 */
  weights: number[];
  mode: AecForecastMode;
  /** 基准月对比模式的基准月（1–12）。 */
  baseMonth?: number;
};

export type AecSalesSample = {
  date: string;
  units: number;
  /** 该期间的供给/广告状态；有约束的历史不能当真实需求基准。 */
  stockout?: boolean;
  adsOff?: boolean;
  justListed?: boolean;
};

export type AecScenarioMultipliers = {
  conservative: number;
  base: number;
  growth: number;
};

export type AecMonthlyForecast = {
  month: number;
  weight: number;
  conservative: number | null;
  base: number | null;
  growth: number | null;
};

export type AecForecastResult = {
  status: "READY" | "NEEDS_DATA" | "LOW_CONFIDENCE";
  mode: AecForecastMode;
  confidence: ForecastConfidence;
  baseWeight: number | null;
  baseDailyDemand: number | null;
  monthly: AecMonthlyForecast[];
  horizonTotals: Record<AecScenario, number | null>;
  reasons: string[];
};

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 校验 12 月权重：必须 12 个、整数、10–100。 */
export function validateWeights(weights: unknown): { ok: true; weights: number[] } | { ok: false; error: string } {
  if (!Array.isArray(weights) || weights.length !== 12) return { ok: false, error: "季节权重须为 12 个月。" };
  const parsed: number[] = [];
  for (const w of weights) {
    const n = typeof w === "string" ? Number(w) : w;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 10 || n > 100) {
      return { ok: false, error: "每月权重须为 10–100 的整数。" };
    }
    parsed.push(n);
  }
  return { ok: true, weights: parsed };
}

/** 全年标准化基准权重 W_base = 12 月权重均值。 */
export function baseWeight(weights: number[]): number {
  return weights.reduce((a, b) => a + b, 0) / 12;
}

/**
 * 从历史样本计算可承受能力基准日均需求。
 * 关键：剔除断货/广告关/刚上架的受约束样本；若剔除后无样本 → 返回 null（NEEDS_DATA），
 * 绝不拿受约束的低基数去乘权重放大（文档 2.1/2.4）。
 */
export function cleanBaseDaily(samples: AecSalesSample[]): {
  daily: number | null;
  excluded: number;
  usable: number;
  confidence: ForecastConfidence;
} {
  let usableSum = 0;
  let usableDays = 0;
  let excluded = 0;
  for (const s of samples) {
    if (!Number.isFinite(s.units) || s.units < 0) { excluded += 1; continue; }
    if (s.stockout || s.adsOff || s.justListed) { excluded += 1; continue; }
    usableSum += s.units;
    usableDays += 1;
  }
  if (usableDays === 0) return { daily: null, excluded, usable: 0, confidence: "UNKNOWN" };
  const daily = usableSum / usableDays;
  // 样本太少或有剔除，置信度降级
  const confidence: ForecastConfidence =
    usableDays >= 56 && excluded === 0 ? "HIGH"
    : usableDays >= 28 ? "MEDIUM"
    : "LOW";
  return { daily, excluded, usable: usableDays, confidence };
}

/**
 * 按月权重预测未来 12 个月需求。
 * - STANDARDIZED: Forecast_m = BaseDemand_m × W_m / W_base。BaseDemand_m 由基准日均×当月天数推得（无额外趋势）。
 * - BASE_MONTH: Forecast_target = ActualSales_base × W_target / W_baseMonth。基准月取 baseMonth 的预测基准。
 * 三场景乘数只作用于“需求水平”，由调用方传入（保守<1, 基准=1, 增长>1）。
 */
export function forecastBySeasonality(
  samples: AecSalesSample[],
  season: AecSeasonalityInput,
  scenarios: AecScenarioMultipliers = { conservative: 0.8, base: 1, growth: 1.2 },
): AecForecastResult {
  const reasons: string[] = [];
  const vw = validateWeights(season.weights);
  if (!vw.ok) {
    return {
      status: "NEEDS_DATA", mode: season.mode, confidence: "UNKNOWN",
      baseWeight: null, baseDailyDemand: null,
      monthly: [], horizonTotals: { CONSERVATIVE: null, BASE: null, GROWTH: null },
      reasons: [vw.error],
    };
  }
  const weights = vw.weights;
  const bw = baseWeight(weights);
  const clean = cleanBaseDaily(samples);
  if (clean.daily === null) {
    return {
      status: "LOW_CONFIDENCE", mode: season.mode, confidence: "UNKNOWN",
      baseWeight: round2(bw), baseDailyDemand: null,
      monthly: [], horizonTotals: { CONSERVATIVE: null, BASE: null, GROWTH: null },
      reasons: ["无可用无约束销量样本（全为断货/广告关闭/新品期或缺失），拒绝按权重放大。", ...reasons],
    };
  }
  if (clean.excluded > 0) {
    reasons.push(`已剔除 ${clean.excluded} 个受供给/广告约束的样本，不用于需求基准。`);
  }
  if (clean.confidence === "LOW") {
    reasons.push("可用样本不足 28 天，预测标记为低置信度，需人工确认后才可用于备货。");
  }

  const baseMonth = season.mode === "BASE_MONTH" ? Math.min(12, Math.max(1, season.baseMonth ?? 1)) : null;
  const baseMonthWeight = baseMonth ? weights[baseMonth - 1] : bw;

  const monthly: AecMonthlyForecast[] = [];
  for (let m = 1; m <= 12; m += 1) {
    const w = weights[m - 1];
    const days = daysInMonth(m);
    // 全月基准需求：标准化模式用日均×天数×权重比；基准月模式用同口径乘权重比
    const baseDemandMonth =
      season.mode === "STANDARDIZED"
        ? clean.daily * days * (w / bw)
        : clean.daily * days * (w / baseMonthWeight);
    monthly.push({
      month: m, weight: w,
      conservative: round2(baseDemandMonth * scenarios.conservative),
      base: round2(baseDemandMonth * scenarios.base),
      growth: round2(baseDemandMonth * scenarios.growth),
    });
  }
  const sum = (key: "conservative" | "base" | "growth") =>
    round2(monthly.reduce((a, r) => a + (r[key] ?? 0), 0));
  return {
    status: clean.confidence === "LOW" ? "LOW_CONFIDENCE" : "READY",
    mode: season.mode,
    confidence: clean.confidence,
    baseWeight: round2(bw),
    baseDailyDemand: round2(clean.daily),
    monthly,
    horizonTotals: { CONSERVATIVE: sum("conservative"), BASE: sum("base"), GROWTH: sum("growth") },
    reasons,
  };
}

function daysInMonth(month: number): number {
  // 用中性年份 2001（非闰年）取每月天数，避免跨年差异影响口径。
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 30;
}
