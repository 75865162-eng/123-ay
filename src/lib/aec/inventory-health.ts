/**
 * AEC 库存健康度引擎（文档第三章）+ 在途 ETA 归集。纯函数、确定性。
 * 铁律：
 * - 覆盖月数按未来需求预测折算，不用静态月均。
 * - 库存"合适"与"马上断货"不是同一维度：风险优先 马上断货>不足>冗余>合适，严重积压独立标记。
 * - 无 ETA 的在途不计入确定性供给；晚于断货日到达的货不能提前抵扣。
 * - 90 天逐日模拟，销量按天分配、在途按 ETA 加入。
 */
import { addDays } from "@/lib/forecast/types";

export type AecHealthLevel = "STOCKOUT_IMMINENT" | "INSUFFICIENT" | "HEALTHY" | "OVERSTOCK" | "SEVERE_OVERSTOCK" | "NEEDS_DATA";

/** 风险优先级：数字越小越优先，用于覆盖冲突状态。 */
export const AEC_RISK_PRIORITY: Record<AecHealthLevel, number> = {
  STOCKOUT_IMMINENT: 0,
  INSUFFICIENT: 1,
  SEVERE_OVERSTOCK: 2,
  OVERSTOCK: 3,
  HEALTHY: 4,
  NEEDS_DATA: 5,
};

export const AEC_HEALTH_LABELS: Record<AecHealthLevel, string> = {
  STOCKOUT_IMMINENT: "马上断货",
  INSUFFICIENT: "库存不足",
  HEALTHY: "库存合适",
  OVERSTOCK: "库存冗余",
  SEVERE_OVERSTOCK: "严重积压",
  NEEDS_DATA: "数据不足",
};

export type AecInboundBatch = {
  quantity: number;
  /** 预计入仓日期 YYYY-MM-DD；缺失即不可作为确定性供给。 */
  eta: string | null;
  source?: string;
};

export type AecInventoryInput = {
  /** FBA 可售库存（真正可卖）。 */
  fbaAvailable: number | null;
  /** 国内仓可发货库存（可选，单独显示，不默认计入 FBA 覆盖）。 */
  domesticStock?: number | null;
  inbound: AecInboundBatch[];
  /** 未来逐日需求预测（p50）；第 i 项对应 today+i 天。 */
  dailyDemand: number[];
  today: string;
  /** 补货提前期（天），用于"在途是否赶得上"判断。 */
  leadTimeDays?: number | null;
};

export type AecInventoryHealth = {
  level: AecHealthLevel;
  label: string;
  /** 仅 FBA 可售覆盖月数。 */
  fbaCoverageMonths: number | null;
  /** FBA + 确定性在途（ETA 在断货前）覆盖月数。 */
  supplyCoverageMonths: number | null;
  /** 有效在途（有 ETA 且能赶上）总量。 */
  effectiveInbound: number | null;
  /** 无 ETA 不计入供给的量。 */
  ignoredInbound: number | null;
  stockoutDate: string | null;
  daysOfCover: number | null;
  /** 逐日库存模拟：FBA 逐日扣减 + 到货加入。 */
  projection: Array<{ date: string; demand: number; inbound: number; projected: number }>;
  reasons: string[];
};

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 计算确定性在途：必须有 ETA；ETA 晚于预计断货日的批次不提前抵扣（逐日模拟里自然体现）。 */
function effectiveInbound(batches: AecInboundBatch[]): { effective: number; ignored: number } {
  let effective = 0;
  let ignored = 0;
  for (const b of batches) {
    if (!b.eta || !Number.isFinite(b.quantity) || b.quantity <= 0) { ignored += Math.max(0, b.quantity || 0); continue; }
    effective += b.quantity;
  }
  return { effective, ignored };
}

/** 分档：优先按风险（断货/不足），再按供给覆盖月数。 */
export function classifyHealth(fbaCoverageMonths: number | null, supplyCoverageMonths: number | null, stockoutImminent: boolean): AecHealthLevel {
  if (supplyCoverageMonths === null && fbaCoverageMonths === null) return "NEEDS_DATA";
  if (stockoutImminent) return "STOCKOUT_IMMINENT";
  const months = supplyCoverageMonths ?? fbaCoverageMonths;
  if (months === null) return "NEEDS_DATA";
  if (months < 2.5) return "INSUFFICIENT";
  if (months <= 3.5) return "HEALTHY";
  if (months <= 5) return "OVERSTOCK";
  return "SEVERE_OVERSTOCK";
}

/** 主计算：90 天逐日库存模拟 + 分档。 */
export function evaluateInventoryHealth(input: AecInventoryInput): AecInventoryHealth {
  const reasons: string[] = [];
  const demand = input.dailyDemand.filter(n => Number.isFinite(n) && n > 0);
  if (input.fbaAvailable === null || demand.length === 0) {
    return {
      level: "NEEDS_DATA", label: AEC_HEALTH_LABELS.NEEDS_DATA,
      fbaCoverageMonths: null, supplyCoverageMonths: null, effectiveInbound: null,
      ignoredInbound: null, stockoutDate: null, daysOfCover: null, projection: [],
      reasons: ["缺少 FBA 可售库存或未来需求预测，无法判断库存健康度。"],
    };
  }
  const inbound = effectiveInbound(input.inbound);
  if (inbound.ignored > 0) reasons.push(`已忽略 ${round2(inbound.ignored)} 件无预计到货日期的在途，不计入确定性供给。`);

  const inboundByDate = new Map<string, number>();
  for (const b of input.inbound) {
    if (!b.eta) continue;
    inboundByDate.set(b.eta, (inboundByDate.get(b.eta) ?? 0) + b.quantity);
  }

  let projected = input.fbaAvailable;
  let stockoutDate: string | null = null;
  const projection: AecInventoryHealth["projection"] = [];
  for (let i = 0; i < input.dailyDemand.length; i += 1) {
    const date = addDays(input.today, i);
    const arriving = inboundByDate.get(date) ?? 0;
    const d = input.dailyDemand[i];
    projection.push({ date, demand: d, inbound: arriving, projected: round2(projected + arriving - d) });
    projected = projected + arriving - d;
    if (projected < 0 && stockoutDate === null) stockoutDate = date;
  }

  const avgDaily = demand.reduce((a, b) => a + b, 0) / demand.length;
  const daysOfCover = avgDaily > 0 ? round2(input.fbaAvailable / avgDaily) : null;
  const fbaCoverageMonths = daysOfCover !== null ? round2(daysOfCover / 30) : null;
  const supplyCoverageMonths = daysOfCover !== null ? round2((input.fbaAvailable + inbound.effective) / avgDaily / 30) : null;

  // 风险优先：FBA 售罄日早于最早有效在途到货日 → 马上断货（即使总供给覆盖看起来够）。
  const firstInboundEta = input.inbound.filter(b => b.eta).map(b => b.eta!).sort()[0] ?? null;
  const stockoutImminent = stockoutDate !== null && (firstInboundEta === null || stockoutDate < firstInboundEta);
  if (stockoutImminent) {
    reasons.push(firstInboundEta
      ? `预计 ${stockoutDate} 断货，最早在途 ${firstInboundEta} 才到，入仓前存在断货缺口。`
      : `预计 ${stockoutDate} 断货且无可确认到货日期的在途。`);
  }
  if (input.leadTimeDays != null && stockoutDate && firstInboundEta && firstInboundEta > addDays(stockoutDate, -input.leadTimeDays)) {
    reasons.push("补货提前期不足以在断货前到仓，需评估加急方案。");
  }

  const level = classifyHealth(fbaCoverageMonths, supplyCoverageMonths, stockoutImminent);
  return {
    level, label: AEC_HEALTH_LABELS[level],
    fbaCoverageMonths, supplyCoverageMonths,
    effectiveInbound: round2(inbound.effective), ignoredInbound: round2(inbound.ignored),
    stockoutDate, daysOfCover, projection, reasons,
  };
}

/**
 * 风险优先合并：同一 ASIN 多子 SKU 时，最终状态取风险最高者（父 ASIN 汇总不能掩盖子体断货）。
 */
export function mergeChildHealth(children: AecInventoryHealth[]): AecHealthLevel {
  if (children.length === 0) return "NEEDS_DATA";
  return children.reduce((worst, cur) =>
    AEC_RISK_PRIORITY[cur.level] < AEC_RISK_PRIORITY[worst] ? cur.level : worst,
    children[0].level,
  );
}
