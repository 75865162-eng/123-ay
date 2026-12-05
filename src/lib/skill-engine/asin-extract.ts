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
