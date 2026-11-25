#!/usr/bin/env node
// 生产级逐页验收：真实浏览器逐页打开，检测白屏/报错/重定向/404。
// 用法：node scripts/page-acceptance.mjs [--limit N] [--only path] [--json out.json]
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE = 'http://127.0.0.1:8080';
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i+1] : def; };
const limit = parseInt(arg('--limit', '0'), 10);
const only = arg('--only', '');
const outFile = arg('--json', '/workspace/woker/outputs/page-acceptance-latest.json');

// 读取 URL 清单
let urls = fs.readFileSync('/tmp/page_urls.txt', 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
if (only) urls = urls.filter(u => u.includes(only));
if (limit > 0) urls = urls.slice(0, limit);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });

  // 真实登录：走一遍登录表单，让应用自己建立完整会话状态（jsessionid/jsessiontime/authserver）
  const loginPage = await ctx.newPage();
  await loginPage.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 25000 });
  await sleep(1500);
  const inputs = loginPage.locator('input');
  await inputs.nth(0).fill('admin@wimoor.com');
  await inputs.nth(1).fill('123456');
  // 点击登录按钮
  const loginBtn = loginPage.locator('button:has-text("登录")').first();
  await loginBtn.click();
  await sleep(3500);
  const afterLoginUrl = loginPage.url();
  const sid = await loginPage.evaluate(() => localStorage.getItem('jsessionid'));
  console.log('登录结果 URL:', afterLoginUrl.replace(BASE,''), '| jsessionid:', sid ? sid.slice(0,8)+'...' : 'NONE');
  if (!sid) { console.log('登录未建立会话，终止'); await browser.close(); process.exit(2); }
  await loginPage.close();

  const results = [];
  let i = 0;
  for (const url of urls) {
    i++;
    const page = await ctx.newPage();
    const errors = [];
    const failedReq = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message.slice(0, 300)));
    page.on('requestfailed', r => { const u = r.url(); if (u.includes('/api/')) failedReq.push(u.replace(BASE,'') + ' :: ' + (r.failure()?.errorText||'')); });

    let status = 0, finalUrl = '', textLen = 0, bodySnippet = '', class_ = 'OK';
    try {
      const resp = await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      status = resp ? resp.status() : 0;
      await sleep(1200); // 等 Vue 渲染
      finalUrl = page.url().replace(BASE, '');
      const bodyText = await page.evaluate(() => document.body?.innerText || '');
      textLen = bodyText.replace(/\s+/g, '').length;
      bodySnippet = bodyText.replace(/\s+/g, ' ').slice(0, 160);
      // 分类判定
      if (/ssologin|#\/login|\/login/i.test(finalUrl)) class_ = 'REDIRECT_LOGIN';
      else if (textLen < 30) class_ = 'BLANK';
      else if (/404|not found|页面不存在|资源不存在/i.test(bodySnippet)) class_ = 'NOT_FOUND_TEXT';
      else if (/无权限|没有权限|forbidden|未授权|账户异常/i.test(bodySnippet)) class_ = 'NO_PERMISSION';
      else if (errors.some(e => /ChunkLoadError|Failed to fetch dynamically/i.test(e))) class_ = 'CHUNK_LOAD_FAIL';
      else if (status >= 400) class_ = 'HTTP_' + status;
      else if (errors.length > 0) class_ = 'CONSOLE_ERROR';
    } catch (e) {
      class_ = 'TIMEOUT_OR_NAV_ERR';
      bodySnippet = e.message.slice(0, 160);
    }
    results.push({ url, status, finalUrl, textLen, class: class_, errors: errors.slice(0,3), failedReq: failedReq.slice(0,3), snippet: bodySnippet });
    const mark = class_ === 'OK' ? '✓' : '✗';
    console.log(`[${i}/${urls.length}] ${mark} ${class_.padEnd(18)} ${url} (len=${textLen}, http=${status})`);
    if (class_ !== 'OK' && bodySnippet) console.log(`        正文: ${bodySnippet}`);
    if (errors.length) console.log(`        错误: ${errors[0]}`);
    await page.close();
  }
  await browser.close();

  const summary = {};
  results.forEach(r => summary[r.class] = (summary[r.class] || 0) + 1);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ total: results.length, summary, results }, null, 2));
  console.log('\n=== 汇总 ===');
  console.log(JSON.stringify(summary));
  console.log('结果文件:', outFile);
  const pass = (summary.OK || 0);
  console.log(`通过 ${pass}/${results.length}`);
  process.exit(pass === results.length ? 0 : 1);
}
main().catch(e => { console.error('FATAL:', e.message); process.exit(2); });
