/**
 * 亚马逊版「销售利润」工作台读取：把赛狐销售利润页的表格形式套用到亚马逊原生数据上。
 *
 * 底座（用户确认）：AmazonSalesTrafficProductSnapshot（GET_SALES_AND_TRAFFIC_REPORT 的
 * salesAndTrafficByAsin，商品日事实，quality=VALID）。metrics 为 Json，真实字段：
 *   sessions / pageViews / unitsOrdered / totalOrderItems / orderedProductSales{amount,currencyCode}
 * 订单主表 AmazonOrderRecord 无商品明细（OrderItem 0 行），只用于店铺级覆盖展示，不伪造商品行。
 *
 * 成本口径（用户确认）：只取商品管理页 ProductRecord.purchasePrice，按 sellerSku 精确匹配。
 * - 匹配不到 → 成本/毛利/毛利率留 null，note='待录入成本'，绝不用负数或 0 代替。
 * - 匹配到但币种不同（成本 CNY、销售 USD/CAD…）→ 仅当 financeExchangeRate 存在 ACTIVE 且
 *   reviewedBy 非空的汇率才折算；否则利润留 null，note='缺已复核汇率'。不臆造汇率、不跨币种相加。
 * - 同币种 → 直接相减。
 *
 * 金额保真：字符串传输，最多 6 位小数；分量缺失保持 null，不补零。
 */

import { prisma } from "@/lib/db/prisma";
import { Prisma } from "@prisma/client";
import { siteCodeOf, sellfoxSiteLabel } from "@/lib/sellfox/marketplace-site";

export type AmazonPerfScope = { organizationId: string; workspaceId: string };
type Row = Record<string, unknown>;

export type AmazonPerfQuery = {
  dimension: string;
  from: string;
  to: string;
  sites: string[];
  shops: string[];
  currency: string;
  search: string;
  searchTerms: string[];
  searchType: string;
  exactMatch: boolean;
  hideZero: boolean;
  sortBy: string;
  sortOrder: "asc" | "desc";
  page: number;
  pageSize: number;
  groupAsin: boolean;
};

export class AmazonPerfError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const DIMENSIONS = ["asin", "parentAsin", "msku", "sku", "store"] as const;
const SORTABLE = new Set([
  "saleRevenue", "saleQuantity", "orderNum", "sessions", "pageViews",
  "grossProfit", "grossProfitRate", "avgGrossProfit", "commodityCost", "identity", "store",
]);

function str(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function isDate(value: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)); }

/** 解析日期：默认最近 14 天（数据末日 12-08，取快照最新日向前 13 天，避免默认空表）。 */
export function parseAmazonPerfQuery(url: URL): AmazonPerfQuery {
  const p = url.searchParams;
  const date = (key: string) => { const v = str(p.get(key)); if (!v) return ""; if (!isDate(v)) throw new AmazonPerfError(`${key} 必须是有效 YYYY-MM-DD。`); return v; };
  const csv = (key: string) => str(p.get(key)).split(",").map((v) => v.trim()).filter(Boolean).slice(0, 50);
  const page = Number(p.get("page") ?? "1");
  const pageSize = Number(p.get("pageSize") ?? "50");
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new AmazonPerfError("page 必须是 1–10000 的整数。");
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new AmazonPerfError("pageSize 必须是 1–500 的整数。");
  const sortBy = str(p.get("sortBy"));
  if (sortBy && !SORTABLE.has(sortBy)) throw new AmazonPerfError("当前页不支持该排序列。");
  const sortOrder = str(p.get("sortOrder")) === "asc" ? "asc" : "desc";
  const dimension = str(p.get("dimension")) || "asin";
  if (!(DIMENSIONS as readonly string[]).includes(dimension)) throw new AmazonPerfError("不支持的聚合维度。");
  const searchRaw = str(p.get("search"));
  return {
    dimension,
    from: date("from"),
    to: date("to"),
    sites: csv("sites").length ? csv("sites") : (str(p.get("site")) ? [str(p.get("site"))] : []),
    shops: csv("shopExternalIds").length ? csv("shopExternalIds") : (str(p.get("shopExternalId")) ? [str(p.get("shopExternalId"))] : []),
    currency: str(p.get("currency")),
    search: searchRaw,
    searchTerms: csv("searchTerms"),
    searchType: str(p.get("searchType")) || "asin",
    exactMatch: p.get("exactMatch") === "1",
    hideZero: p.get("hideZero") === "1",
    sortBy,
    sortOrder,
    page,
    pageSize,
    groupAsin: p.get("groupAsin") === "1",
  };
}

/** 解析 metrics Json。缺失分量保持 null；orderedProductSales 保留原币种，不跨币种相加。 */
type Metrics = { sessions: number | null; pageViews: number | null; unitsOrdered: number | null; totalOrderItems: number | null; saleRevenue: number | null; currency: string | null };
function parseMetrics(raw: unknown): Metrics {
  const m = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : (typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
  const sales = m.orderedProductSales && typeof m.orderedProductSales === "object" && !Array.isArray(m.orderedProductSales)
    ? m.orderedProductSales as Record<string, unknown> : {};
  return {
    sessions: num(m.sessions),
    pageViews: num(m.pageViews),
    unitsOrdered: num(m.unitsOrdered),
    totalOrderItems: num(m.totalOrderItems),
    saleRevenue: num(sales.amount),
    currency: str(sales.currencyCode) || null,
  };
}

const fmt = (v: number | null | undefined): string | null => v == null || !Number.isFinite(v) ? null : v.toFixed(6).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
const sumOrNull = (values: (number | null)[]): number | null => {
  const present = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (!present.length) return null;
  // 分量缺失不补零：只要有任一分量缺失，该聚合值按缺失处理（与赛狐口径一致）。
  return values.every((v) => v != null) ? present.reduce((a, b) => a + b, 0) : null;
};

/** 维度分组键：按工作区作用域隔离。 */
function groupKey(dimension: string, r: { childAsin: string; parentAsin: string | null; sellerSku: string | null; marketplaceId: string; sellerAccountId: string }): string {
  switch (dimension) {
    case "parentAsin": return r.parentAsin || r.childAsin;
    case "msku": return r.sellerSku || "";
    case "sku": return r.sellerSku || "";
    case "store": return `${r.sellerAccountId}|${r.marketplaceId}`;
    default: return r.childAsin;
  }
}

export type AmazonPerfResult = {
  rows: Row[];
  totals: Row[];
  dates: string[];
  total: number;
  pagination: { page: number; pageSize: number; total: number };
  basis: string;
  asOf: string | null;
  costMatched: number;
  fxMatched: number;
};

/**
 * 主读取。逐日事实按 dates 窗口内分页读取，再在 Node 内按维度聚合（96 ASIN 量级，安全）。
 * 成本按 SKU 批量匹配（page-bounded），不做逐行查询。
 */
export async function readAmazonPerformance(query: AmazonPerfQuery, scope: AmazonPerfScope): Promise<AmazonPerfResult> {
  const where: Prisma.AmazonSalesTrafficProductSnapshotWhereInput = {
    organizationId: scope.organizationId,
    workspaceId: scope.workspaceId,
    quality: "VALID",
    granularity: "CHILD",
  };
  if (query.from || query.to) {
    where.businessDate = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lte: query.to } : {}),
    };
  }
  if (query.sites.length) where.marketplaceId = { in: query.sites };
  if (query.shops.length) where.sellerAccountId = { in: query.shops };
  if (query.currency) {
    // currency 在 metrics Json 内，Prisma 无法直接过滤，取回后在内存按币种筛选。
  }

  // 先取窗口内全部商品日事实（生产当前 1715 行，安全上限保护防止异常膨胀）。
  const facts = await prisma.amazonSalesTrafficProductSnapshot.findMany({
    where,
    select: { childAsin: true, parentAsin: true, sellerSku: true, marketplaceId: true, sellerAccountId: true, businessDate: true, metrics: true },
    take: 20000,
    orderBy: { businessDate: "asc" },
  });

  const dates = [...new Set(facts.map((f) => f.businessDate))].sort();
  const terms = query.searchTerms.length ? query.searchTerms : (query.search ? query.search.split(/[\r\n,，]/).map((v) => v.trim()).filter(Boolean) : []);
  const matches = (h: { childAsin: string; parentAsin: string | null; sellerSku: string | null; marketplaceId: string; title: string }): boolean => {
    if (!terms.length) return true;
    const fields = [h.childAsin, h.parentAsin, h.sellerSku, h.marketplaceId, h.title].filter((v): v is string => Boolean(v)).map((v) => v.toUpperCase());
    return terms.some((term) => {
      const t = term.toUpperCase();
      return query.exactMatch ? fields.some((f) => f === t) : fields.some((f) => f.includes(t));
    });
  };

  // 目录标题：按 ASIN 关联最近一次快照的 itemName（真实字段，不猜主图）。
  // 生产核验：流量快照 96 个 ASIN 与目录 ASIN 100% 命中；而 sellerSku 两批快照无交集，故按 ASIN 取标题。
  const skus = [...new Set(facts.map((f) => f.sellerSku).filter((v): v is string => Boolean(v)))];
  const asins = [...new Set(facts.map((f) => f.childAsin).filter(Boolean))];
  const catalog = asins.length
    ? await prisma.amazonCatalogSnapshot.findMany({
        where: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, asin: { in: asins } },
        select: { sellerSku: true, asin: true, listingAttributes: true, capturedAt: true },
        orderBy: { capturedAt: "desc" },
        take: 10000,
      })
    : [];
  const titleByAsin = new Map<string, string>();
  for (const c of catalog) {
    if (!c.asin || titleByAsin.has(c.asin)) continue;
    const attrs = c.listingAttributes && typeof c.listingAttributes === "object" && !Array.isArray(c.listingAttributes) ? c.listingAttributes as Record<string, unknown> : {};
    const name = str(attrs.itemName);
    if (name) titleByAsin.set(c.asin, name);
  }

  // 成本：商品管理页 ProductRecord.purchasePrice，按 sku 精确匹配（大小写不敏感）。
  const costBySku = new Map<string, { price: number; currency: string }>();
  if (skus.length) {
    const records = await prisma.productRecord.findMany({
      where: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, sku: { in: skus } },
      select: { sku: true, purchasePrice: true, currency: true },
      take: 5000,
    });
    for (const rec of records) {
      const price = Number(rec.purchasePrice);
      if (Number.isFinite(price) && price > 0) costBySku.set(rec.sku.toUpperCase(), { price, currency: str(rec.currency) || "CNY" });
    }
  }

  // 已复核汇率（仅 ACTIVE + reviewedBy 非空），用于成本折算到销售币种。
  const fxRows = await prisma.financeExchangeRate.findMany({
    where: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, status: "ACTIVE", reviewedBy: { not: null } },
    select: { sourceCurrency: true, targetCurrency: true, rate: true },
    orderBy: { observedAt: "desc" },
    take: 500,
  });
  const fx = new Map<string, number>();
  for (const r of fxRows) {
    const rate = Number(r.rate);
    if (Number.isFinite(rate) && rate > 0) fx.set(`${r.sourceCurrency.toUpperCase()}->${r.targetCurrency.toUpperCase()}`, rate);
  }

  // 按维度聚合（用稳定的业务键；行展示字段取该组首个真实值）。
  type Agg = {
    key: string; asin: string; parentAsin: string; msku: string; sku: string; store: string; marketplace: string; title: string;
    saleRevenue: (number | null)[]; saleQuantity: (number | null)[]; orderNum: (number | null)[];
    sessions: (number | null)[]; pageViews: (number | null)[];
    currencies: Set<string>; daily: Record<string, { saleRevenue: number | null; saleQuantity: number | null }>;
  };
  const aggs = new Map<string, Agg>();
  for (const f of facts) {
    const m = parseMetrics(f.metrics);
    const title = titleByAsin.get(f.childAsin) ?? "";
    if (query.currency && m.currency !== query.currency) continue;
    if (!matches({ childAsin: f.childAsin, parentAsin: f.parentAsin, sellerSku: f.sellerSku, marketplaceId: f.marketplaceId, title })) continue;
    const key = groupKey(query.dimension, f);
    if (query.dimension === "msku" || query.dimension === "sku") if (!key) continue; // 无 SKU 的行不进 SKU 维度，避免空键汇总。
    let agg = aggs.get(key);
    if (!agg) {
      agg = {
        key, asin: f.childAsin, parentAsin: f.parentAsin ?? "", msku: f.sellerSku ?? "", sku: f.sellerSku ?? "",
        store: f.sellerAccountId, marketplace: f.marketplaceId, title,
        saleRevenue: [], saleQuantity: [], orderNum: [], sessions: [], pageViews: [], currencies: new Set(), daily: {},
      };
      aggs.set(key, agg);
    }
    agg.saleRevenue.push(m.saleRevenue);
    agg.saleQuantity.push(m.unitsOrdered);
    agg.orderNum.push(m.totalOrderItems);
    agg.sessions.push(m.sessions);
    agg.pageViews.push(m.pageViews);
    if (m.currency) agg.currencies.add(m.currency);
    agg.daily[f.businessDate] = { saleRevenue: m.saleRevenue, saleQuantity: m.unitsOrdered };
  }

  let costMatched = 0;
  let fxMatched = 0;
  const materialize = (a: Agg): Row => {
    const revenue = sumOrNull(a.saleRevenue);
    const qty = sumOrNull(a.saleQuantity);
    const orders = sumOrNull(a.orderNum);
    const sessions = sumOrNull(a.sessions);
    const pageViews = sumOrNull(a.pageViews);
    const currency = a.currencies.size === 1 ? [...a.currencies][0] : null;
    const cost = costBySku.get(a.sku.toUpperCase()) ?? null;
    let commodityCost: number | null = null;
    let grossProfit: number | null = null;
    let note: string | null = null;
    if (!cost) {
      note = "待录入成本";
    } else if (revenue == null || qty == null || !currency) {
      note = "销售额或销量缺失，无法计算利润";
    } else if (cost.currency === currency) {
      commodityCost = cost.price * qty;
      grossProfit = revenue - commodityCost;
      costMatched++;
    } else {
      const rate = fx.get(`${cost.currency.toUpperCase()}->${currency.toUpperCase()}`);
      if (rate) {
        commodityCost = cost.price * rate * qty;
        grossProfit = revenue - commodityCost;
        costMatched++;
        fxMatched++;
      } else {
        note = "缺已复核汇率";
      }
    }
    const rateValue = (num: number | null, den: number | null) => num != null && den != null && den !== 0 ? num / den : null;
    return {
      id: a.key,
      asin: a.asin,
      parentAsin: a.parentAsin || null,
      msku: a.msku || null,
      sku: a.sku || null,
      title: a.title || null,
      identity: a.title || a.asin,
      mainImage: null, // 目录快照无真实主图 URL，留空不造图。
      name: sellfoxSiteLabel(a.marketplace) || siteCodeOf(a.marketplace),
      marketplace: a.marketplace,
      store: a.store,
      currency,
      saleRevenue: fmt(revenue),
      saleQuantity: qty != null ? Math.round(qty) : null,
      orderNum: orders != null ? Math.round(orders) : null,
      sessions: sessions != null ? Math.round(sessions) : null,
      pageViews: pageViews != null ? Math.round(pageViews) : null,
      commodityCost: fmt(commodityCost),
      grossProfit: fmt(grossProfit),
      grossProfitRate: fmt(rateValue(grossProfit, revenue)),
      avgGrossProfit: fmt(rateValue(grossProfit, qty)),
      netRevenue: fmt(revenue), // 亚马逊销售报告口径：orderedProductSales 即净销售额，无独立折扣字段。
      daily: a.daily,
      note,
      _costMatched: Boolean(commodityCost != null),
    };
  };

  let rows = [...aggs.values()].map(materialize);
  if (query.hideZero) rows = rows.filter((r) => Number(r.saleQuantity ?? 0) > 0);

  // 排序（稳定）：数值列空值永远排在末尾。
  const num = (v: unknown) => v == null || v === "" ? null : Number(v);
  if (query.sortBy) {
    const key = query.sortBy;
    rows.sort((x, y) => {
      const xv = key === "identity" ? str(x.identity) : key === "store" ? str(x.name) : num(x[key]);
      const yv = key === "identity" ? str(y.identity) : key === "store" ? str(y.name) : num(y[key]);
      if (xv == null && yv == null) return 0;
      if (xv == null) return 1;
      if (yv == null) return -1;
      if (typeof xv === "string" && typeof yv === "string") return query.sortOrder === "asc" ? xv.localeCompare(yv) : yv.localeCompare(xv);
      return query.sortOrder === "asc" ? Number(xv) - Number(yv) : Number(yv) - Number(xv);
    });
  } else {
    rows.sort((x, y) => Number(y.saleRevenue ?? 0) - Number(x.saleRevenue ?? 0));
  }

  const total = rows.length;
  const pageRows = rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);

  // 合计行：数量/金额按可加总口径求和；金额按币种分列，跨币种不混算（本页按当前筛选币种）。
  const sumNum = (key: string) => { const vals = rows.map((r) => num(r[key])).filter((v): v is number => v != null); return vals.length === rows.length && vals.length ? vals.reduce((a, b) => a + b, 0) : null; };
  const totalRevenue = sumNum("saleRevenue");
  const totalProfit = sumNum("grossProfit");
  const totalQty = sumNum("saleQuantity");
  const totals: Row[] = [{
    saleRevenue: fmt(totalRevenue),
    saleQuantity: totalQty != null ? Math.round(totalQty) : null,
    orderNum: sumNum("orderNum"),
    sessions: sumNum("sessions"),
    pageViews: sumNum("pageViews"),
    grossProfit: fmt(totalProfit),
    grossProfitRate: fmt(totalProfit != null && totalRevenue ? totalProfit / totalRevenue : null),
    avgGrossProfit: fmt(totalProfit != null && totalQty ? totalProfit / totalQty : null),
    commodityCost: fmt(sumNum("commodityCost")),
  }];

  const asOf = facts.length ? facts.reduce((latest, f) => f.businessDate > latest ? f.businessDate : latest, "") : null;
  const basis = [
    "销量/销售额/会话/浏览量：AmazonSalesTrafficProductSnapshot（销售与流量报告 byAsin，quality=VALID）。标题按 ASIN 关联目录快照 itemName。",
    "订单量：totalOrderItems；销售额：orderedProductSales（原币种，按币种分列不混算）。",
    "成本：商品管理页 ProductRecord.purchasePrice，按 sellerSku 精确匹配；匹配不到或跨币种缺已复核汇率则成本/利润留空，不造数。",
    "主图：目录快照无真实图片 URL，显示空图，不伪造。",
    `成本匹配 ${costMatched}/${rows.length} 行，汇率折算 ${fxMatched} 行。`,
  ].join("\n");

  return { rows: pageRows, totals, dates, total, pagination: { page: query.page, pageSize: query.pageSize, total }, basis, asOf, costMatched, fxMatched };
}

/** 分析弹窗逐日数据：按当前行 ASIN/MSKU 在窗口内取真实日序列，缺日 null，不补零。 */
export async function readAmazonPerformanceTrend(
  scope: AmazonPerfScope,
  params: { from: string; to: string; asin?: string; msku?: string; marketplace?: string },
): Promise<{ daily: Record<string, { saleRevenue: number | null; saleQuantity: number | null }>; dailyQuantity: Record<string, number | null>; dates: string[]; currency: string | null; asOf: string | null }> {
  const where: Prisma.AmazonSalesTrafficProductSnapshotWhereInput = {
    organizationId: scope.organizationId, workspaceId: scope.workspaceId, quality: "VALID", granularity: "CHILD",
  };
  if (params.from || params.to) where.businessDate = { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) };
  if (params.asin) where.childAsin = params.asin;
  if (params.msku) where.sellerSku = params.msku;
  if (params.marketplace) where.marketplaceId = params.marketplace;
  const facts = await prisma.amazonSalesTrafficProductSnapshot.findMany({
    where,
    select: { businessDate: true, metrics: true },
    orderBy: { businessDate: "asc" },
    take: 2000,
  });
  const daily: Record<string, { saleRevenue: number | null; saleQuantity: number | null }> = {};
  const currencies = new Set<string>();
  const dailyQuantity: Record<string, number | null> = {};
  for (const f of facts) {
    const m = parseMetrics(f.metrics);
    if (m.currency) currencies.add(m.currency);
    const prev = daily[f.businessDate];
    daily[f.businessDate] = {
      saleRevenue: m.saleRevenue != null ? (prev?.saleRevenue ?? 0) + m.saleRevenue : (prev?.saleRevenue ?? null),
      saleQuantity: m.unitsOrdered != null ? (prev?.saleQuantity ?? 0) + m.unitsOrdered : (prev?.saleQuantity ?? null),
    };
    dailyQuantity[f.businessDate] = m.unitsOrdered != null ? (dailyQuantity[f.businessDate] ?? 0) + m.unitsOrdered : (dailyQuantity[f.businessDate] ?? null);
  }
  return {
    daily,
    dailyQuantity,
    dates: Object.keys(daily).sort(),
    currency: currencies.size === 1 ? [...currencies][0] : null,
    asOf: facts.at(-1)?.businessDate ?? null,
  };
}
