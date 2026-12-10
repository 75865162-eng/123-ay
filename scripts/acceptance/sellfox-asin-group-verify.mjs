/**
 * 按ASIN汇总专项验收：用真实多子体 ASIN B09Q6H89FW（17 个 MSKU）验证
 * 勾选后 17 行合并为 1 行汇总、点击展开恢复 17 行明细。
 */
import fs from "node:fs";
import { chromium } from "playwright";
const BASE = "https://aoocy.com";
const jar = fs.readFileSync("/tmp/profit-verify-cookie.txt", "utf8");
const sess = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_session")).split("\t")[6];
const roleLine = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_role_permissions"));
const role = roleLine ? roleLine.split("\t")[6] : "";
const b = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const c = await b.newContext({ viewport: { width: 1600, height: 1000 }, ignoreHTTPSErrors: true });
await c.addCookies([{ name: "amazon_bulk_ad_session", value: sess, url: BASE }, { name: "amazon_bulk_ad_role_permissions", value: role, url: BASE }]);
const p = await c.newPage();
p.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 200)));
const url = `${BASE}/sellfox/performance?dimension=msku&from=2026-11-20&to=2026-11-30&pageSize=50&search=B09Q6H89FW&searchType=asin`;
await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await p.waitForSelector("table tbody tr", { timeout: 90000 });
await p.waitForFunction(() => !document.querySelector(".sf-loading-mask"), { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(800);
const before = await p.locator("table tbody tr").count();
const errBar = await p.locator(".sf-error-bar").count();
console.log("BEFORE rows=", before, "errorBar=", errBar);
const cb = p.locator("label.sf-check", { hasText: "按ASIN汇总" }).locator("input");
await cb.check({ force: true });
await p.waitForTimeout(600);
const after = await p.locator("table tbody tr").count();
const grouped = await p.locator("table tbody tr.sf-group-row").count();
const toggles = await p.locator(".sf-group-toggle").count();
console.log("AFTER GROUP rows=", after, "grouped=", grouped, "toggles=", toggles);
let expandOk = false, expandedRows = 0;
if (toggles > 0) {
  await p.locator(".sf-group-toggle").first().click({ force: true });
  await p.waitForTimeout(500);
  expandedRows = await p.locator("table tbody tr").count();
  const members = await p.locator("tr.sf-group-member").count();
  expandOk = expandedRows > after && members > 0;
  console.log("EXPANDED rows=", expandedRows, "memberRows=", members);
}
const groupText = grouped ? await p.locator("table tbody tr.sf-group-row").first().innerText() : "";
console.log("GROUPED_ROW", groupText.replace(/\s+/g, " ").slice(0, 200));
const verdict = before === 17 && grouped === 1 && toggles === 1 && expandOk && expandedRows === 18;
console.log(`\nVERDICT: ${verdict ? "PASS" : "FAIL"} (17行→1汇总行→展开18行)`);
await b.close();
process.exit(verdict ? 0 : 1);
