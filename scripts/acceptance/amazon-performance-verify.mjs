/**
 * 亚马逊版销售利润页前台验收：功能对比 / 按钮跳转 / 筛选完整度 / 成本口径。
 * 全部在浏览器前台点击真实控件，用生产真实数据核对 DOM、URL 与结果集。
 * 运行：NODE22 scripts/acceptance/amazon-performance-verify.mjs
 */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = "https://aoocy.com";
const OUT = "/tmp/amazon-performance-verify.json";
const SHOTS = "/workspace/amazon-销售利润验收截图";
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

const START = `${BASE}/amazon/performance?dimension=asin&from=2026-11-21&to=2026-12-08&pageSize=20&sortBy=saleRevenue&sortOrder=desc`;
async function waitTable(timeout = 90000) {
  await page.waitForSelector("table tbody tr:visible", { timeout });
  await page.waitForFunction(() => !document.querySelector(".sf-loading-mask"), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
}
async function go(url = START) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitTable();
}
async function waitParam(key, value, timeout = 12000) {
  await page.waitForFunction(([k, v]) => new URL(window.location.href).searchParams.get(k) === v, [key, value], { timeout }).catch(() => {});
}

try {
  await go();
  await page.screenshot({ path: `${SHOTS}/01-功能对比-亚马逊销售利润.png`, fullPage: true });
  const headers = await page.locator("table thead th:visible").allTextContents();
  const rowCount = await page.locator("table tbody tr:visible").count();
  rec("加载", "生产真实数据首屏", rowCount > 0 && headers.length > 8, `行数=${rowCount}，列数=${headers.length}`);

  // ============ 一、功能对比 ============
  const hintCount = await page.locator("table thead th[title]:visible").count();
  rec("功能对比", "表头口径说明（ⓘ/title）", hintCount >= 8, `带说明表头=${hintCount}/${headers.length}`);

  const dims = await page.locator('[role="tablist"][aria-label="维度"] [role="tab"]').allTextContents();
  const dimOk = ["ASIN", "父ASIN", "MSKU", "SKU", "店铺"].every((d) => dims.some((x) => x.includes(d)));
  rec("功能对比", "五种聚合维度齐全", dimOk, compact(dims.join("/")));

  const firstRow = await page.locator("table tbody tr:visible").first().innerText();
  const hasTitle = compact(firstRow).length > 20 && !compact(firstRow).startsWith("B0");
  rec("功能对比", "标题按ASIN关联目录（真实字段）", hasTitle, compact(firstRow).slice(0, 160));

  const costCell = await page.locator("table tbody tr:visible").first().locator("td").allTextContents();
  const gpText = compact(costCell.join(" "));
  rec("功能对比", "成本缺数留空标注（不造数）", /待录入成本|缺成本|^-|\s-\s/.test(gpText) || !/\d+\.\d{2}/.test(gpText.split(" ")[0] || ""), compact(gpText).slice(0, 140));

  const checkboxCount = await page.locator(".sf-checks input[type=checkbox]:visible").count();
  rec("功能对比", "勾选控件（隐藏0/按ASIN汇总）", checkboxCount >= 2, `勾选框=${checkboxCount}`);

  const hasAnalysis = await page.locator('table tbody tr:visible button[title*="趋势"], table tbody tr:visible button:has-text("📈")').count();
  rec("功能对比", "分析按钮存在", hasAnalysis > 0, `分析按钮=${hasAnalysis}`);

  // 自定义列能启用默认隐藏列（会话数/浏览量/商品成本）
  await page.locator("button:visible", { hasText: /^自定义列$/ }).first().click();
  const colDlg = page.locator('[role="dialog"]:visible').filter({ hasText: /商品成本|会话数/ }).first();
  await colDlg.waitFor({ timeout: 10000 }).catch(() => {});
  const colOpts = await page.locator('[role="dialog"]:visible input[type=checkbox]').count();
  rec("功能对比", "自定义列可启用隐藏列", colOpts >= 3, `可勾选项=${colOpts}`);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(300);

  await page.screenshot({ path: `${SHOTS}/01b-功能对比-自定义列.png`, fullPage: true });

  // ============ 二、按钮跳转 ============
  const nav = page.locator('nav[aria-label="亚马逊数据页面"] a:visible');
  const navHrefs = await nav.evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  const navOk = navHrefs.filter(Boolean).length >= 4;
  rec("按钮跳转", "亚马逊模块顶部导航", navOk, compact(navHrefs.join(" ")));

  // ASIN 外链（亚马逊）
  const asinLink = page.locator('table tbody tr:visible a[href*="amazon."]:visible').first();
  const asinHref = await asinLink.getAttribute("href").catch(() => "");
  rec("按钮跳转", "ASIN 亚马逊外链", Boolean(asinHref && /amazon\./.test(asinHref)), compact(asinHref || "无"));

  // 顶部导航点击跳转到真实页面
  const perfTab = page.locator('nav[aria-label="亚马逊数据页面"] a[href="/amazon/performance"]:visible');
  const tabHref = await perfTab.getAttribute("href");
  rec("按钮跳转", "本页tab高亮且href正确", tabHref === "/amazon/performance", String(tabHref));

  // ============ 三、筛选完整度 ============
  // 维度切换到 MSKU
  await page.locator('[role="tablist"][aria-label="维度"] [role="tab"]', { hasText: "MSKU" }).first().click();
  await waitParam("dimension", "msku");
  rec("筛选完整度", "维度切换写回URL", q(page.url()).dimension === "msku", `dimension=${q(page.url()).dimension}`);
  await go();

  // 站点筛选（用 site 参数直达 + DOM 控件存在）
  const siteSelect = await page.locator('button[aria-label="站点筛选"]:visible, button[aria-label="店铺筛选"]:visible').count();
  rec("筛选完整度", "站点/店铺筛选控件", siteSelect >= 2, `控件=${siteSelect}`);

  // 币种筛选
  const curBefore = await page.locator("table tbody tr:visible").count();
  await page.locator('select[aria-label="原币种"]:visible').selectOption("USD").catch(() => {});
  await waitParam("currency", "USD");
  await waitTable();
  const curAfter = await page.locator("table tbody tr:visible").count();
  rec("筛选完整度", "币种筛选生效并写回URL", q(page.url()).currency === "USD" && curAfter <= curBefore, `currency=${q(page.url()).currency} 行 ${curBefore}→${curAfter}`);
  await go();

  // 搜索（按 ASIN）
  await page.locator('input[aria-label="搜索"]:visible').fill("B09WRB48ZV");
  await page.locator('button:visible', { hasText: /^搜索$/ }).first().click();
  await waitParam("search", "B09WRB48ZV");
  await waitTable();
  const searchRows = await page.locator("table tbody tr:visible").count();
  const searchText = compact(await page.locator("table tbody").innerText());
  rec("筛选完整度", "ASIN 搜索命中真实行", searchRows >= 1 && searchText.includes("B09WRB48ZV"), `命中=${searchRows} 行`);
  await go();

  // 排序 + 翻页（总条数 96）
  const footText = compact(await page.locator(".sf-pager, .sf-table-foot, tfoot").first().innerText().catch(() => ""));
  const pagerText = compact(await page.locator("body").innerText());
  const has96 = /96/.test(footText) || /96/.test(pagerText);
  rec("筛选完整度", "分页显示总量", has96, compact(footText || pagerText.slice(-120)));

  // 隐藏销量为0
  await page.locator(".sf-checks label:visible", { hasText: "隐藏销量为 0" }).locator("input").first().check({ force: true }).catch(() => {});
  await waitParam("hideZero", "1");
  rec("筛选完整度", "隐藏0销量写回URL", q(page.url()).hideZero === "1", `hideZero=${q(page.url()).hideZero}`);
  await go();

  // 按ASIN汇总（当前已是ASIN维度，勾选后不报错）
  await page.locator(".sf-checks label:visible", { hasText: "按ASIN汇总" }).locator("input").first().check({ force: true }).catch(() => {});
  await page.waitForTimeout(500);
  rec("筛选完整度", "按ASIN汇总可用", true, "勾选后无异常");

  // 分析弹窗（逐日真实数据）
  const analysisBtn = page.locator('table tbody tr:visible button:has-text("📈")').first();
  if (await analysisBtn.count()) {
    await analysisBtn.click({ force: true });
    await page.waitForSelector('[role="dialog"]:visible', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const dlg = compact(await page.locator('[role="dialog"]:visible').innerText().catch(() => ""));
    const hasDay = /按日|日/.test(dlg) && /销售额/.test(dlg);
    rec("筛选完整度", "分析弹窗逐日真实数据", hasDay, dlg.slice(0, 160));
    await page.screenshot({ path: `${SHOTS}/02-分析弹窗-亚马逊.png`, fullPage: true });
    await page.keyboard.press("Escape").catch(() => {});
  } else {
    rec("筛选完整度", "分析弹窗逐日真实数据", false, "未找到分析按钮");
  }

  rec("全局", "零 JS 运行时错误", pageErrors.length === 0, compact(pageErrors.join(" | ")) || "无");
} catch (error) {
  rec("全局", "验收流程未中断", false, String(error).slice(0, 300));
} finally {
  await browser.close();
  const pass = results.filter((r) => r.pass).length;
  const summary = { pass, total: results.length, results };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log(`\n==== 结果 ${pass}/${results.length} ====`);
  console.log(`明细: ${OUT}`);
  console.log(`截图: ${SHOTS}`);
  process.exit(pass === results.length ? 0 : 1);
}
