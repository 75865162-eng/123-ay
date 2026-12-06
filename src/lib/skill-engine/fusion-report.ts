/**
 * 开品文档融合渲染（纯函数，无网络/undici 依赖）。
 *
 * 把 LLM 综合后的 FusionDocument + 5 步真实报告，渲染成对标多宝鱼的单文件 HTML：
 * 决策摘要 → 10 章 AI 结论 → 显式假设沙盘 → 第 11 章来源与审计 → 原生数据附录。
 * AI 分析与原生数据分层标注；所有内容来自真实产物，渲染层不编造数字。
 */
import { FUSION_CHAPTERS, type FusionDocument, type FusionSource } from "./fusion-protocol";

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));

/** 轻量 markdown 渲染：只处理标题/表格/列表/加粗，输入先 escape，杜绝注入。 */
function markdownToHtml(markdown: string): string {
  const lines = String(markdown ?? "").split("\n");
  const out: string[] = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*\|/.test(line) && /\|\s*$/.test(line)) {
      closeList();
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`);
      continue;
    }
    const heading = line.match(/^(#{2,4})\s+(.*)$/);
    if (heading) { closeList(); const l = heading[1].length; out.push(`<h${l}>${inline(heading[2])}</h${l}>`); continue; }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${inline(bullet[1])}</li>`); continue; }
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${inline(numbered[1])}</li>`); continue; }
    if (!line.trim()) { closeList(); continue; }
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  const html = out.join("");
  // 连续 <tr> 包进表格
  return html.replace(/(?:<tr>[\s\S]*?<\/tr>)+/g, (block) => `<table><tbody>${block}</tbody></table>`);
}

function inline(text: string): string {
  return escape(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}

const NATURE_LABEL: Record<string, string> = {
  ai_analysis: "AI 分析结论",
  assumption: "假设情景",
  needs_data: "数据缺失",
};

export type FusionReportMeta = {
  requirement: string;
  marketplace: string;
  primaryAsin: string | null;
  discoveredAsins: string[];
  sources: FusionSource[];
  historyIds: Array<{ name: string; id: string | null }>;
  model: string;
  generatedAt: string;
  workflowErrors: Array<{ slug: string; message: string }>;
};

/** 渲染完整开品文档 HTML。 */
export function renderFusionReport(doc: FusionDocument, meta: FusionReportMeta): string {
  const chapterHtml = doc.chapters.map((ch) => {
    const def = FUSION_CHAPTERS.find((c) => c.n === ch.n);
    const srcNames = (def?.sources ?? []).map((i) => meta.sources[i]?.name).filter(Boolean).join("、");
    const natureClass = ch.dataNature === "needs_data" ? "needs" : ch.dataNature === "assumption" ? "assume" : "ai";
    return `<section id="ch-${ch.n}"><h2>${ch.n.toString().padStart(2, "0")} · ${escape(ch.title)}</h2>` +
      `<p class="src">依据步骤：${escape(srcNames || "工作流全局")} · 数据性质：<span class="tag ${natureClass}">${NATURE_LABEL[ch.dataNature] ?? ch.dataNature}</span></p>` +
      `<div class="md">${markdownToHtml(ch.markdown)}</div></section>`;
  }).join("");

  const assumptionHtml = doc.assumptionSandbox.length
    ? `<ol>${doc.assumptionSandbox.map((a) => `<li>${inline(a)}</li>`).join("")}</ol>`
    : '<p class="note">本轮成本/利润等情景推演已并入相关章节表格（“假设推演”标注），未单列沙盘条目；这些数字是推演值，不是工厂报价或工具取回的事实。</p>';

  const auditRows = meta.historyIds.map((h) =>
    `<tr><td>${escape(h.name)}</td><td>${h.id ? escape(h.id) : "NEEDS_DATA（历史未落库）"}</td></tr>`,
  ).join("");

  // 第 11 章：来源与审计，自动生成，含 5 步历史 id、模型、时间、失败步骤。
  const chapter11 = `<section id="ch-11"><h2>11 · 来源与审计</h2>` +
    `<p class="note">本章由系统自动生成，不经过 LLM 改写。下列记录了本文档综合的原始步骤与模型，可逐项回看。</p>` +
    `<table><thead><tr><th>分析步骤</th><th>运行历史 ID</th></tr></thead><tbody>${auditRows}</tbody></table>` +
    `<p>综合模型：${escape(meta.model)} · 生成时间：${escape(meta.generatedAt)} · 目标市场：${escape(meta.marketplace)} · 主竞品 ASIN：${escape(meta.primaryAsin ?? "NEEDS_DATA")}</p>` +
    (meta.workflowErrors.length
      ? `<p class="warning">以下步骤未成功，相关章节可能标注 NEEDS_DATA：${meta.workflowErrors.map((e) => `${escape(e.slug)}（${escape(e.message)}）`).join("；")}</p>`
      : "") +
    `</section>`;

  // 原生数据附录：5 步报告原文，明确标注“未经 AI 转述”，供逐项核对。
  const appendix = meta.sources.map((s, i) =>
    `<details id="src-${i + 1}"><summary>步骤 ${i + 1} · ${escape(s.name)}（${escape(s.slug)}）原文</summary>` +
    `<p class="note">以下为该步骤 Skill 产出的原始报告，数字来自工具取回；上方 11 章为 LLM 综合结论，请以本节核对。</p>` +
    `<div class="md">${markdownToHtml(s.markdown)}</div></details>`,
  ).join("");

  const nav = FUSION_CHAPTERS.map((c) => `<a href="#ch-${c.n}">${c.n.toString().padStart(2, "0")} ${escape(c.title)}</a>`).join("") +
    `<a href="#assumptions">假设沙盘</a><a href="#ch-11">11 来源与审计</a><a href="#appendix">原生数据附录</a>`;

  const verdictClass = doc.verdict === "GO" ? "go" : doc.verdict === "NO_GO" ? "nogo" : "validate";

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">` +
    `<title>${escape(doc.title)}</title><style>` +
    `body{max-width:1120px;margin:auto;padding:24px;color:#172033;font:15px/1.7 system-ui,sans-serif}` +
    `h1{font-size:26px}h2{font-size:20px;margin-top:36px;border-bottom:2px solid #e2e8f0;padding-bottom:6px}` +
    `h3{font-size:16px}h4{font-size:14px}nav{display:flex;flex-wrap:wrap;gap:12px;padding:14px;background:#eef2f7;border-radius:8px}` +
    `nav a{font-size:13px;color:#1d4ed8;text-decoration:none}a{color:#1d4ed8}` +
    `table{width:100%;border-collapse:collapse;margin:14px 0}td,th{padding:9px 10px;border:1px solid #cbd5e1;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f7}` +
    `section{margin:24px 0}.src{color:#475569;font-size:13px}.note{color:#475569;font-size:13px}.warning{padding:12px;background:#fff4cf;border-radius:6px}` +
    `.tag{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px}.tag.ai{background:#e0f2fe;color:#075985}.tag.assume{background:#fef3c7;color:#92400e}.tag.needs{background:#fee2e2;color:#991b1b}` +
    `.verdict{display:inline-block;padding:6px 14px;border-radius:8px;font-weight:700}.verdict.go{background:#dcfce7;color:#166534}.verdict.nogo{background:#fee2e2;color:#991b1b}.verdict.validate{background:#fef3c7;color:#92400e}` +
    `.exec{background:#f8fafc;border-left:4px solid #2563eb;padding:14px 18px;border-radius:6px}` +
    `details{border:1px solid #cbd5e1;padding:12px;margin:10px 0;border-radius:6px}code{background:#f1f5f9;padding:1px 4px;border-radius:4px}` +
    `ul{padding-left:22px}li{margin:4px 0}@media print{body{max-width:none;padding:0}nav{display:none}details{break-inside:avoid}` +
    `details[open] .md{display:block}section{break-inside:avoid}}` +
    `</style></head><body>` +
    `<h1>${escape(doc.title)}</h1>` +
    `<p>目标市场：${escape(meta.marketplace)} · 需求方向：${escape(meta.requirement)} · 主竞品 ASIN：${escape(meta.primaryAsin ?? "NEEDS_DATA")} · 竞品 ASIN：${escape(meta.discoveredAsins.join("、") || "NEEDS_DATA")}</p>` +
    `<p><span class="verdict ${verdictClass}">结论：${escape(doc.verdict)}</span></p>` +
    `<div class="exec"><strong>决策摘要（AI 综合）</strong><div class="md">${markdownToHtml(doc.executiveSummary)}</div></div>` +
    `<nav>${nav}</nav>` +
    chapterHtml +
    `<section id="assumptions"><h2>显式假设沙盘</h2><p class="note">下列为未被真实数据证实的情景假设，不得当作事实用于下单；核实后回填。</p>${assumptionHtml}</section>` +
    chapter11 +
    `<section id="appendix"><h2>证据附录 · 原生数据（未经 AI 转述）</h2><p class="note">本节为 5 步 Skill 的原始产出，数字来自工具取回或如实标注 NEEDS_DATA，用于逐项核对上方 AI 结论。</p>${appendix}</section>` +
    `</body></html>`;
}
