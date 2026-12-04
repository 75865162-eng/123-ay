import type { CallRecord } from "./types";

/**
 * 从已持久化的 MCP 原始响应中提取结构化竞品明细，直接渲染成表格。
 *
 * 设计原则（与多宝鱼赛道报告对齐）：
 * - 数字必须来自 API 响应本身，绝不经过 AI 转述、绝不外推；
 * - 缺失值保留 null，不补 0、不编造；
 * - 每一组明细都带 evidenceId，可回溯到原始调用；
 * - 只认已知工具的已知字段路径，结构不符返回空，不猜测。
 */

export interface CompetitorRow {
  asin: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  monthlySales: number | null;
  monthlyRevenue: number | null;
  ratings: number | null;
  stars: number | null;
  fba: number | null;
  title: string | null;
}

export interface KeywordRow {
  keyword: string | null;
  weeklySearchVolume: number | null;
  searchFrequencyRank: number | null;
  competitiveDifficulty: number | null;
  costPerClick: number | null;
}

export interface MarketData {
  competitors: { source: string; evidenceId: string; tool: string; rows: CompetitorRow[] }[];
  keywords: { source: string; evidenceId: string; tool: string; rows: KeywordRow[] }[];
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/[$,\s]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** 从 JSON-RPC 响应里取出 structuredContent（与 ai-agent 的 unwrap 语义一致）。 */
function structuredContent(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const result = (raw as Record<string, unknown>).result;
  if (!result || typeof result !== "object") return null;
  const sc = (result as Record<string, unknown>).structuredContent;
  return sc && typeof sc === "object" ? (sc as Record<string, unknown>) : null;
}

function parseAsinList(sc: Record<string, unknown>): CompetitorRow[] {
  const items = sc.items;
  if (!Array.isArray(items)) return [];
  return items.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item) => ({
    asin: str(item.asin),
    brand: str(item.brand),
    price: num(item.price ?? item.primePrice ?? item.averagePrice),
    currency: str(item.currency),
    monthlySales: num(item.monthlySales ?? item.amzSales),
    monthlyRevenue: num(item.monthlyRevenue),
    ratings: num(item.reviewCount ?? item.ratings),
    stars: num(item.rating),
    fba: num(item.fba),
    title: str(item.title),
  }));
}

function parseXiyouProducts(sc: Record<string, unknown>): CompetitorRow[] {
  const data = sc.data;
  if (!data || typeof data !== "object") return [];
  const list = (data as Record<string, unknown>).list;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item) => {
    const sales = item.sales;
    const salesValue = sales && typeof sales === "object" ? (sales as Record<string, unknown>).value : null;
    const revenue = item.salesRevenue;
    const revenueValue = revenue && typeof revenue === "object" ? (revenue as Record<string, unknown>).value : null;
    const priceDist = item.priceDistribution;
    const priceValue = priceDist && typeof priceDist === "object" ? (priceDist as Record<string, unknown>).value : null;
    return {
      // 西柚无单 ASIN 现价，primaryAsin 为该商品主 ASIN；价格取 priceDistribution.value（均价）
      asin: str(item.asin ?? item.primaryAsin),
      brand: str(item.brand),
      price: num(item.price ?? priceValue),
      currency: str(item.currency ?? "USD"),
      monthlySales: num(salesValue),
      monthlyRevenue: num(revenueValue),
      ratings: num(item.ratings),
      stars: num(item.stars),
      fba: null,
      title: str(item.title),
    };
  });
}

function parseKeywordInfo(sc: Record<string, unknown>): KeywordRow[] {
  // 三种真实结构：西柚 data.list / 卖家精灵 items / 直接 list
  const data = sc.data && typeof sc.data === "object" ? (sc.data as Record<string, unknown>) : sc;
  const list = Array.isArray(data.list) ? data.list : Array.isArray(sc.items) ? sc.items : Array.isArray(sc.list) ? sc.list : [data];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter((item) => item.resultStatus === undefined || item.resultStatus === "success")
    .map((item) => {
      // 西柚把搜索量/排名放在 abaReport 里，CPC 放在 costPerClick.value 里
      const aba = item.abaReport && typeof item.abaReport === "object" ? (item.abaReport as Record<string, unknown>) : null;
      const cpcObj = item.costPerClick && typeof item.costPerClick === "object" ? (item.costPerClick as Record<string, unknown>) : null;
      const keyword = str(item.keyword ?? item.searchTerm);
      const weeklySearchVolume = num(item.weeklySearchVolume ?? item.searchVolume ?? aba?.weeklySearchVolume);
      const searchFrequencyRank = num(item.searchFrequencyRank ?? item.weeklySearchRank ?? aba?.searchFrequencyRank);
      const competitiveDifficulty = num(item.competitiveDifficulty);
      const costPerClick = num(item.costPerClick ?? item.cpc ?? item.exactPpc ?? cpcObj?.value);
      return { keyword, weeklySearchVolume, searchFrequencyRank, competitiveDifficulty, costPerClick };
    })
    .filter((row): row is KeywordRow => row.keyword !== null && (row.weeklySearchVolume !== null || row.costPerClick !== null || row.competitiveDifficulty !== null));
}

/** 从 run.calls 的 rawResponse 提取竞品与关键词明细，仅处理成功调用。 */
export function extractMarketData(calls: CallRecord[]): MarketData {
  const competitors: MarketData["competitors"] = [];
  const keywords: MarketData["keywords"] = [];
  for (const call of calls) {
    if (call.status !== "SUCCEEDED") continue;
    const sc = structuredContent(call.rawResponse);
    if (!sc) continue;
    const tool = call.tool ?? "";
    const source = call.provider ?? "";
    const evidenceId = call.id;
    if (tool.endsWith("asin_list") || tool.endsWith("asin.list")) {
      const rows = parseAsinList(sc);
      if (rows.length) competitors.push({ source, evidenceId, tool, rows });
    } else if (tool.endsWith("search_products")) {
      const rows = parseXiyouProducts(sc);
      if (rows.length) competitors.push({ source, evidenceId, tool, rows });
    } else if (tool.endsWith("get_keyword_info") || tool.endsWith("keyword_batch_info")) {
      const rows = parseKeywordInfo(sc);
      if (rows.length) keywords.push({ source, evidenceId, tool, rows });
    }
  }
  return { competitors, keywords };
}
