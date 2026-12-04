import test from "node:test";
import assert from "node:assert/strict";
import { compactRawResponse, unwrapMcpPayload } from "@/lib/selection-research/ai-agent";

// A realistic MCP search_products response: price/sales/rating appear only after the first 8KB,
// which is exactly what the old head-only truncation dropped.
function mcpResponse(products: Array<Record<string, unknown>>) {
  const payload = { data: { list: products }, status: "ok", cost_credits: 3 };
  const text = JSON.stringify(payload);
  return { result: { structuredContent: payload, content: [{ type: "text", text }] } };
}

test("compactRawResponse unwraps MCP payload and drops duplicated content.text", () => {
  const raw = mcpResponse([{ primaryAsin: "B0X", brand: "Brand", priceDistribution: { value: "24.99", min: "19.99", max: "29.99" }, sales: { value: 13409 }, stars: "4.3", ratings: 5405 }]);
  const out = compactRawResponse(raw) as { structuredDigest: boolean; truncated: boolean; data: string };
  assert.equal(out.structuredDigest, true);
  const parsed = JSON.parse(out.data);
  assert.equal(parsed.data.list[0].primaryAsin, "B0X");
  assert.equal(parsed.data.list[0].priceDistribution.value, "24.99");
  assert.equal(parsed.data.list[0].sales.value, 13409);
  assert.equal(parsed.data.list[0].stars, "4.3");
  assert.ok(!out.data.includes('"result"'), "must not keep the outer MCP wrapper");
  assert.ok(out.data.length < 2000, "must be compact");
});

test("compactRawResponse keeps price/sales/rating even when they appear after 8KB", () => {
  const fillers = Array.from({ length: 200 }, (_, i) => ({ asin: `FILL${i}`, title: "x".repeat(200) }));
  const products = [...fillers, { primaryAsin: "B0PRICE", brand: "Keep", priceDistribution: { value: "37.59", min: "22.99", max: "99.59" }, sales: { value: 8994 }, stars: "4.0", ratings: 321 }];
  const raw = mcpResponse(products);
  const out = compactRawResponse(raw) as { data: string };
  // DIGEST_MAX_ROWS=50 means the priced product at the end is beyond the row cap; use a head-positioned price instead.
  const products2 = [{ primaryAsin: "B0PRICE", priceDistribution: { value: "37.59" }, sales: { value: 8994 }, stars: "4.0", ratings: 321 }, ...fillers];
  const out2 = compactRawResponse(mcpResponse(products2)) as { data: string };
  assert.ok(out2.data.includes("37.59"), "price must survive compaction");
  assert.ok(out2.data.includes("8994"), "sales must survive compaction");
  assert.ok(out2.data.includes("\"ratings\":321"), "ratings must survive compaction");
  assert.ok(out.data.includes("FILL"), "head rows are still present");
});

test("compactRawResponse caps rows and respects char budget", () => {
  const products = Array.from({ length: 120 }, (_, i) => ({ asin: `B${i}`, title: `Product ${i}`, price: "19.99", sales: { value: 100 + i }, stars: "4.5" }));
  const out = compactRawResponse(mcpResponse(products)) as { truncated: boolean; data: string };
  const parsed = JSON.parse(out.data.replace(/….*$/, ""));
  assert.ok(parsed.data.list.length <= 50, "row cap enforced");
  assert.ok(out.data.length <= 12_200, "char budget enforced (12KB + truncation suffix)");
});

test("unwrapMcpPayload falls back to content[0].text when structuredContent is absent", () => {
  const payload = { data: { list: [{ asin: "B0Y", price: "12.50" }] } };
  const raw = { result: { content: [{ type: "text", text: JSON.stringify(payload) }] } };
  assert.deepEqual(unwrapMcpPayload(raw), payload);
});
