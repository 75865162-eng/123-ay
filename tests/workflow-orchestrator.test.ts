import test from "node:test";
import assert from "node:assert/strict";
import {
  PRODUCT_WORKFLOW_STEPS, buildStepInputs, runProductDevelopmentWorkflow, DISCOVERY_RETRY_HINT,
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

test("发现步骤报告成功但0 ASIN时自动重试一次，重试brief带强化指令", async () => {
  const events: WorkflowEvent[] = [];
  let discoverCalls = 0;
  const executeStep = async (args: StepExecutorArgs) => {
    if (args.index === 0) {
      discoverCalls++;
      // 首次无 ASIN、只复述任务；重试时带上真实 ASIN。
      const markdown = discoverCalls === 1
        ? "本地数据集状态与行数，沙盒需求/竞争均为 NEEDS_DATA。"
        : "竞品 Easton B00IEPFDLO $24.72；Legend B08HN3XQQP $45.50。";
      return { report: { title: args.name, markdown, rows: [] }, downloadId: `d${args.index}`, historyId: `h${args.index}` };
    }
    return { report: { title: args.name, markdown: `分析 ${args.inputs.asin ?? "无ASIN"}。`, rows: [] }, downloadId: `d${args.index}`, historyId: null };
  };
  const result = await runProductDevelopmentWorkflow(base, { executeStep, emit: (e) => events.push(e) });
  assert.equal(discoverCalls, 2, "首步应被重试一次");
  assert.deepEqual(result.discoveredAsins, ["B00IEPFDLO", "B08HN3XQQP"]);
  assert.equal(result.primaryAsin, "B00IEPFDLO");
  assert.ok(events.some((e) => e.type === "retry" && e.attempt === 2 && e.reason === "NO_ASIN_IN_REPORT"));
  // 重试报告被采用（含真实 ASIN），下游拿到主 ASIN。
  const first = result.steps[0];
  assert.match(first.report?.markdown ?? "", /B00IEPFDLO/);
  assert.equal(result.steps[4].inputs.asin, "B00IEPFDLO");
});

test("发现步骤两次都无 ASIN 时如实降级，不编造、下游无 asin", async () => {
  let discoverCalls = 0;
  const executeStep = async (args: StepExecutorArgs) => {
    if (args.index === 0) { discoverCalls++; }
    return { report: { title: args.name, markdown: "均为 NEEDS_DATA，无竞品数据。", rows: [] }, downloadId: `d${args.index}`, historyId: null };
  };
  const result = await runProductDevelopmentWorkflow(base, { executeStep });
  assert.equal(discoverCalls, 2, "仍重试一次但不无限重试");
  assert.deepEqual(result.discoveredAsins, []);
  assert.equal(result.primaryAsin, null);
  assert.equal(result.steps[4].inputs.asin, undefined, "下游不编造 asin");
});

test("关闭重试(maxDiscoveryAttempts=1)时首步只跑一次", async () => {
  let discoverCalls = 0;
  const executeStep = async (args: StepExecutorArgs) => {
    if (args.index === 0) { discoverCalls++; }
    return { report: { title: args.name, markdown: "无 ASIN。", rows: [] }, downloadId: `d${args.index}`, historyId: null };
  };
  await runProductDevelopmentWorkflow(base, { executeStep, maxDiscoveryAttempts: 1 });
  assert.equal(discoverCalls, 1);
});

test("DISCOVERY_RETRY_HINT 强调必须用搜索工具取真实ASIN且禁止复述", () => {
  assert.match(DISCOVERY_RETRY_HINT, /搜索工具/);
  assert.match(DISCOVERY_RETRY_HINT, /3–5 个真实 ASIN/);
  assert.match(DISCOVERY_RETRY_HINT, /禁止.*复述/);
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
