import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8");

test("销售利润列表不再随行返回逐日序列（消除服务端峰值内存）", () => {
  const source = read("src/lib/sellfox/workbench-read.ts");
  assert.ok(!/await attachPerformanceDaily\(/.test(source), "loadWorkbench 不得再为每行挂日序列");
  assert.ok(/按需单取/.test(source), "需保留按需取数的说明");
});

test("逐日接口存在且按当前行成员取真实快照", () => {
  const route = read("src/app/api/sellfox/performance/trend/route.ts");
  assert.ok(/requireApiPermission\("sellfox", "view"/.test(route), "必须鉴权");
  assert.ok(/workspaceScopeFromRequest\(request\)/.test(route), "必须带工作区作用域");
  assert.ok(/sellfoxBrowseStoreIds\(/.test(route), "必须校验店铺授权");
  assert.ok(/attachPerformanceDaily\(\[row\]/.test(route), "必须按单行取数");
  assert.ok(/MAX_DAYS = 366/.test(route), "必须有窗口上限");
  assert.ok(/SAFE_SKU/.test(route), "必须校验 MSKU 成员格式");
});

test("分析弹窗打开时才请求逐日接口，关闭会中止请求", () => {
  const ui = read("src/components/sellfox/replica/replica-workbench.tsx");
  assert.ok(/\/api\/sellfox\/performance\/trend\?/.test(ui), "点击分析后按需取数");
  assert.ok(/trendAbort\.current\?\.abort\(\)/.test(ui), "关闭时中止未完成请求");
  assert.ok(/onTrend=\{openTrend\}/.test(ui), "表格分析按钮使用按需打开函数");
});

test("赛狐顶部导航禁用 RSC 预取，避免首屏并发压垮服务端", () => {
  const nav = read("src/components/sellfox/sellfox-nav.tsx");
  assert.ok(/PrefetchLink/.test(nav), "顶部导航必须使用禁用预取的 Link 封装");
  assert.ok(!/<Link[\s>]/.test(nav), "不得直接使用默认预取的 next/link");
});

test("概览接口用数据库 groupBy 替代 Prisma distinct，避免十万级行进 Node", () => {
  const route = read("src/app/api/sellfox/overview/route.ts");
  assert.ok(/sellfoxFbaInventorySnapshot\.groupBy/.test(route), "库存覆盖店铺必须数据库侧聚合");
  assert.ok(/sellfoxSalesDailySnapshot\.groupBy/.test(route), "销量覆盖店铺必须数据库侧聚合");
  assert.ok(!/distinct: \["storeId"\]/.test(route), "不得再用 findMany distinct 拉全表");
});
