/**
 * 从上游 Skill 报告文本中提取真实 ASIN，供开品工作流把竞品 ASIN 传给下游 Skill。
 *
 * 纯函数，不依赖运行时/网络，便于单测。只做正则提取，不编造、不补全：
 * 报告里没出现的 ASIN 一律不返回，缺失由调用方用 NEEDS_DATA 表达。
 */

const ASIN_RE = /\bB0[A-Z0-9]{8}\b/g;

/** 提取报告中出现的全部唯一 ASIN，保持首次出现顺序。 */
export function extractAsins(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of String(text ?? "").match(ASIN_RE) ?? []) {
    if (!seen.has(match)) {
      seen.add(match);
      out.push(match);
    }
  }
  return out;
}

/**
 * 选出主 ASIN：出现次数最多者（头部竞品通常被反复引用），平局取首次出现者。
 * 没有 ASIN 时返回 null，由调用方决定后续策略，绝不猜测。
 */
export function pickPrimaryAsin(text: string): string | null {
  const source = String(text ?? "");
  const frequency = new Map<string, number>();
  for (const match of source.match(ASIN_RE) ?? []) {
    frequency.set(match, (frequency.get(match) ?? 0) + 1);
  }
  const asins = extractAsins(source);
  if (!asins.length) return null;
  return asins.reduce((best, asin) =>
    (frequency.get(asin) ?? 0) > (frequency.get(best) ?? 0) ? asin : best,
  );
}

/**
 * 从一份 StructuredReport 提取 ASIN：同时扫 markdown 正文和结构化 rows 的所有单元格。
 *
 * 背景（实测踩坑）：niche-finder / product-research 的竞品 ASIN 常只出现在 rows 的商品明细表里，
 * markdown 正文改写为“已获取5个ASIN详情”这类描述、不含 ASIN 字面量。旧链路只扫 markdown，
 * 导致编排器全程 discoveredAsins=[]、primaryAsin=null，报告头部写 NEEDS_DATA，
 * 而下游 4 步也拿不到 ASIN 聚焦——尽管报告里明明有 12 个真实 ASIN。此处补齐 rows 扫描。
 */
export type AsinReportLike = {
  markdown: string;
  rows?: Array<Record<string, string | number | null>>;
};

function asinSearchText(report: AsinReportLike): string {
  const cells = (report.rows ?? []).flatMap((row) =>
    Object.values(row).map((value) => (value == null ? "" : String(value))),
  );
  return [String(report.markdown ?? ""), ...cells].join("\n");
}

/** 从报告的 markdown + rows 提取全部唯一 ASIN（保持首次出现顺序）。 */
export function extractAsinsFromReport(report: AsinReportLike): string[] {
  return extractAsins(asinSearchText(report));
}

/** 从报告的 markdown + rows 选主 ASIN（出现频次最高，平局取首次）。 */
export function pickPrimaryAsinFromReport(report: AsinReportLike): string | null {
  return pickPrimaryAsin(asinSearchText(report));
}
