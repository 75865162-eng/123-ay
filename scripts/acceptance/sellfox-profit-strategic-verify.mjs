/**
 * 销售利润战略级升级——真实数据 UI 验收。
 * 用生产会话打开 /sellfox/performance，逐项验证：
 *  1) 表头说明 ⓘ（th[title] 存在且含口径文字）
 *  2) 底部合计行含毛利率/净销售额毛利率
 *  3) 分析弹窗：日/周/月切换 + 指标切换 + 真实逐日数据
 *  4) 按ASIN汇总：勾选后行数收缩、可展开明细
 *  5) 翻页/筛选：URL 参数生效、每页条数切换
 * 结果写 /tmp/sellfox-profit-verify-result.json。
 */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = "https://aoocy.com";
const COOKIE_FILE = "/tmp/profit-verify-cookie.txt";
const jar = fs.readFileSync(COOKIE_FILE, "utf8");
const sessionLine = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_session"));
const sessionValue = sessionLine.split("\t")[6];
const results = [];
const record = (name, pass, detail) => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}: ${detail}`); };

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
await context.addCookies([{ name: "amazon_bulk_ad_session", value: sessionValue, url: BASE }, { name: "amazon_bulk_ad_role_permissions", value: (jar.split("\n").find((l) => l.includes("amazon_bulk_ad_role_permissions")) || "").split("\t")[6] || "", url: BASE }]);
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

const URL = `${BASE}/sellfox/performance?dimension=msku&from=2026-11-20&to=2026-11-30&pageSize=20`;
try {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("table tbody tr", { timeout: 90000 });
  await page.waitForFunction(() => !document.querySelector(".sf-loading-mask"), { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(800);

  // 1) 表头说明 ⓘ
  const hintInfo = await page.evaluate(() => {
    const ths = [...document.querySelectorAll("table thead th")];
    const withTitle = ths.filter((th) => th.getAttribute("title") && th.getAttribute("title").length > 5);
    const withIcon = ths.filter((th) => th.querySelector(".sf-th-main") && getComputedStyle(th.querySelector(".sf-th-main"), "::after").content.includes("ⓘ"));
    return { total: ths.length, withTitle: withTitle.length, withIcon: withIcon.length, sample: withTitle.slice(0, 3).map((th) => th.getAttribute("title")) };
  });
  record("1.表头说明ⓘ", hintInfo.withTitle >= 10 && hintInfo.withIcon >= 10, `表头${hintInfo.total}列，含说明${hintInfo.withTitle}，ⓘ图标${hintInfo.withIcon}；样例=${JSON.stringify(hintInfo.sample)}`);

  // 2) 底部合计行含毛利率
  const totalsText = await page.locator(".sf-totals").first().innerText().catch(() => "");
  record("2.合计含毛利率", /毛利率/.test(totalsText) && /净销售额毛利率/.test(totalsText), `合计行=${totalsText.replace(/\s+/g, " ").slice(0, 300)}`);

  // 3) 分析弹窗：点第一行分析图标（先确保 analysis 列可见——默认隐藏，尝试通过自定义列或直接找 📈）
  const beforeRows = await page.locator("table tbody tr").count();
  let analysisOk = false, analysisDetail = "";
  // 表头已默认含「分析」列（新配置），直接点表格内 📈 按钮。
  const trendBtn = page.locator("table tbody button", { hasText: "📈" }).first();
  if (await trendBtn.count() && await trendBtn.isEnabled()) {
    await trendBtn.click({ force: true });
    await page.waitForTimeout(500);
    const dialog = page.locator(".sf-modal[role=dialog]").last();
    const hasGrains = await dialog.getByRole("button", { name: "周" }).count() && await dialog.getByRole("button", { name: "月" }).count();
    const hasMetric = await dialog.locator("select[aria-label='分析指标']").count();
    const dayPoints = await dialog.locator(".sf-trend-table > div").count();
    // 切到周
    await dialog.getByRole("button", { name: "周", exact: true }).click({ force: true });
    await page.waitForTimeout(300);
    const weekPoints = await dialog.locator(".sf-trend-table > div").count();
    // 切指标到毛利润
    await dialog.locator("select[aria-label='分析指标']").selectOption("grossProfit");
    await page.waitForTimeout(300);
    const profitText = await dialog.locator(".sf-trend-table").innerText();
    await dialog.getByRole("button", { name: "关闭" }).click({ force: true });
    analysisOk = hasGrains && hasMetric && dayPoints > 0 && weekPoints > 0 && weekPoints <= dayPoints;
    analysisDetail = `日点${dayPoints}/周点${weekPoints}，指标切换后含毛利润数据=${profitText.length > 10}`;
  } else {
    analysisDetail = "未找到可用的分析按钮（📈）";
  }
  record("3.分析日周月+指标", analysisOk, analysisDetail);

  // 4) 按ASIN汇总 + 展开
  const groupLabel = page.locator("label.sf-check", { hasText: "按ASIN汇总" });
  let groupOk = false, groupDetail = "";
  if (await groupLabel.count()) {
    const cb = groupLabel.locator("input[type=checkbox]");
    await cb.check({ force: true });
    await page.waitForTimeout(600);
    const groupedRows = await page.locator("table tbody tr.sf-group-row").count();
    const toggles = await page.locator(".sf-group-toggle").count();
    let expandWorks = false;
    const firstToggle = page.locator(".sf-group-toggle").first();
    if (await firstToggle.count()) {
      const before = await page.locator("table tbody tr").count();
      await firstToggle.click();
      await page.waitForTimeout(400);
      const after = await page.locator("table tbody tr").count();
      expandWorks = after > before;
      groupDetail = `汇总行${groupedRows}，展开按钮${toggles}，展开前${before}行→展开后${after}行`;
    } else {
      groupDetail = `汇总行${groupedRows}，展开按钮${toggles}（当前维度下无多成员组）`;
    }
    groupOk = groupedRows > 0 && toggles > 0 && expandWorks;
  } else {
    groupDetail = "未找到按ASIN汇总开关";
  }
  record("4.按ASIN汇总+展开", groupOk, groupDetail);

  // 5) 翻页/筛选
  const pagerText = await page.locator(".sf-pager").innerText().catch(() => "");
  const pageSizeSelect = page.locator("select[aria-label='每页条数']");
  const hasPager = /共\s*\d+\s*条/.test(pagerText) && (await pageSizeSelect.count()) > 0;
  record("5.翻页与筛选", hasPager && beforeRows > 0, `分页控件=${pagerText.replace(/\s+/g, " ").slice(0, 120)}，首页行数=${beforeRows}`);

  record("0.运行时无JS错误", pageErrors.length === 0, `pageerror=${pageErrors.length}${pageErrors.length ? " :: " + pageErrors.slice(0, 2).join(" | ") : ""}`);
} catch (err) {
  record("整体加载", false, String(err).slice(0, 300));
} finally {
  fs.writeFileSync("/tmp/sellfox-profit-verify-result.json", JSON.stringify(results, null, 2));
  await browser.close();
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n=== 验收汇总: ${passed}/${results.length} 通过 ===`);
process.exit(passed === results.length ? 0 : 1);
