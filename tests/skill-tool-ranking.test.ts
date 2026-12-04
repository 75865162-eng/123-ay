import test from "node:test";
import assert from "node:assert/strict";
import { rankSkillTools } from "@/lib/skill-engine/mcp-data-fetcher";

type Tool = { name: string; remoteName?: string; provider?: string };

test("命中声明的规范名/运行时名/remoteName 的工具进入 primary", () => {
  const tools: Tool[] = [
    { name: "sellersprite__asin.list", remoteName: "asin.list", provider: "sellersprite" }, // canonical=market_find_products
    { name: "xiyou__search_products", remoteName: "search_products", provider: "xiyou" },
    { name: "erp__ads_list_entities", remoteName: "ads_list_entities", provider: "erp" },
    { name: "xiyou__get_asin_info", remoteName: "get_asin_info", provider: "xiyou" },
  ];
  // niche-finder 声明 market_find_products → sellersprite__asin.list 经 canonical 命中
  const r1 = rankSkillTools(tools, ["market_find_products"]);
  assert.deepEqual(r1.primary.map((t) => t.name), ["sellersprite__asin.list"]);
  assert.equal(r1.fallback.length, 3);

  // 广告技能声明 ads_list_entities → remoteName 直接命中
  const r2 = rankSkillTools(tools, ["ads_list_entities"]);
  assert.deepEqual(r2.primary.map((t) => t.name), ["erp__ads_list_entities"]);

  // 声明 xiyou 运行时名本身也命中
  const r3 = rankSkillTools(tools, ["xiyou__get_asin_info"]);
  assert.deepEqual(r3.primary.map((t) => t.name), ["xiyou__get_asin_info"]);
});

test("无声明或空声明时全部作为 fallback，不改变既有取数能力", () => {
  const tools: Tool[] = [
    { name: "a", remoteName: "a" },
    { name: "b", remoteName: "b" },
  ];
  for (const declared of [undefined, []]) {
    const r = rankSkillTools(tools, declared);
    assert.equal(r.primary.length, 0);
    assert.deepEqual(r.fallback.map((t) => t.name), ["a", "b"]);
  }
});

test("点号/下划线/大小写差异归一化后仍命中", () => {
  const tools: Tool[] = [{ name: "sellersprite__category_top_list", remoteName: "category_top_list" }];
  const r = rankSkillTools(tools, ["market_scan_node"]); // canonical(category_top_list)=market_scan_node
  // 运行时名 category_top_list → canonical 命中 market_scan_node
  assert.deepEqual(r.primary.map((t) => t.name), ["sellersprite__category_top_list"]);
});

test("primary 与 fallback 无重叠且合起来等于输入全集", () => {
  const tools: Tool[] = [
    { name: "sellersprite__asin.list", remoteName: "asin.list" },
    { name: "xiyou__get_keyword_info", remoteName: "get_keyword_info" },
    { name: "erp__ads_list_entities", remoteName: "ads_list_entities" },
  ];
  const r = rankSkillTools(tools, ["market_find_products", "ads_list_entities"]);
  const all = [...r.primary, ...r.fallback].map((t) => t.name).sort();
  assert.deepEqual(all, tools.map((t) => t.name).sort());
  assert.ok(!r.primary.some((p) => r.fallback.some((f) => f.name === p.name)));
});
