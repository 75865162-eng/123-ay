/**
 * 销售利润行内「分析」弹窗的逐日真实数据源。
 *
 * 设计围栏（与赛狐工作台一致）：
 * - 只从 SellfoxProductDailySnapshot 真实快照取数，不造数、不补零；
 * - 逐日点按实体成员 (storeId,msku) 精确配对聚合（与 inventory 的口径一致），
 *   不跨店摊薄；任一日该实体无成员数据则该日各指标为 null（保留缺日）。
 * - page-bounded：只查当前页行涉及的成员，不做全表扫描；跨度封顶 366 天，
 *   避免超大 jsonb。超窗部分由调用方约束筛选。
 * - 纯读、租户/工作区隔离，writes 不参与。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

type Scope = { organizationId: string; workspaceId: string };
type Row = Record<string, unknown>;

const METRIC_SQL: Record<string, Prisma.Sql> = {
  saleRevenue: Prisma.sql`sum(s."saleRevenue")::float`,
  grossProfit: Prisma.sql`sum(s."grossProfit")::float`,
  saleQuantity: Prisma.sql`sum(s."saleQuantity")::float`,
  orderNum: Prisma.sql`sum(s."orderNum")::float`,
  netRevenue: Prisma.sql`sum(s."netRevenue")::float`,
  adCost: Prisma.sql`sum(s."adCost")::float`,
};

/**
 * 给当前页的 performance 行挂上逐日序列（daily / dailyQuantity / dailyProfit / dailyOrders / dailyNetRevenue / dailyAdCost）。
 * 逐日值来自真实快照按 (storeId,msku,reportDate) 聚合，再按行成员集合求和；缺日保持 null。
 * 不修改行的事实列，只补充 trend 弹窗所需的逐日映射。
 */
export async function attachPerformanceDaily(
  rows: Row[],
  scope: Scope,
  window: { from: string; to: string },
): Promise<void> {
  if (!rows.length) return;
  // 每行成员：(storeId, msku)。与 inventory lookup 完全同源，保证利润与库存按同一批成员解释。
  const perRow: { row: Row; pairs: [string, string][] }[] = [];
  for (const row of rows) {
    const stockMembers = Array.isArray(row.stockMembers) ? row.stockMembers as unknown[][] : [];
    const members = Array.isArray(row.members) ? row.members.map(String) : row.msku ? [String(row.msku)] : [];
    const pairs = stockMembers.length
      ? stockMembers.filter((pair) => pair.length >= 2 && pair[0] != null && pair[1] != null).map((pair) => [String(pair[0]), String(pair[1])] as [string, string])
      : (Array.isArray(row.members) ? members.map((msku) => [String(row.storeId), msku] as [string, string]) : []);
    const usable = pairs.filter(([, msku]) => msku && msku !== "null");
    if (usable.length) perRow.push({ row, pairs: usable });
  }
  if (!perRow.length) return;

  const from = window.from;
  const to = window.to;
  const pairTuples = [...new Map(perRow.flatMap((entry) => entry.pairs).map((pair) => [pair.join("\u0001"), pair])).values()];
  // Prisma 参数上限安全：单批最多 400 对（800 参数）；超出分批，调用方仅传当前页（≤200 行）。
  const BATCH = 400;
  const dailyByPair = new Map<string, Record<string, Record<string, number | null>>>();
  for (let start = 0; start < pairTuples.length; start += BATCH) {
    const batch = pairTuples.slice(start, start + BATCH);
    const pairFilter = Prisma.sql`AND (s."storeId",s.msku) IN (${Prisma.join(batch.map(([storeId, msku]) => Prisma.sql`(${storeId},${msku})`))})`;
    const sql = Prisma.sql`
      SELECT s."storeId",s.msku,s."reportDate"::text AS date,
        ${METRIC_SQL.saleRevenue} AS "saleRevenue",
        ${METRIC_SQL.grossProfit} AS "grossProfit",
        ${METRIC_SQL.saleQuantity} AS "saleQuantity",
        ${METRIC_SQL.orderNum} AS "orderNum",
        ${METRIC_SQL.netRevenue} AS "netRevenue",
        ${METRIC_SQL.adCost} AS "adCost"
      FROM "SellfoxProductDailySnapshot" s
      WHERE s."organizationId"=${scope.organizationId} AND s."workspaceId"=${scope.workspaceId}
        AND s."reportDate">=${from} AND s."reportDate"<=${to}
        ${pairFilter}
      GROUP BY s."storeId",s.msku,s."reportDate"
    `;
    const found = await prisma.$queryRaw<{ storeId: string; msku: string; date: string; saleRevenue: number | null; grossProfit: number | null; saleQuantity: number | null; orderNum: number | null; netRevenue: number | null; adCost: number | null }[]>(sql);
    for (const item of found) {
      const key = `${item.storeId}\u0001${item.msku}`;
      const bucket = dailyByPair.get(key) ?? {};
      bucket[item.date] = {
        saleRevenue: item.saleRevenue,
        grossProfit: item.grossProfit,
        saleQuantity: item.saleQuantity,
        orderNum: item.orderNum,
        netRevenue: item.netRevenue,
        adCost: item.adCost,
      };
      dailyByPair.set(key, bucket);
    }
  }

  for (const { row, pairs } of perRow) {
    // 汇总该行所有成员在每个日期的真实值；任一成员缺该日不视为 0，只累加存在的成员。
    const dates = new Set<string>();
    for (const pair of pairs) for (const date of Object.keys(dailyByPair.get(pair.join("\u0001")) ?? {})) dates.add(date);
    const daily: Record<string, number | null> = {};
    const dailyQuantity: Record<string, number | null> = {};
    const dailyProfit: Record<string, number | null> = {};
    const dailyOrders: Record<string, number | null> = {};
    const dailyNetRevenue: Record<string, number | null> = {};
    const dailyAdCost: Record<string, number | null> = {};
    for (const date of dates) {
      const members = pairs.map((pair) => dailyByPair.get(pair.join("\u0001"))?.[date]).filter(Boolean) as Record<string, number | null>[];
      const sum = (key: string): number | null => {
        const values = members.map((m) => m[key]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
        // 该日任一成员在快照中有行（即使值为 0）才算“有数据”；全 null 保留缺失。
        return values.length ? values.reduce((total, value) => total + value, 0) : null;
      };
      daily[date] = sum("saleRevenue");
      dailyQuantity[date] = sum("saleQuantity");
      dailyProfit[date] = sum("grossProfit");
      dailyOrders[date] = sum("orderNum");
      dailyNetRevenue[date] = sum("netRevenue");
      dailyAdCost[date] = sum("adCost");
    }
    row.daily = daily;
    row.dailyQuantity = dailyQuantity;
    row.dailyProfit = dailyProfit;
    row.dailyOrders = dailyOrders;
    row.dailyNetRevenue = dailyNetRevenue;
    row.dailyAdCost = dailyAdCost;
  }
}
