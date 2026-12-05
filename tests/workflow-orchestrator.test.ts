import test from "node:test";
import assert from "node:assert/strict";
import {
  PRODUCT_WORKFLOW_STEPS, buildStepInputs, runProductDevelopmentWorkflow,
  type StepExecutorArgs, type WorkflowEvent,
} from "@/lib/skill-engine/workflow-orchestrator";

const base = { marketplace: "US", dateRange: "last30days", brief: "三管腰挂箭袋" };

test("buildStepInputs 把主 ASIN 注入 needsAsin 步骤，首步不注入", () => {
  const first = PRODUCT_WORKFLOW_STEPS[0];
  const downstream = PRODUCT_WORKFLOW_STEPS[2];
  const firstInputs = buildStepInputs(base, first, ["B00IEPFDLO"], "B00IEPFDLO");
  const downInputs = buildStepInputs(base, downstream, ["B00IEPFDLO", "B08HN3XQQP"], "B00IEPFDLO");
  assert.equal(firstInputs.asin, undefined, "niche-finder 是找 ASIN 的步骤，不应预置 ASIN");
  assert.equal(downInputs.asin, "B00IEPFDLO");
  assert.match(downInputs.brief ?? "", /B08HN3XQQP/);
  assert.match(downInputs.brief ?? "", /聚焦主竞品 B00IEPFDLO/);
});

test("buildStepInputs 无上游 ASIN 时不编造 asin", () => {
  const down = buildStepInputs(base, PRODUCT_WORKFLOW_STEPS[2], [], null);
  assert.equal(down.asin, undefined);
  assert.equal(down.brief, base.brief);
});

test("编排器把 niche-finder 找到的 ASIN 传给下游全部 4 步，且主 ASIN 稳定", async () => {
  const seen: string[] = [];
  const events: WorkflowEvent[] = [];
  const executeStep = async (args: StepExecutorArgs) => {
    seen.push(`${args.slug}:${args.inputs.asin ?? "-"}`);
    const markdown = args.index === 0
      ? "候选 Easton B00IEPFDLO $24.72；B00IEPFDLO 评论987；Legend B08HN3XQQP。"
      : `分析 ${args.inputs.asin ?? "无ASIN"} 的价格与评价。`;
    return { report: { title: args.name, markdown, rows: [] }, downloadId: `d${args.index}`, historyId: `h${args.index}` };
  };
  const result = await runProductDevelopmentWorkflow(base, { executeStep, emit: (e) => events.push(e) });
  assert.equal(result.steps.length, 5);
  assert.deepEqual(result.discoveredAsins, ["B00IEPFDLO", "B08HN3XQQP"]);
  assert.equal(result.primaryAsin, "B00IEPFDLO");
  assert.equal(seen[0], "amazon-niche-finder:-");
  for (let i = 1; i < 5; i++) assert.ok(seen[i].endsWith(":B00IEPFDLO"), `下游第${i}步应收到主 ASIN`);
  assert.ok(events.some((e) => e.type === "handoff"));
});

test("单步失败被隔离，工作流继续且如实记录错误", async () => {
  const executeStep = async (args: StepExecutorArgs) => {
    if (args.slug === "amazon-product-research") throw new Error("MCP_FAILED");
    return { report: { title: args.name, markdown: `B00IEPFDLO 数据 ${args.index}`, rows: [] }, downloadId: `d${args.index}`, historyId: null };
  };
  const result = await runProductDevelopmentWorkflow(base, { executeStep });
  assert.equal(result.steps.length, 5);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].slug, "amazon-product-research");
  assert.ok(result.steps.find((s) => s.slug === "amazon-product-research")?.error);
  // 失败步没有报告，但后续步骤仍拿到首步的 ASIN。
  const selection = result.steps.find((s) => s.slug === "amazon-product-selection");
  assert.equal(selection?.inputs.asin, "B00IEPFDLO");
});
