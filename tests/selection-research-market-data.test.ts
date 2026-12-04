import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMarketData } from "@/lib/selection-research/market-data";
import type { CallRecord } from "@/lib/selection-research/types";

function makeCall(overrides: Partial<CallRecord>): CallRecord {
  return {
    id: "call-1", projectId: "p", stage: 2, skill: "s", service: "sellersprite", provider: "sellersprite",
    tool: "sellersprite__asin_list", arguments: {}, requestedAt: "", status: "SUCCEEDED",
    paid: true, reservedUnits: 1, billing: "CONFIRMED", retryCount: 0, rawResponse: undefined,
    inputSchema: {}, ...overrides,
  } as CallRecord;
}

const asinListResponse = {
  id: "1", jsonrpc: "2.0",
  result: { structuredContent: {
    page: { size: 2 }, billing: { chargedUnits: 2 },
    items: [
      { asin: "B0GWFCNT9S", brand: "Pocket Hose", price: 89.99, currency: "USD", monthlySales: 179980, monthlyRevenue: 16192010, reviewCount: 5405, rating: 4.3, fba: 8.62, title: "Pocket Hose 75 FT" },
      { asin: "B0ABCDEFGH", brand: "GardenPro", price: 24.99, currency: "USD", monthlySales: null, monthlyRevenue: null, reviewCount: 100, rating: 4.7, fba: null, title: "Garden Hose Kit" },
    ],
  } },
};

const xiyouResponse = {
  id: "2", jsonrpc: "2.0",
  result: { structuredContent: { data: { total: 1, list: [
    { brand: "Pocket Hose", sales: { value: 13409 }, stars: "4.3", ratings: 5405, title: "Pocket Hose Ballistic 50 FT" },
  ] }, status: "ok", cost_credits: 1 } },
};

const keywordResponse = {
  id: "3", jsonrpc: "2.0",
  result: { structuredContent: { data: { list: [
    { keyword: "expandable garden hose", weeklySearchVolume: 5151, searchFrequencyRank: 43166, competitiveDifficulty: 57, costPerClick: 2.86 },
  ] } } },
};

test("asin_list 解析为竞品明细，保留真实数字与缺失 null", () => {
  const data = extractMarketData([makeCall({ rawResponse: asinListResponse })]);
  assert.equal(data.competitors.length, 1);
  const rows = data.competitors[0].rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].asin, "B0GWFCNT9S");
  assert.equal(rows[0].price, 89.99);
  assert.equal(rows[0].monthlySales, 179980);
  assert.equal(rows[0].ratings, 5405);
  assert.equal(rows[0].stars, 4.3);
  assert.equal(rows[0].fba, 8.62);
  // 缺失字段保留 null，不补 0
  assert.equal(rows[1].monthlySales, null);
  assert.equal(rows[1].fba, null);
});

test("xiyou search_products 解析 sales.value 与 ratings", () => {
  const data = extractMarketData([makeCall({ tool: "xiyou__search_products", provider: "xiyou", service: "xiyou", rawResponse: xiyouResponse })]);
  assert.equal(data.competitors.length, 1);
  const row = data.competitors[0].rows[0];
  assert.equal(row.monthlySales, 13409);
  assert.equal(row.ratings, 5405);
  assert.equal(row.stars, 4.3);
  assert.equal(row.brand, "Pocket Hose");
});

test("关键词指标解析", () => {
  const data = extractMarketData([makeCall({ tool: "xiyou__get_keyword_info", provider: "xiyou", service: "xiyou", rawResponse: keywordResponse })]);
  assert.equal(data.keywords.length, 1);
  const row = data.keywords[0].rows[0];
  assert.equal(row.keyword, "expandable garden hose");
  assert.equal(row.weeklySearchVolume, 5151);
  assert.equal(row.searchFrequencyRank, 43166);
  assert.equal(row.competitiveDifficulty, 57);
  assert.equal(row.costPerClick, 2.86);
});

test("失败调用与无 structuredContent 的响应被跳过", () => {
  const failed = makeCall({ status: "FAILED", rawResponse: asinListResponse });
  const noData = makeCall({ rawResponse: { result: { content: [{ text: "x" }] } } });
  const data = extractMarketData([failed, noData]);
  assert.equal(data.competitors.length, 0);
  assert.equal(data.keywords.length, 0);
});

test("价格字符串含 $ 和逗号时正常解析，空值不补 0", () => {
  const resp = { result: { structuredContent: { items: [
    { asin: "X1", price: "$1,299.00", currency: "USD", title: "T" },
    { asin: "X2", price: "", currency: "USD", title: "T2" },
  ] } } };
  const data = extractMarketData([makeCall({ rawResponse: resp })]);
  assert.equal(data.competitors[0].rows[0].price, 1299);
  assert.equal(data.competitors[0].rows[1].price, null);
});
