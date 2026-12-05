/**
 * 开品文档工作流编排器（纯编排逻辑）。
 *
 * 设计：只负责“按什么顺序跑、上游 ASIN 怎么传给下游、失败怎么隔离”，
 * 不负责真正跑 Skill（由 API 层注入 StepExecutor 调 runSkill）。
 * 这样编排规则可独立单测，也不 import undici 链路（避免 File is not defined）。
 *
 * 数据纪律：ASIN 只从上游报告真实文本提取；没有就写 NEEDS_DATA 策略，绝不编造。
 */
import { extractAsins, pickPrimaryAsin } from "./asin-extract";
import type { StructuredReport } from "./types";

export const PRODUCT_WORKFLOW_SLUG = "product-development";

/** 开品文档 5 步链，与 workflows-zh.json 的「从选品到开品文档」一致。 */
export const PRODUCT_WORKFLOW_STEPS = [
  { slug: "amazon-niche-finder", name: "细分市场发现", needsAsin: false },
  { slug: "amazon-product-research", name: "产品深度研究", needsAsin: true },
  { slug: "amazon-review-analyzer", name: "差评痛点分析", needsAsin: true },
  { slug: "tariff-calculator-amazon", name: "关税与到岸成本", needsAsin: true },
  { slug: "amazon-product-selection", name: "候选评分与利润测算", needsAsin: true },
] as const;

export type WorkflowStepDef = (typeof PRODUCT_WORKFLOW_STEPS)[number];

export type StepExecutorArgs = {
  slug: string;
  name: string;
  inputs: Record<string, string>;
  index: number;
};

export type StepExecution = {
  report: StructuredReport;
  downloadId: string;
  historyId: string | null;
};

/** 由 API 层注入：真正执行单个 skill（runSkill + 落库）。 */
export type StepExecutor = (args: StepExecutorArgs) => Promise<StepExecution>;

export type WorkflowEvent =
  | { type: "step_start"; index: number; slug: string; name: string }
  | { type: "step_done"; index: number; slug: string; name: string; asins: string[]; digits: number }
  | { type: "step_error"; index: number; slug: string; name: string; message: string }
  | { type: "handoff"; from: string; to: string; asin: string | null; asinCount: number };

export type WorkflowStepResult = {
  slug: string;
  name: string;
  inputs: Record<string, string>;
  report?: StructuredReport;
  downloadId?: string;
  historyId?: string | null;
  asins: string[];
  error?: string;
};

export type WorkflowResult = {
  steps: WorkflowStepResult[];
  discoveredAsins: string[];
  primaryAsin: string | null;
  errors: Array<{ slug: string; message: string }>;
};

/** 构造某一步的输入：把上游发现的 ASIN 注入 needsAsin 的下游步骤。 */
export function buildStepInputs(
  baseInputs: Record<string, string>,
  step: WorkflowStepDef,
  upstreamAsins: string[],
  primaryAsin: string | null,
): Record<string, string> {
  const inputs: Record<string, string> = { ...baseInputs };
  if (step.needsAsin && primaryAsin) inputs.asin = primaryAsin;
  // 把上游 ASIN 上下文并入 brief，让报告生成 LLM 也知道聚焦对象（取数器另从 inputs.asin 读）。
  if (upstreamAsins.length) {
    const asinContext = `工作流上游发现的相关竞品 ASIN：${upstreamAsins.join("、")}。` +
      (primaryAsin ? `本步骤聚焦主竞品 ${primaryAsin}。` : "上游未选出唯一主 ASIN，请标注范围。");
    inputs.brief = [inputs.brief?.trim(), asinContext].filter(Boolean).join("；");
  }
  return inputs;
}

/**
 * 顺序执行 5 步：niche-finder 先找竞品 ASIN，注入下游 4 步。
 * 单步失败被隔离（记录 error 后继续），不让整个工作流崩掉；缺 ASIN 时下游如实降级。
 */
export async function runProductDevelopmentWorkflow(
  baseInputs: Record<string, string>,
  deps: {
    executeStep: StepExecutor;
    emit?: (event: WorkflowEvent) => void;
  },
): Promise<WorkflowResult> {
  const steps: WorkflowStepResult[] = [];
  const errors: Array<{ slug: string; message: string }> = [];
  let discoveredAsins: string[] = [];
  let primaryAsin: string | null = null;

  for (let index = 0; index < PRODUCT_WORKFLOW_STEPS.length; index++) {
    const step = PRODUCT_WORKFLOW_STEPS[index];
    const inputs = buildStepInputs(baseInputs, step, discoveredAsins, primaryAsin);
    deps.emit?.({ type: "step_start", index, slug: step.slug, name: step.name });
    try {
      const execution = await deps.executeStep({ slug: step.slug, name: step.name, inputs, index });
      const asins = extractAsins(execution.report.markdown);
      // 累积上游真实 ASIN；主 ASIN 一旦选定不再被下游回显覆盖。
      if (asins.length) {
        discoveredAsins = Array.from(new Set([...discoveredAsins, ...asins]));
        if (!primaryAsin) primaryAsin = pickPrimaryAsin(execution.report.markdown);
      }
      const digits = (execution.report.markdown.match(/[0-9]/g) ?? []).length;
      steps.push({ slug: step.slug, name: step.name, inputs, report: execution.report, downloadId: execution.downloadId, historyId: execution.historyId, asins });
      deps.emit?.({ type: "step_done", index, slug: step.slug, name: step.name, asins, digits });
    } catch (error) {
      const message = error instanceof Error ? error.message : "步骤执行失败";
      errors.push({ slug: step.slug, message });
      steps.push({ slug: step.slug, name: step.name, inputs, asins: [], error: message });
      deps.emit?.({ type: "step_error", index, slug: step.slug, name: step.name, message });
    }
    const next = PRODUCT_WORKFLOW_STEPS[index + 1];
    if (next) {
      deps.emit?.({ type: "handoff", from: step.slug, to: next.slug, asin: primaryAsin, asinCount: discoveredAsins.length });
    }
  }

  return { steps, discoveredAsins, primaryAsin, errors };
}
