import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8");

const reader = "src/lib/amazon/performance-read.ts";
const ui = "src/components/sellfox/replica/replica-workbench.tsx";

test("亚马逊销售利润以销售与流量报告 byASIN 为底座，质量过滤 VALID", () => {
  const source = read(reader);
  assert.ok(/amazonSalesTrafficProductSnapshot/.test(source), "必须读取商品日事实表");
  assert.ok(/quality: "VALID"/.test(source), "必须只取 VALID 快照");
  assert.ok(/granularity: "CHILD"/.test(source), "必须按子体粒度");
});

test("成本只取商品管理页 ProductRecord.purchasePrice，按 sellerSku 精确匹配", () => {
  const source = read(reader);
  assert.ok(/productRecord\.findMany/.test(source), "成本必须来自 ProductRecord（商品管理页）");
  assert.ok(/purchasePrice/.test(source), "必须使用采购价字段");
  assert.ok(/sellerSku/.test(source), "必须按 SKU 关联");
  assert.ok(!/SellfoxProductDailySnapshot/.test(source), "成本不得取赛狐快照");
  assert.ok(!/sellfoxProductDaily/.test(source), "成本不得取赛狐日表");
});

test("缺成本/缺汇率/跨币种一律留空，绝不补零或臆造汇率", () => {
  const source = read(reader);
  assert.ok(/note = "待录入成本"/.test(source), "匹配不到成本要标注待录入");
  assert.ok(/note = "缺已复核汇率"/.test(source), "跨币种缺汇率要标注");
  assert.ok(/reviewedBy: \{ not: null \}/.test(source), "只使用已复核汇率");
  assert.ok(/status: "ACTIVE"/.test(source), "只使用 ACTIVE 汇率");
  assert.ok(/commodityCost: fmt\(commodityCost\)/.test(source), "成本按可空字符串输出");
  assert.ok(/grossProfit: fmt\(grossProfit\)/.test(source), "利润按可空字符串输出");
});

test("金额按原币种分列，不跨币种相加", () => {
  const source = read(reader);
  assert.ok(/currencies\.size === 1/.test(source), "单行只在该行单一币种时展示金额");
  assert.ok(/不跨币种/.test(source), "口径说明必须声明不跨币种相加");
  assert.ok(/orderedProductSales/.test(source), "销售额取 orderedProductSales");
  assert.ok(/titleByAsin/.test(source), "标题按 ASIN 关联目录");
});

test("逐日分析接口按行 ASIN/MSKU 单取，缺日不补零", () => {
  const route = read("src/app/api/amazon/performance/trend/route.ts");
  const source = read(reader);
  assert.ok(/requireAmazonReadSession/.test(route), "趋势接口必须鉴权");
  assert.ok(/asin: p.get|asin: params/.test(route), "必须支持按 ASIN 取");
  assert.ok(/readAmazonPerformanceTrend/.test(route), "必须走真实逐日读取");
  assert.ok(/dailyQuantity/.test(source), "必须返回销量逐日序列");
  assert.ok(/dates: Object\.keys\(daily\)/.test(source), "日期由真实数据生成");
});

test("导出端点鉴权且按可见列导出全部结果", () => {
  const route = read("src/app/api/amazon/performance/export/route.ts");
  assert.ok(/requireAmazonReadSession/.test(route), "导出必须鉴权");
  assert.ok(/pageSize: 500/.test(route), "导出必须放大分页取全量");
  assert.ok(/getAll\("column"\)/.test(route), "按可见列导出");
});

test("页面注册进亚马逊一级菜单但不进赛狐导航", () => {
  const nav = read("src/components/app-shell/business-navigation.ts");
  assert.ok(/href: "\/amazon\/performance"/.test(nav), "左侧菜单要有入口");
  const config = read("src/lib/amazon/performance-page.ts");
  assert.ok(/showSellfoxTabs: false/.test(config), "亚马逊页不显示赛狐 tab");
  const pages = read("src/lib/sellfox/replica-pages.ts");
  assert.ok(!/amazonPerformancePage/.test(pages), "亚马逊页不得加入 replicaPages 数组污染赛狐导航");
});

test("赛狐页零回归：dataSource 缺省时全部回落赛狐端点与文案", () => {
  const source = read(ui);
  assert.ok(/const ds = page\.dataSource \?\? \{\}/.test(source), "缺省空配置");
  assert.ok(source.includes('ds.fxEndpoint ?? "/api/sellfox/fx-rates"'), "汇率默认赛狐端点");
  assert.ok(source.includes('ds.trendEndpoint ?? "/api/sellfox/performance/trend"'), "趋势默认赛狐端点");
  assert.ok(source.includes('ds.filePrefix ?? "sellfox"'), "文件名默认 sellfox");
  assert.ok(/ds\.showSellfoxTabs === false \? null/.test(source), "赛狐页仍显示 tab");
});
