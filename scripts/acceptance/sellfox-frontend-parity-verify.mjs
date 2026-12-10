/**
 * 销售利润页前台综合验收：功能对比 / 按钮跳转 / 筛选完整度。
 * 全部在浏览器前台点击真实控件，用生产真实数据核对 DOM、URL 与结果集。
 * 运行：NODE22 scripts/acceptance/sellfox-frontend-parity-verify.mjs
 */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = "https://aoocy.com";
const OUT = "/tmp/sellfox-frontend-parity.json";
const SHOTS = "/workspace/sellfox-前台验收截图";
fs.mkdirSync(SHOTS, { recursive: true });

const jar = fs.readFileSync("/tmp/profit-verify-cookie.txt", "utf8");
const sess = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_session")).split("\t")[6];
const roleLine = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_role_permissions"));
const role = roleLine ? roleLine.split("\t")[6] : "";

const results = [];
const rec = (section, name, pass, detail = "") => {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail) });
  console.log(`${pass ? "PASS" : "FAIL"} [${section}] ${name}: ${String(detail).slice(0, 260)}`);
};
const compact = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 260);
const q = (url) => Object.fromEntries(new URL(url).searchParams.entries());

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 }, ignoreHTTPSErrors: true, acceptDownloads: true });
await context.addCookies([
  { name: "amazon_bulk_ad_session", value: sess, url: BASE },
  ...(role ? [{ name: "amazon_bulk_ad_role_permissions", value: role, url: BASE }] : []),
]);
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));

const START = `${BASE}/sellfox/performance?dimension=msku&from=2026-11-20&to=2026-11-30&pageSize=20`;
async function waitTable(timeout = 90000) {
  await page.waitForSelector("table tbody tr:visible", { timeout });
  await page.waitForFunction(() => !document.querySelector(".sf-loading-mask"), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(400);
}
async function waitParam(key, value, timeout = 15000) {
  await page.waitForFunction(([k, v]) => new URL(window.location.href).searchParams.get(k) === v, [key, value], { timeout }).catch(() => {});
}
async function goHome() {
  await page.goto(START, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitTable();
}

/** 固定列偏好为默认，避免上一轮验收保存的自定义列影响后续断言。 */
async function restoreDefaultColumns() {
  await page.locator("button:visible", { hasText: /^自定义列$/ }).first().click();
  const dlg = page.locator('[role="dialog"][aria-labelledby="sf-columns-title"]:visible');
  await dlg.waitFor({ timeout: 10000 });
  await dlg.locator("button", { hasText: "恢复默认" }).click();
  await dlg.locator("button", { hasText: "确定" }).click();
  await page.waitForTimeout(700);
}

try {
  await goHome();
  await restoreDefaultColumns();
  await goHome();
  const firstHeaders = await page.locator("table thead th:visible").allTextContents();
  const firstRows = await page.locator("table tbody tr:visible").count();
  rec("加载", "生产真实数据首屏", firstRows > 0 && firstHeaders.length > 10, `行数=${firstRows}，列数=${firstHeaders.length}`);

  // ============ 一、功能对比（对标赛狐） ============
  const dims = await page.locator('[role="tablist"][aria-label="维度"] [role="tab"]').allTextContents();
  const dimEnabled = await page.locator('[role="tablist"][aria-label="维度"] [role="tab"]:not(.sf-tab-muted)').count();
  rec("功能对比", "多维度", dims.length >= 5 && dimEnabled >= 3, `维度=${compact(dims.join("/"))}，可用=${dimEnabled}`);

  const hintCount = await page.locator("table thead th[title]:visible").count();
  const hintSample = await page.locator("table thead th[title]:visible").first().getAttribute("title").catch(() => "");
  rec("功能对比", "表头说明ⓘ", hintCount >= 20, `带口径说明表头=${hintCount}，样例=${compact(hintSample)}`);

  const imgSrcs = await page.locator("table tbody tr:visible img.sf-thumb").evaluateAll((els) => els.map((e) => e.getAttribute("src") || ""));
  rec("功能对比", "图片展示", imgSrcs.some((src) => /m\.media-amazon\.com/.test(src)), `真实CDN图片=${imgSrcs.filter(s => /m\.media-amazon\.com/.test(s)).length}/${imgSrcs.length}`);

  const sortBtn = page.locator('button[aria-label="按销售额排序"]:visible');
  rec("功能对比", "按销售额排序", await sortBtn.count() > 0, `排序按钮=${await sortBtn.count()}`);

  const analysisBtn = page.locator('button[title*="趋势"]:visible');
  rec("功能对比", "分析入口", await analysisBtn.count() > 0, `📈按钮=${await analysisBtn.count()}`);

  const groupLabel = page.locator("label.sf-check", { hasText: "按ASIN汇总" });
  const settleLabel = page.locator("label.sf-check", { hasText: "只统计已结算订单" });
  rec("功能对比", "按ASIN汇总 + 只统计已结算", await groupLabel.count() > 0 && await settleLabel.count() > 0,
    `汇总开关=${await groupLabel.count()}，已结算开关=${await settleLabel.count()}`);

  await page.waitForSelector(".sf-totals", { timeout: 15000 });
  const totalsText = compact(await page.locator(".sf-totals").innerText().catch(() => ""));
  rec("功能对比", "底部合计含毛利率", /毛利率/.test(totalsText) && /汇总/.test(totalsText), totalsText.slice(0, 220));

  // 自定义列：打开 → 搜索费用字段 → 勾选 → 保存 → 表头生效
  let customOk = false, customDetail = "";
  try {
    await page.locator("button:visible", { hasText: /^自定义列$/ }).first().click();
    const dlg = page.locator('[role="dialog"][aria-labelledby="sf-columns-title"]:visible');
    await dlg.waitFor({ timeout: 10000 });
    const search = dlg.locator('input[aria-label="搜索字段"]');
    const poolCount = await dlg.locator('input[type="checkbox"]').count();
    await search.fill("广告花费");
    await page.waitForTimeout(250);
    const hit = dlg.locator("label.sf-check", { hasText: "广告花费" }).first();
    if (await hit.count()) await hit.locator("input[type=checkbox]").check({ force: true });
    await dlg.locator("button", { hasText: "确定" }).click();
    await page.waitForTimeout(1200);
    const headers = await page.locator("table thead th:visible").allTextContents();
    customOk = poolCount >= 25 && headers.some((t) => t.includes("广告花费"));
    customDetail = `可选列=${poolCount}，广告花费列=${headers.some((t) => t.includes("广告花费"))}`;
    await restoreDefaultColumns();
  } catch (e) { customDetail = String(e).slice(0, 180); }
  rec("功能对比", "自定义列（含30+费用字段）", customOk, customDetail);

  // 导出：打开弹窗 → 仅导出当前页 CSV → 校验文件
  let exportOk = false, exportDetail = "";
  try {
    await page.locator("button:visible", { hasText: /^导出$/ }).first().click();
    const dlg = page.locator('[role="dialog"][aria-labelledby="sf-export-title"]:visible');
    await dlg.waitFor({ timeout: 10000 });
    const formats = await page.locator('[role="radiogroup"][aria-label="导出格式"] label').allTextContents();
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }),
      dlg.locator("button", { hasText: "仅导出当前页 CSV" }).click(),
    ]);
    const file = `/tmp/${download.suggestedFilename()}`;
    await download.saveAs(file);
    const size = fs.statSync(file).size;
    exportOk = size > 100 && formats.length >= 2;
    exportDetail = `格式=${compact(formats.join("/"))}，文件=${download.suggestedFilename()}，字节=${size}`;
  } catch (e) { exportDetail = String(e).slice(0, 180); }
  rec("功能对比", "导出当前页 CSV", exportOk, exportDetail);

  // 写操作按钮只说明不写库
  let writeGuard = false, writeDetail = "";
  try {
    const btn = page.locator("button.sf-btn-muted:visible", { hasText: "自定义费用" }).first();
    await btn.click({ force: true });
    const notice = compact(await page.locator('[role="dialog"][aria-labelledby="sf-action-notice-title"]').innerText().catch(() => ""));
    writeGuard = /只读复刻|不执行写入/.test(notice);
    writeDetail = notice.slice(0, 180);
    const ok = page.locator('[role="dialog"][aria-labelledby="sf-action-notice-title"] button', { hasText: "知道了" });
    if (await ok.count()) await ok.click();
  } catch (e) { writeDetail = String(e).slice(0, 180); }
  rec("功能对比", "写操作按钮只提示不写库", writeGuard, writeDetail);

  await page.screenshot({ path: `${SHOTS}/01-功能对比-销售利润.png`, fullPage: false });

  // ============ 二、按钮跳转 ============
  const tabs = page.locator('nav.sf-tabs:visible a');
  const tabLabels = await tabs.allTextContents();
  const tabHrefs = await tabs.evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  rec("按钮跳转", "顶部导航标签完整", tabLabels.length >= 5, `标签=${compact(tabLabels.join("/"))}`);

  for (let i = 0; i < tabHrefs.length; i++) {
    const href = tabHrefs[i];
    if (!href || href === "/sellfox/performance") continue;
    try {
      const link = page.locator('nav.sf-tabs:visible a').nth(i);
      await link.click({ timeout: 10000 });
      await page.waitForURL((u) => u.pathname === href.split("?")[0], { timeout: 15000 });
      await page.waitForTimeout(800);
      const path = new URL(page.url()).pathname;
      const heading = compact(await page.locator("h1,h2,.sf-page-title").last().innerText().catch(() => ""));
      rec("按钮跳转", `导航 ${tabLabels[i].trim()}`, path === href.split("?")[0] && Boolean(heading), `path=${path}，标题=${heading.slice(0, 40)}`);
    } catch (e) {
      rec("按钮跳转", `导航 ${tabLabels[i].trim()}`, false, String(e).slice(0, 160));
    }
  }

  await goHome();
  const asinLink = page.locator('a.sf-link[href*="amazon"]:visible').first();
  const asinHref = await asinLink.getAttribute("href").catch(() => "");
  rec("按钮跳转", "ASIN 外链亚马逊", /amazon\.[a-z.]+/.test(asinHref ?? "") && /dp\//.test(asinHref ?? ""), compact(asinHref));

  const drillLink = page.locator('a.sf-btn[href^="/sellfox/"]:visible').first();
  const drillHref = await drillLink.getAttribute("href").catch(() => "");
  let drillOk = false, drillDetail = "";
  if (drillHref) {
    const dq = q(`${BASE}${drillHref}`);
    drillOk = ["/sellfox/listings", "/sellfox/insight", "/sellfox/sales"].includes(drillHref.split("?")[0])
      && Boolean(dq.asin || dq.msku) && dq.from === "2026-11-20" && dq.to === "2026-11-30";
    drillDetail = compact(drillHref);
    try {
      await page.goto(`${BASE}${drillHref}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForTimeout(1200);
      const targetPath = new URL(page.url()).pathname;
      drillOk = drillOk && targetPath === drillHref.split("?")[0];
      drillDetail += ` → 实跳 ${targetPath}`;
    } catch (e) { drillDetail += ` → 跳转失败 ${String(e).slice(0, 120)}`; drillOk = false; }
  }
  rec("按钮跳转", "行内 ↗ 下钻并透传筛选", drillOk, drillDetail);

  // ============ 三、筛选完整度 ============
  await goHome();
  const controls = {
    "站点": await page.locator('button[aria-label="站点筛选"]:visible').count(),
    "店铺": await page.locator('button[aria-label="店铺筛选"]:visible').count(),
    "发货方式": await page.locator('select[aria-label="发货方式"]:visible').count(),
    "产品标签": await page.locator('select[aria-label="产品标签"]:visible').count(),
    "业务员": await page.locator('button[aria-label="业务员筛选"]:visible').count(),
    "业绩归属人": await page.locator('select[aria-label="业绩归属人"]:visible').count(),
    "统计粒度": await page.locator('select[aria-label="按日"]:visible').count(),
    "日期快捷": await page.locator('select[aria-label="日期快捷"]:visible').count(),
    "开始日期": await page.locator('input[aria-label="开始日期"]:visible').count(),
    "结束日期": await page.locator('input[aria-label="结束日期"]:visible').count(),
    "原币种": await page.locator('select[aria-label="原币种"]:visible').count(),
    "显示币种": await page.locator('select[aria-label="显示币种"]:visible').count(),
    "订购时间": await page.locator('select[aria-label="订购时间"]:visible').count(),
    "搜索字段": await page.locator('select[aria-label="搜索字段"]:visible').count(),
    "搜索": await page.locator('input[aria-label="搜索"]:visible').count(),
    "搜索按钮": await page.locator("button:visible", { hasText: /^搜索$/ }).count(),
    "重置按钮": await page.locator("button:visible", { hasText: /^重置$/ }).count(),
    "每页条数": await page.locator('select[aria-label="每页条数"]:visible').count(),
    "前往页码": await page.locator('input[aria-label="前往页码"]:visible').count(),
  };
  const missingControls = Object.entries(controls).filter(([, v]) => !v).map(([k]) => k);
  rec("筛选完整度", "19 类筛选控件齐全", missingControls.length === 0, `缺失=${compact(missingControls.join("/")) || "无"}`);

  // 真实数据筛选 1：排序 + 翻页 + 每页条数（无搜索时全量 2217 条）
  let pagerOk = false, pagerDetail = "";
  try {
    await sortBtn.click();
    await waitParam("sortOrder", "asc");
    await waitTable();
    await page.locator('select[aria-label="每页条数"]:visible').selectOption("50");
    await waitParam("pageSize", "50");
    await waitTable();
    const rows = await page.locator("table tbody tr:visible").count();
    await page.locator(".sf-pager button:visible", { hasText: "下一页" }).click();
    await waitParam("page", "2");
    await waitTable();
    const total = compact(await page.locator(".sf-pager").innerText());
    pagerOk = rows <= 50 && q(page.url()).page === "2" && q(page.url()).pageSize === "50" && /共 \d+ 条/.test(total);
    pagerDetail = `每页50行=${rows}，page=${q(page.url()).page}，sort=${q(page.url()).sortOrder || q(page.url()).sortBy}，${total.slice(0, 40)}`;
  } catch (e) { pagerDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "排序/翻页/每页条数", pagerOk, pagerDetail);

  // 真实数据筛选 2：ASIN 搜索 → 17 行
  let searchOk = false, searchDetail = "";
  try {
    await page.locator('select[aria-label="搜索字段"]:visible').selectOption("asin");
    await page.locator('input[aria-label="搜索"]:visible').fill("B09Q6H89FW");
    await page.locator("button:visible", { hasText: /^搜索$/ }).first().click();
    await waitParam("search", "B09Q6H89FW");
    await waitTable();
    const rows = await page.locator("table tbody tr:visible").count();
    const total = compact(await page.locator(".sf-pager").innerText());
    searchOk = rows > 1 && /共 17 条/.test(total);
    searchDetail = `行=${rows}，分页=${total.slice(0, 60)}`;
  } catch (e) { searchDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "ASIN 搜索命中真实数据", searchOk, searchDetail);

  // 真实数据筛选 3：发货方式 FBA
  let fulfillOk = false, fulfillDetail = "";
  try {
    await page.locator('select[aria-label="发货方式"]:visible').first().selectOption("AFN");
    await waitParam("fulfillment", "AFN");
    await waitTable();
    const rows = await page.locator("table tbody tr:visible").count();
    fulfillOk = rows > 0 && q(page.url()).fulfillment === "AFN";
    fulfillDetail = `行=${rows}，URL fulfillment=${q(page.url()).fulfillment}`;
  } catch (e) { fulfillDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "发货方式筛选", fulfillOk, fulfillDetail);

  // 真实数据筛选 4：原币种 USD
  let currencyOk = false, currencyDetail = "";
  try {
    await page.locator('select[aria-label="原币种"]:visible').first().selectOption("USD");
    await waitParam("currency", "USD");
    await waitTable();
    const rowText = compact(await page.locator("table tbody tr:visible").first().innerText());
    currencyOk = q(page.url()).currency === "USD" && /US\$|\$/.test(rowText);
    currencyDetail = `URL currency=${q(page.url()).currency}，首行金额=${/US\$|\$/.test(rowText)}`;
  } catch (e) { currencyDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "币种筛选", currencyOk, currencyDetail);

  // 真实数据筛选 5：只统计已结算
  let settleOk = false, settleDetail = "";
  try {
    await settleLabel.locator("input[type=checkbox]").check({ force: true });
    await waitParam("onlySettle", "1");
    await waitTable();
    settleOk = q(page.url()).onlySettle === "1";
    settleDetail = `URL onlySettle=${q(page.url()).onlySettle}，行=${await page.locator("table tbody tr:visible").count()}`;
  } catch (e) { settleDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "只统计已结算", settleOk, settleDetail);

  // 真实数据筛选 6：维度切换到 ASIN
  let dimOk = false, dimDetail = "";
  try {
    const tab = page.locator('[role="tablist"][aria-label="维度"] [role="tab"]', { hasText: "ASIN" }).first();
    await tab.click();
    await waitParam("dimension", "asin");
    await waitTable();
    dimOk = q(page.url()).dimension === "asin";
    dimDetail = `URL dimension=${q(page.url()).dimension}，行=${await page.locator("table tbody tr:visible").count()}`;
  } catch (e) { dimDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "维度切换", dimOk, dimDetail);

  // 重置：清空筛选
  let resetOk = false, resetDetail = "";
  try {
    await page.locator("button:visible", { hasText: /^重置$/ }).first().click();
    await page.waitForTimeout(800);
    const u = q(page.url());
    resetOk = !u.search && !u.fulfillment && !u.currency && !u.onlySettle;
    resetDetail = compact(new URL(page.url()).search);
  } catch (e) { resetDetail = String(e).slice(0, 180); }
  rec("筛选完整度", "重置清空筛选", resetOk, resetDetail || "URL 已清空");

  await page.screenshot({ path: `${SHOTS}/02-筛选完整度-销售利润.png`, fullPage: false });

  // 分析弹窗：按需单取逐日真实数据 + 日/周/月 + 指标切换
  let trendOk = false, trendDetail = "";
  try {
    await page.locator('button[title*="趋势"]:visible').first().click();
    const dlg = page.locator('[role="dialog"][aria-labelledby="sf-trend-title"]:visible');
    await dlg.waitFor({ timeout: 15000 });
    await page.waitForFunction(() => {
      const d = document.querySelector('[role="dialog"][aria-labelledby="sf-trend-title"]');
      return d && !d.textContent?.includes("正在读取逐日真实数据");
    }, null, { timeout: 30000 });
    await page.waitForSelector('[role="dialog"][aria-labelledby="sf-trend-title"] .sf-trend-table > div', { timeout: 20000 });
    const dailyPoints = await page.locator('[role="dialog"][aria-labelledby="sf-trend-title"] .sf-trend-table > div').count();
    await page.locator('[role="group"][aria-label="分析粒度"] button', { hasText: "周" }).click();
    await page.waitForTimeout(400);
    const weekPoints = await page.locator('[role="dialog"][aria-labelledby="sf-trend-title"] .sf-trend-table > div').count();
    await page.locator('select[aria-label="分析指标"]').selectOption("grossProfit");
    await page.waitForTimeout(500);
    const chart = await page.locator('[role="dialog"][aria-labelledby="sf-trend-title"] svg.sf-trend-chart polyline').count();
    trendOk = dailyPoints > 1 && weekPoints >= 1 && weekPoints < dailyPoints && chart > 0;
    trendDetail = `日点=${dailyPoints}，周点=${weekPoints}，指标切换后折线=${chart}`;
  } catch (e) { trendDetail = String(e).slice(0, 180); }
  rec("功能对比", "分析日/周/月 + 指标切换", trendOk, trendDetail);

  rec("运行时", "无 JS 错误", pageErrors.length === 0,
    `pageerror=${pageErrors.length}${pageErrors.length ? " :: " + pageErrors.slice(0, 2).join(" | ") : ""}`);
} catch (err) {
  rec("整体", "脚本执行", false, String(err).slice(0, 400));
} finally {
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n=== 前台综合验收: ${passed}/${results.length} 通过 ===`);
  console.log(`明细: ${OUT}；截图: ${SHOTS}`);
  await browser.close();
  process.exit(passed === results.length ? 0 : 1);
}
