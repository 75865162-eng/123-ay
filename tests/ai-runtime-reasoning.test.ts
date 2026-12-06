import assert from "node:assert/strict";
import test from "node:test";
import { buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import type { AiModelSettings } from "@/lib/ai-settings";

const gpt55: Pick<AiModelSettings, "baseUrl" | "provider" | "model"> = {
  baseUrl: "https://api.togoapi.com/v1",
  provider: "togoapi",
  model: "gpt-5.5",
};

test("gpt-5.5 默认仍用 xhigh 推理强度（不影响单 skill 报告生成）", () => {
  const opts = buildResponsesRequestOptions(gpt55) as { reasoning?: { effort?: string } };
  assert.equal(opts.reasoning?.effort, "xhigh");
});

test("显式指定 medium 时降档（融合汇总避免网关 524）", () => {
  const opts = buildResponsesRequestOptions(gpt55, { reasoningEffort: "medium" }) as {
    reasoning?: { effort?: string };
  };
  assert.equal(opts.reasoning?.effort, "medium");
});

test("非 gpt-5.5 模型不带 reasoning 字段", () => {
  const opts = buildResponsesRequestOptions({ ...gpt55, model: "gpt-4.1" }) as {
    reasoning?: { effort?: string };
  };
  assert.equal(opts.reasoning, undefined);
});
