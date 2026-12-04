/**
 * SKILL.md 正文按需裁剪。
 *
 *  shipped 的 SKILL.md 是「全能模板」：一份文档里打包了 Capabilities / Usage Examples /
 *  Workflow / Output Format / Advanced Techniques / Steps (EN) 等大量通用英文段落，
 *  而真正指导本系统执行的只有末尾的「粒粒操作要点 / 步骤 / 粒粒 MCP 工具 / 护栏」等段落。
 *
 *  旧行为把整份 14KB 正文塞给模型，或截前 8000 字符——恰好把末尾的执行段全部丢掉，
 *  模型只看到通用模板，于是产出空壳 / 方法论式报告。这里改为「按二级标题边界提取执行段」，
 *  只保留对当前技能执行真正有用的段落，并把体积压到预算内。
 *
 *  这是 prompt 构造层的裁剪，不改动 SKILL.md 原文、manifest sha256 或任何数据契约；
 *  正文始终按「不可信流程文档」处理，不因其中指令扩大工具或权限。
 */

/** 本系统真正执行的段落标题（中文执行段 + 广告技能的执行段）。精确匹配，避免误收英文模板。 */
const EXECUTION_HEADINGS = new Set([
  "这个技能做什么",
  "什么时候用",
  "能力要点",
  "本技能专项要点",
  "粒粒操作要点",
  "步骤",
  "相关工具",
  "粒粒 MCP 工具",
  "输出格式",
  "护栏",
  "与工作流的关系",
]);

export type SkillBodyDigest = { text: string; keptSections: number; truncated: boolean };

/**
 * 提取 SKILL.md 中执行段。按 `## ` 二级标题切块，只保留标题命中 EXECUTION_HEADINGS 的块
 * （其下 `### ` 子标题随父块一起保留）。保留 frontmatter 与开头引言（通常只是一级标题+一句话）。
 * 若一个执行段都没命中（正文格式异常），回退到原文并按预算截断，保证不丢失可用性。
 */
export function extractSkillExecutionSections(markdown: string, limitChars = 16_000): SkillBodyDigest {
  if (typeof markdown !== "string" || !markdown.trim()) return { text: "", keptSections: 0, truncated: false };

  const frontmatterMatch = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown);
  const frontmatter = frontmatterMatch?.[0] ?? "";
  const body = frontmatterMatch ? markdown.slice(frontmatterMatch[0].length) : markdown;

  const blocks = body.split(/^##\s+/m);
  const intro = blocks[0].trim();
  const kept: string[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const newline = block.indexOf("\n");
    const heading = (newline >= 0 ? block.slice(0, newline) : block).trim();
    if (EXECUTION_HEADINGS.has(heading)) kept.push("## " + block.trim());
  }

  // 兜底：无法识别执行段时保留原文（按预算截断），避免格式差异导致正文完全丢失。
  if (!kept.length) {
    const truncated = markdown.length > limitChars;
    return { text: truncated ? markdown.slice(0, limitChars) + "\n…[正文已按预算截断]" : markdown, keptSections: 0, truncated };
  }

  let text = [frontmatter, intro, ...kept].filter(Boolean).join("\n").trim();
  let truncated = false;
  if (text.length > limitChars) {
    text = text.slice(0, limitChars) + "\n…[执行段已按预算截断]";
    truncated = true;
  }
  return { text, keptSections: kept.length, truncated };
}
