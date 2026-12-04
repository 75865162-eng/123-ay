import { calculateLandedCostScenario, landedCostEvidenceIds } from "./landed-cost";
import { extractMarketData, type CompetitorRow } from "./market-data";
import { evaluateResearchEconomics, evaluateProductScorecard } from "./economics";
import { prepareLowStarReviews, rankReviewProblems } from "./review-evidence";
import type { Run } from "./types";
import { rejectCredentials } from "./schema";
import { researchBudgetPreview, researchUsage, researchCreditUsage } from "./budget";
import { researchChargeCredits } from "./credits";
import { budgetSummary } from "./engine";

function creditSection(run: Run) {
  const usage = researchCreditUsage(run);
  const rows = run.calls.filter(call => call.paid && call.dispatch !== "NOT_SENT").map(call => {
    const charge = call.researchCharge;
    return `<tr><td>${escape(call.id)} · ${escape(call.provider)}</td><td>${charge ? `${escape(charge.amount)} ${escape(charge.unit)}` : "待核实"}</td><td>${charge ? researchChargeCredits(charge) : "待核实"}</td><td>${charge ? charge.status === "confirmed" ? "确认实耗" : "估算" : "待核实"}</td><td>${charge ? escape(`${charge.cnyPerUnit}人民币/原始单位 · ${charge.rateDate} · ${charge.rateSource} · ${charge.receipt}`) : "尚无价格或凭据"}</td></tr>`;
  }).join("");
  return `<h3>研究服务积分</h3><p>1研究积分=¥0.01。已确认 ${usage.confirmed} 积分；估算 ${usage.estimated} 积分；待核实 ${usage.pendingCalls} 笔。市场请求总实耗：${usage.total === null ? "待核实，不能按零费用计" : `${usage.total} 积分`}。AI模型费用尚未取得凭据，未计入此市场请求汇总；商品到岸成本独立测算。</p><table><thead><tr><th>请求与来源</th><th>原始费用</th><th>研究积分</th><th>费用性质</th><th>换算依据与凭据</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function reviewSection(result: Run["results"][number]) {
  if (!result.reviewEvidence) return "";
  const reviews = prepareLowStarReviews(result.reviewEvidence);
  const problems = rankReviewProblems(reviews, result.reviewProblems ?? []);
  return `<h3>低星评论样本与改良证据</h3><pre>${escape(JSON.stringify({ ...reviews, problems }, null, 2))}</pre>`;
}
function landedCostSection(result: Run["results"][number]) {
  if (!result.landedCostScenarios) return "";
  return `<h3>关税与到岸成本情景（代码重算）</h3><p>候选税目、待确认税率和压力测试仅作为预算情景；计算成功不表示税率已核实。</p><pre>${escape(JSON.stringify(result.landedCostScenarios.map(scenario => ({ ...scenario, result: calculateLandedCostScenario(scenario) })), null, 2))}</pre>`;
}
function decisionSection(result: Run["results"][number]) {
  if (!result.decisionAnalysis) return "";
  return `<h3>评分与利润重算</h3><pre>${escape(JSON.stringify({
    scenarios: result.decisionAnalysis.scenarios.map(scenario => ({ ...scenario, result: evaluateResearchEconomics(scenario) })),
    scorecards: result.decisionAnalysis.scorecards.map(card => ({ ...card, result: evaluateProductScorecard(card) })),
  }, null, 2))}</pre>`;
}
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));

/** 数值格式化：缺失留空（不补 0），金额保留原始精度。 */
function cell(value: number | null, currency?: string | null): string {
  if (value === null) return "";
  const prefix = currency && /^usd$/i.test(currency) ? "$" : "";
  return escape(`${prefix}${value}`);
}

/** 从真实竞品行计算样本统计（明确标注样本，不外推全市场）。 */
function competitorStats(rows: CompetitorRow[]): string {
  const prices = rows.map(r => r.price).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const sales = rows.map(r => r.monthlySales).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const stars = rows.map(r => r.stars).filter((v): v is number => v !== null);
  if (!prices.length && !sales.length) return "";
  const median = (sorted: number[]) => sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const parts: string[] = [];
  if (prices.length) parts.push(`样本现价 ${prices[0]}–${prices[prices.length - 1]}（中位 ${median(prices)}）`);
  if (sales.length) parts.push(`样本月销 ${sales[0]}–${sales[sales.length - 1]}（中位 ${median(sales)}）`);
  if (stars.length) parts.push(`星级 ${(stars.reduce((a, b) => a + b, 0) / stars.length).toFixed(2)}`);
  return `<p class="note">样本统计（${rows.length} 条竞品记录，仅代表本次取回样本，非全市场规模）：${escape(parts.join(" · "))}。空白单元格表示来源未提供该字段，未补 0、未编造。</p>`;
}

/** 市场明细数据表：数字直接来自 API 原始响应，不经 AI 转述，带证据锚点。 */
function marketDataSection(run: Run): string {
  const data = extractMarketData(run.calls);
  if (!data.competitors.length && !data.keywords.length) return "";
  const blocks: string[] = [];
  for (const group of data.competitors) {
    const rows = group.rows;
    const hasFba = rows.some(r => r.fba !== null);
    const hasRevenue = rows.some(r => r.monthlyRevenue !== null);
    const hasStars = rows.some(r => r.stars !== null);
    const sorted = [...rows].sort((a, b) => (b.monthlySales ?? -1) - (a.monthlySales ?? -1));
    const body = sorted.map(r => `<tr><td>${escape(r.asin ?? "")}</td><td>${escape(r.brand ?? "")}</td><td>${cell(r.price, r.currency)}</td><td>${cell(r.monthlySales)}</td>${hasRevenue ? `<td>${cell(r.monthlyRevenue)}</td>` : ""}<td>${cell(r.ratings)}</td>${hasStars ? `<td>${cell(r.stars)}</td>` : ""}${hasFba ? `<td>${cell(r.fba)}</td>` : ""}<td>${escape(r.title ?? "")}</td></tr>`).join("");
    const priceNote = group.tool.endsWith("search_products")
      ? "价格取西柚 priceDistribution.value（该商品平均价格带），非单一 ASIN 现价；"
      : "";
    blocks.push(`<h3>竞品明细 · ${escape(group.tool)}（${rows.length} 条）</h3><p class="note">来源 ${escape(group.source)} · 证据 <a href="#e-${escape(group.evidenceId)}">${escape(group.evidenceId)}</a> · ${priceNote}数字直接取自原始响应，按样本月销量降序。</p>${competitorStats(rows)}<table><thead><tr><th>ASIN</th><th>品牌</th><th>现价</th><th>月销量</th>${hasRevenue ? "<th>月销额</th>" : ""}<th>评分条数</th>${hasStars ? "<th>星级</th>" : ""}${hasFba ? "<th>FBA费</th>" : ""}<th>标题</th></tr></thead><tbody>${body}</tbody></table>`);
  }
  for (const group of data.keywords) {
    const body = group.rows.map(r => `<tr><td>${escape(r.keyword ?? "")}</td><td>${cell(r.weeklySearchVolume)}</td><td>${cell(r.searchFrequencyRank)}</td><td>${cell(r.competitiveDifficulty)}</td><td>${cell(r.costPerClick)}</td></tr>`).join("");
    blocks.push(`<h3>关键词指标 · ${escape(group.tool)}</h3><p class="note">来源 ${escape(group.source)} · 证据 <a href="#e-${escape(group.evidenceId)}">${escape(group.evidenceId)}</a></p><table><thead><tr><th>关键词</th><th>周搜索量</th><th>搜索频率排名</th><th>竞争难度</th><th>CPC</th></tr></thead><tbody>${body}</tbody></table>`);
  }
  return `<section id="market-data"><h2>证据附录 · 原生市场数据（未经 AI 转述）</h2><p class="note">本节表格由服务端直接从已保存的 MCP 原始响应结构化生成，<strong>数字真实但未经大模型分析</strong>，用于支撑上方 AI 结论、便于逐项核对。样本不能等同于全市场；完整响应见文末「原始请求与响应」。</p>${blocks.join("")}</section>`;
}
/** 判断关键词：AI 结论里表达方向取舍/进入门槛/停止点的句子（不改写文本，仅按词筛选）。 */
const DECISION_HINTS = /优先|候补|可选|停止|门槛|待验证|进入|不宜|建议|切入|立项|备货|值得|停止点|GO|NO_GO|NEEDS_VALIDATION|不宜直接/;

/** 取 summary 的首句判断（截到第一个句号/分号，最多 200 字），作为该阶段结论先行的速览。 */
function leadingJudgement(summary: string, max = 200): string {
  const text = String(summary ?? "").trim();
  if (!text) return "";
  const match = text.match(/[^。；]+[。；]?/);
  const first = (match?.[0] ?? text).trim();
  return first.length > max ? `${first.slice(0, max)}…` : first;
}

/**
 * AI 分析执行摘要（决策式编排）：把各阶段由大模型产出、含具体数字的结论重组为
 * "结论先行 → 研究方向 → 决策与停止点 → 数字结论表"结构，对齐赛道评估式报告的阅读顺序。
 * 纯渲染层：所有内容来自 AI 已产出的 summary/claims/candidates/verdict 文本，不编造、不改数据契约。
 */
export function executiveSummaryBlock(run: Run, labels: string[]): string {
  // 1) 五阶段判断链：每阶段 summary 的首句判断，按阶段顺序。
  const judgements = run.results.map((result, i) => {
    const sentence = leadingJudgement(result.summary);
    return sentence ? `<li><strong>${i + 1}. ${escape(labels[i])}</strong>：${escape(sentence)}</li>` : "";
  }).filter(Boolean).join("");

  // 2) 研究方向清单：阶段1 candidates（AI 给出的细分方向），带唯一 id。
  const candidates = run.results[0]?.candidates ?? [];
  const candidateRows = candidates.map((c) => `<li>${escape(c.name ?? "")}<span class="note"> · id=${escape(c.id ?? "")}</span></li>`).join("");

  // 3) 决策与停止点：最终 verdict + 含判断关键词的 AI claim（observed/assumption/calculated 均可）。
  const finalVerdict = run.results[4]?.verdict;
  const decisions = run.results.flatMap((result, i) => result.claims
    .filter((claim) => DECISION_HINTS.test(claim.text))
    .map((claim) => `<li>${i + 1}. ${labels[i]}：${escape(claim.text)}${claim.evidenceIds.length ? ` <a href="#e-${escape(claim.evidenceIds[0])}">证据</a>` : ""}</li>`));
  const decisionBlock = (finalVerdict || decisions.length)
    ? `<h3>决策与停止点</h3>${finalVerdict ? `<p><strong>最终决策：${escape(finalVerdict)}</strong></p>` : ""}${decisions.length ? `<ul>${decisions.join("")}</ul>` : ""}`
    : "";

  // 4) 数字结论表：observed/calculated 且含真实数字的 claim，逐条附证据锚点。
  const numericClaims = run.results.flatMap((result, i) => result.claims
    .filter((claim) => (claim.kind === "observed" || claim.kind === "calculated") && /\d[\d,]*(\.\d+)?/.test(claim.text))
    .map((claim) => `<tr><td>${i + 1}. ${escape(labels[i])}</td><td>${escape(claim.text)}</td><td>${claim.evidenceIds.map((id) => `<a href="#e-${escape(id)}">${escape(id)}</a>`).join("<br>")}</td></tr>`));

  const hasAny = judgements || candidateRows || decisionBlock || numericClaims.length;
  return `<section id="ai-summary"><h2>AI 分析结论（摘要）</h2><p>以下为大模型基于取回数据写出的判断，原生数据表格见文末<a href="#market-data">证据附录</a>。样本数据不代表全市场，结论须结合证据审阅。</p>${hasAny ? "" : '<p class="note">本轮 AI 未产出可提炼的结论，可能受数据完整性限制；请查看下方各阶段分析与证据附录。</p>'}${judgements ? `<h3>五阶段判断链</h3><ol>${judgements}</ol>` : ""}${candidateRows ? `<h3>研究方向</h3><ul>${candidateRows}</ul>` : ""}${decisionBlock}${numericClaims.length ? `<h3>数字结论</h3><table><thead><tr><th>阶段</th><th>AI 结论（含真实数字）</th><th>证据</th></tr></thead><tbody>${numericClaims.join("")}</tbody></table>` : '<p class="note">本轮 AI 未产出含具体数字的结论，可能受数据完整性限制；请查看下方各阶段分析与证据附录。</p>'}</section>`;
}

/** A static, offline, single-file report. No external assets, scripts or provider branding. */
export function renderResearchReport(run: Run, images: { evidenceId: string; mime: "image/png" | "image/jpeg" | "image/webp"; base64: string; alt: string }[] = []): string {
  if (run.status !== "COMPLETED" || run.results.length !== 5 || !run.decisions.some((entry) => entry.decision.kind === "SELECT") || !run.decisions.some((entry) => entry.decision.kind === "CONFIRM")) throw new Error("REPORT_REQUIRES_BOTH_HUMAN_GATES");
  rejectCredentials(run);
  // Retries render the approved snapshot identically, including after FileObject was saved but the task checkpoint failed.
  const approvedAt = [...run.decisions].reverse().find(entry => entry.decision.kind === "CONFIRM")!.at;
  const media = images.map((image) => {
    if (!run.calls.some((call) => call.id === image.evidenceId && call.status === "SUCCEEDED") || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)) throw new Error("IMAGE_EVIDENCE_REQUIRED");
    const bytes = Buffer.from(image.base64, "base64");
    if (bytes.length > 2_000_000 || !(image.mime === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || image.mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 || image.mime === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")) throw new Error("INVALID_EMBEDDED_IMAGE");
    return `<figure><img style="max-width:320px" alt="${escape(image.alt)}" src="data:${image.mime};base64,${image.base64}"><figcaption>${escape(image.alt)} · 证据 ${escape(image.evidenceId)}</figcaption></figure>`;
  }).join("");
  const labels = ["细分市场", "深度市场研究", "评论与改良机会", "关税与到岸成本", "决策与风险"];
  // AI 执行摘要：决策式编排（结论先行→研究方向→决策与停止点→数字结论），见 executiveSummaryBlock。
  const executiveSummary = executiveSummaryBlock(run, labels);
  const sections = run.results.map((result, i) => `<section id="stage-${i + 1}"><h2>${i + 1}. ${labels[i]}</h2><p>${escape(result.summary)}</p>${result.verdict ? `<p><strong>结论：${escape(result.verdict)}</strong></p>` : ""}${i === 1 ? media : ""}${i === 2 ? reviewSection(result) : ""}${i === 4 ? decisionSection(result) : ""}${i === 3 ? landedCostSection(result) : ""}<table><thead><tr><th>结论</th><th>数据性质</th><th>公式 / 适用日期</th><th>证据</th></tr></thead><tbody>${result.claims.map((claim) => `<tr><td>${escape(claim.text)}</td><td>${escape(claim.kind)}</td><td>${escape(claim.formula)} ${escape(claim.applicableDate)} ${escape(claim.sourceUrl)}</td><td>${claim.evidenceIds.map((id) => `<a href="#e-${escape(id)}">${escape(id)}</a>`).join("<br>")}</td></tr>`).join("")}</tbody></table></section>`).join("");
  const budget = budgetSummary(run);
  const maximum = Math.max(1, ...Object.values(budget).map((entry) => entry.limit));
  const chart = `<svg viewBox="0 0 600 ${Math.max(60, Object.keys(budget).length * 45)}" role="img" aria-label="各数据源预算单位使用与上限">${Object.entries(budget).map(([provider, entry], i) => `<text x="0" y="${i * 45 + 20}" font-size="12">${escape(provider)}</text><rect x="140" y="${i * 45 + 5}" width="${entry.limit / maximum * 340}" height="20" fill="#e2e8f0"/><rect x="140" y="${i * 45 + 5}" width="${Math.min(entry.committed / maximum * 340, 340)}" height="20" fill="#2563eb"/><text x="490" y="${i * 45 + 20}" font-size="12">${entry.committed} / ${entry.limit}</text>`).join("")}</svg>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>AI 选品研究报告</title><style>body{max-width:1200px;margin:auto;padding:24px;color:#172033;font:15px/1.6 system-ui,sans-serif}nav{display:flex;flex-wrap:wrap;gap:16px;padding:12px;background:#eef2f7}table{width:100%;border-collapse:collapse;margin:16px 0}td,th{padding:10px;border:1px solid #cbd5e1;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f7}section{margin:32px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.note{color:#475569;font-size:13px}details{border:1px solid #cbd5e1;padding:12px;margin:8px 0}svg{width:100%;max-width:700px}a{color:#1d4ed8}.warning{padding:16px;background:#fff4cf}@media print{body{max-width:none;padding:0}nav{display:none}h2{break-after:avoid}details{break-inside:avoid}details::details-content{display:block}a{color:inherit}table{font-size:11px}}</style></head><body><h1>AI 选品研究报告</h1><p>审批定稿时间：${escape(approvedAt)} · 查询市场：${escape(run.marketplace)}${run.asin ? ` · 目标 ASIN：${escape(run.asin)}` : ""} · 项目：${escape(run.id)}</p><p>报告由本地选品研究引擎依据保存证据整理，AI 结论须结合原始记录审阅。</p>${run.mode === "fixture" ? '<p class="warning">离线测试报告：所有市场记录均为测试样本，不代表真实行情，不能用于采购或投资决策。</p>' : ""}<p>${escape(run.requirement)}</p><nav><a href="#ai-summary">AI 分析结论</a>${labels.map((label, i) => `<a href="#stage-${i + 1}">${i + 1}. ${label}</a>`).join("")}<a href="#market-data">证据附录·原生数据</a><a href="#evidence">原始证据</a><a href="#audit">审批与预算</a></nav>${executiveSummary}${sections}${marketDataSection(run)}<section id="audit"><h2>调用与审批</h2>${creditSection(run)}<p>图表按各服务政策的 unit 展示已占用次数或积分 / 获批上限，不是费用金额。calls 仅表示请求次数；单次金额未知时必须查看扣费回执，不同服务的单位不能相加。使用浏览器打印功能可保存 PDF。</p>${run.budgetMode === "uncapped" ? "<p>任务调用次数不限额；规划约18–30次。研究积分1积分=¥0.01；未核实费用不计入确认实耗，商品到岸成本单独测算。</p>" : run.budgetMode === "mock_unlimited" ? `<p class="warning">${escape(researchBudgetPreview(run).message)}</p>` : chart}<pre>${escape(JSON.stringify({ preview: researchBudgetPreview(run), usage: researchUsage(run), researchCredits: researchCreditUsage(run), creditAdjustments: run.creditAdjustments ?? [], budgets: budget, policies: run.policies, decisions: run.decisions, skills: run.skills.map(({ name, sha256 }) => ({ name, sha256 })) }, null, 2))}</pre></section><section id="evidence"><h2>原始请求与响应</h2><p>数据市场：${escape(run.marketplace)}；每条记录包含查询时间、阶段、Skill、参数、原始 JSON-RPC 响应和扣费核对状态。</p>${run.calls.map((call) => `<details id="e-${escape(call.id)}"><summary>${escape(call.tool)} · ${escape(call.requestedAt)} · ${escape(call.status)}</summary><pre>${escape(JSON.stringify(call, null, 2))}</pre></details>`).join("")}</section></body></html>`;
}


/** An available phase report is a review artifact, never an approved final recommendation. */
export function renderResearchStageReport(run: Run, stage: number): string {
  if (!Number.isInteger(stage) || stage < 1 || stage > 5 || !run.results[stage - 1]) throw new Error("RESEARCH_STAGE_REPORT_UNAVAILABLE");
  rejectCredentials(run);
  const result = run.results[stage - 1];
  const citedIds = new Set([...landedCostEvidenceIds(result.landedCostScenarios), ...result.claims.flatMap(claim => claim.evidenceIds), ...(result.reviewEvidence ?? []).map(row => row.evidenceId),
    ...(result.decisionAnalysis?.scenarios ?? []).flatMap(scenario => Object.values(scenario.basis).flatMap(basis => basis?.evidenceIds ?? [])),
    ...(result.decisionAnalysis?.scorecards ?? []).flatMap(card => card.dimensions.flatMap(row => row.evidenceIds))]);
  const evidence = run.calls.filter(call => citedIds.has(call.id));
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>第${stage}阶段研究报告</title><style>body{max-width:1100px;margin:auto;padding:24px;font:15px/1.6 system-ui;color:#172033}pre{white-space:pre-wrap;overflow-wrap:anywhere}article,details{padding:12px;border:1px solid #cbd5e1;margin:12px 0}.warning{background:#fff4cf;padding:12px}</style></head><body><h1>第${stage}阶段研究报告 · 待人工审阅</h1><p class="warning">本报告仅覆盖已完成阶段，不代表最终审批、采购或上架授权。${run.mode === "fixture" ? "隔离样本，不代表真实市场。" : "数据不足之处保留待验证。"}</p><p>项目：${escape(run.id)} · 市场：${escape(run.marketplace)} · 保存版本：${run.revision}</p><p>${escape(run.requirement)}</p><p>${escape(result.summary)}</p>${result.candidates ? `<h2>候选方向</h2><ul>${result.candidates.map(row => `<li>${escape(row.name)} · ${escape(row.id)}</li>`).join("")}</ul>` : ""}<h2>结论与证据</h2>${result.claims.map(claim => `<article><p>${escape(claim.kind)} · ${escape(claim.text)}</p><p>${escape(claim.formula)} ${escape(claim.applicableDate)} ${escape(claim.sourceUrl)}</p>${claim.evidenceIds.map(id => `<a href="#e-${escape(id)}">${escape(id)}</a>`).join(" ")}</article>`).join("")}${reviewSection(result)}${decisionSection(result)}${landedCostSection(result)}<h2>原始证据</h2><p>请求时间不代表来源数据日期；样本不能等同于全市场。</p>${evidence.map(call => `<details id="e-${escape(call.id)}"><summary>${escape(call.tool)} · ${escape(call.requestedAt)} · ${escape(call.status)}</summary><pre>${escape(JSON.stringify(call, null, 2))}</pre></details>`).join("")}<h2>阶段预算与调用用量</h2>${creditSection(run)}<pre>${escape(JSON.stringify({ preview: researchBudgetPreview(run), usage: researchUsage(run), researchCredits: researchCreditUsage(run), creditAdjustments: run.creditAdjustments ?? [], skill: { name: run.skills[stage - 1]?.name, sha256: run.skills[stage - 1]?.sha256 } }, null, 2))}</pre></body></html>`;
}
