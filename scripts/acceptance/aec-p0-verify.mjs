/**
 * AEC 商品经营策略中枢 P0 前台验收（Playwright，生产真实会话）。
 * 验证：左侧一级导航「AEC 策略中枢」+ 5 二级入口、各页面真实渲染、批量打标签控件、零 JS 错误。
 * 运行：NODE22 scripts/acceptance/aec-p0-verify.mjs
 */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = "https://aoocy.com";
const OUT = "/tmp/aec-p0-verify.json";
const SHOTS = "/workspace/aec-前台验收截图";
fs.mkdirSync(SHOTS, { recursive: true });

const jarPath = process.env.AEC_COOKIE_JAR || "/tmp/aec_e2e_cookie.txt";
const jar = fs.readFileSync(jarPath, "utf8");
const sess = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_session"))?.split("\t")[6];
const roleLine = jar.split("\n").find((l) => l.includes("amazon_bulk_ad_role_permissions"));
const role = roleLine ? roleLine.split("\t")[6] : "";
if (!sess) { console.error("cookie 中无 amazon_bulk_ad_session"); process.exit(1); }

const results = [];
const rec = (section, name, pass, detail = "") => {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail) });
  console.log(`${pass ? "PASS" : "FAIL"} [${section}] ${name}: ${String(detail).slice(0, 220)}`);
};

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 }, ignoreHTTPSErrors: true });
await context.addCookies([
  { name: "amazon_bulk_ad_session", value: sess, url: BASE },
  ...(role ? [{ name: "amazon_bulk_ad_role_permissions", value: role, url: BASE }] : []),
  { name: "amazon_bulk_ad_workspace_scope", value: JSON.stringify({ workspaceId: "default" }), url: BASE },
]);
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));

const PAGES = [
  ["overview", "经营决策驾驶舱"],
  ["products", "商品策略中心"],
  ["seasonality", "季节性预测中心"],
  ["inventory", "库存补货中心"],
  ["tasks", "AI 决策任务中心"],
];

// 1. 导航一级组
await page.goto(`${BASE}/aec/overview`, { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(1500);
const navText = await page.locator("body").innerText().catch(() => "");
rec("导航", "一级组「AEC 策略中枢」可见", navText.includes("AEC 策略中枢"), navText.includes("AEC 策略中枢") ? "已渲染" : "未找到");

// 2. 各页面标题 + 关键文案 + 截图
for (const [slug, title] of PAGES) {
  const resp = await page.goto(`${BASE}/aec/${slug}`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForTimeout(1200);
  const body = await page.locator("body").innerText().catch(() => "");
  rec("页面", `/aec/${slug} HTTP200`, resp?.status() === 200, `status=${resp?.status()}`);
  rec("页面", `/aec/${slug} 标题「${title}」`, body.includes(title), body.includes(title) ? "ok" : body.slice(0, 80));
  await page.screenshot({ path: `${SHOTS}/${slug}.png`, fullPage: false });
}

// 3. 商品策略中心：候选批量打标签控件
await page.goto(`${BASE}/aec/products`, { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(1500);
const hasDimSelect = await page.locator("select").count();
const hasBatchBtn = await page.getByRole("button", { name: /打标签/ }).count();
rec("商品策略", "维度/候选下拉存在", hasDimSelect >= 2, `select=${hasDimSelect}`);
rec("商品策略", "批量打标签按钮存在", hasBatchBtn >= 1, `btn=${hasBatchBtn}`);
const countTestid = await page.locator('[data-testid="aec-product-count"]').count();
rec("商品策略", "档案计数徽标存在", countTestid >= 1, `count=${countTestid}`);

// 4. 零 JS 错误
rec("稳定性", "全程 pageerror=0", pageErrors.length === 0, pageErrors.join(" | ") || "无");

await page.goto(`${BASE}/aec/overview`, { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForTimeout(1000);
await page.screenshot({ path: `${SHOTS}/overview-final.png`, fullPage: true });

const summary = {
  total: results.length,
  pass: results.filter(r => r.pass).length,
  fail: results.filter(r => !r.pass).length,
  pageErrors,
  results,
};
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n=== 汇总 ${summary.pass}/${summary.total} PASS, ${summary.fail} FAIL ===`);
await browser.close();
process.exit(summary.fail === 0 ? 0 : 1);
