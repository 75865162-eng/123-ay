/**
 * 「按ASIN汇总」纯函数：把工作台已加载的多行按 ASIN 合并成汇总行。
 *
 * 围栏：
 * - 只聚合当前页已加载的真实行，不新增请求、不造数；
 * - 金额/数量列按数值求和，任一行缺失按“该行无此值”跳过（不把缺失当 0 来断言）；
 * - 率列不直接求和，按合计分子/合计分母重算（分母为 0/缺失则留空）；
 * - 保留成员明细供展开；无有效 ASIN 的行按自身单行成组（不丢弃）。
 *
 * 数据契约与 live SUM 完全一致：这是展示层的二次聚合，不改变服务端口径。
 */
type Row = Record<string, unknown>;

/** 金额/数量列：分组时求和。与 sellfox performance 的 aggregateColumns 对齐。 */
const SUM_KEYS = new Set([
  "saleQuantity", "saleRevenue", "grossProfit", "netRevenue", "adCost", "orderNum",
  "promotionDiscount", "giftWrapFee", "refundPrice", "refundNum", "commodityCost",
  "shippingPrice", "taxPrice", "headTripPrice", "avgPurchaseCost", "amazonCommissionPrice",
  "evaluationSaleNum", "channelSaleNum", "fulfillable", "totalInventory",
  "adSpCost", "adSdCost", "adSbCost", "adSbvCost", "adSbsCost",
  "fbaStorageFeeAmount", "fbaLongTermStorageFeeAmount", "fbaRemovalFeeAmount",
  "fbaDisposalFeeAmount", "fbaOverageFeeAmount", "customAsinFee", "customShopFee",
  "serviceFeeAmount", "storageFeeAmount", "compensationAmount", "evaluationFee",
  "promotionTotalAmount", "chargebackAmount", "guaranteeClaimAmount",
  "digitalServicesFeeAmount", "otherPriceAmount", "shippingChargeAmount",
  "regulatoryFeeAmount", "couponPaymentAmount", "sellerDealPaymentAmount", "vineFeeAmount",
  "starStorageFeeAmount", "subscriptionAmount", "fbaCustomerReturnAmount",
  "fbaInboundConvenienceFeeAmount", "inboundTransportationFeeAmount",
  "shippingChargebackAmount", "giftwrapChargebackAmount", "costOfPointsGrantedAmount",
  "orderOtherPriceAmount", "fbaInboundTransportationProgramFee", "aglFeeAmount",
  "paidServicesFeeAmount", "customerReturnHrrUnitFeeAmount",
  "amazonUpstreamStorageTransportationFeeAmount", "amazonUpstreamProcessingFeeAmount",
  "mfnPostageFeeAmount", "adjustmentFeeAmount", "otherServiceFeeAmount",
  "avgHeadTripPrice", "purchaseRefundPrice", "revenueAmount", "codFeeAmount",
]);

/** 率列：分子/分母字段名。分组后重算。 */
const RATE_PAIRS: Record<string, [string, string]> = {
  grossProfitRate: ["grossProfit", "saleRevenue"],
  netProfitRate: ["grossProfit", "netRevenue"],
  refundRate: ["refundNum", "saleQuantity"],
  avgGrossProfit: ["grossProfit", "saleQuantity"],
  acos: ["adCost", "adSales"],
  roas: ["adSales", "adCost"],
};

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export type GroupedRow = Row & { __members?: Row[]; __grouped?: boolean; __asinKey?: string };

/**
 * 按 ASIN 聚合当前页行。
 * @param rows 当前页真实行
 * @returns 汇总行数组；每行带 __members（成员明细）与 __grouped=true 便于展开渲染。
 */
export function groupRowsByAsin(rows: Row[]): GroupedRow[] {
  const buckets = new Map<string, Row[]>();
  const order: string[] = [];
  for (const row of rows) {
    const asin = typeof row.asin === "string" && row.asin.trim() ? row.asin.trim().toUpperCase() : "";
    const key = asin || `__row:${String(row.id ?? order.length)}`;
    if (!buckets.has(key)) { buckets.set(key, []); order.push(key); }
    buckets.get(key)!.push(row);
  }
  return order.map((key) => {
    const members = buckets.get(key)!;
    if (members.length === 1) return { ...members[0], __members: members, __grouped: true, __asinKey: key };
    const first = members[0];
    const out: GroupedRow = { ...first, __members: members, __grouped: true, __asinKey: key };
    // 聚合金额/数量：按列求和；所有成员都缺该列则保留 null。
    for (const column of SUM_KEYS) {
      const values = members.map((m) => num(m[column])).filter((v): v is number => v != null);
      out[column] = values.length ? values.reduce((sum, value) => sum + value, 0) : (first[column] ?? null);
    }
    // 率/平均值：按合计分子/合计分母重算，不用各行率求平均。
    for (const [column, [numerator, denominator]] of Object.entries(RATE_PAIRS)) {
      const n = num(out[numerator]);
      const d = num(out[denominator]);
      out[column] = n != null && d != null && d !== 0 ? n / d : null;
    }
    // 标识列：多成员时不再声称单一 MSKU/SKU/标题。
    for (const column of ["msku", "sku", "title", "parentAsin"]) {
      const distinct = [...new Set(members.map((m) => String(m[column] ?? "")).filter(Boolean))];
      out[column] = distinct.length === 1 ? distinct[0] : null;
    }
    if (typeof first.asin === "string") out.asin = first.asin;
    out.identity = key.startsWith("__row:") ? first.identity : key;
    return out;
  });
}
