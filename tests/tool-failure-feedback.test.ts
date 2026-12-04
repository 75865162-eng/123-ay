import assert from "node:assert/strict";
import test from "node:test";
import { toolFailureFeedback } from "@/lib/ai-chat/tool-failure-feedback";

test("参数错误回传具体字段原因并允许自修正重试", () => {
  const fb = toolFailureFeedback("sellersprite__asin_list", {
    code: "INVALID_TOOL_ARGUMENTS",
    detail: "SCHEMA_REQUIRED:$.asin",
  });
  assert.equal(fb.retryable, true);
  assert.match(fb.content, /asin/);
  assert.match(fb.content, /修正/);
  assert.match(fb.content, /重新调用/);
  // 仍要求诚实，不编造
  assert.match(fb.content, /不要编造/);
});

test("无 detail 的参数错误也给修正指引", () => {
  const fb = toolFailureFeedback("xiyou__search_products", { code: "INVALID_TOOL_ARGUMENTS" });
  assert.equal(fb.retryable, true);
  assert.match(fb.content, /参数签名/);
  assert.match(fb.content, /修正/);
});

test("UNSUPPORTED_SCHEMA 视为可修正参数错误", () => {
  const fb = toolFailureFeedback("t", { code: "UNSUPPORTED_TOOL_SCHEMA", detail: "SCHEMA_UNSUPPORTED:foo" });
  assert.equal(fb.retryable, true);
  assert.match(fb.content, /foo/);
});

test("工具不可用/未授权为不可修正，明确告知不可得", () => {
  const fb = toolFailureFeedback("erp__ads", { code: "RUNTIME_TOOL_UNAVAILABLE_OR_FORBIDDEN" });
  assert.equal(fb.retryable, false);
  assert.match(fb.content, /不可用或未授权/);
  assert.match(fb.content, /不要编造/);
});

test("Schema 已变更为不可修正，不猜测新参数", () => {
  const fb = toolFailureFeedback("t", { code: "APPROVED_SCHEMA_CHANGED" });
  assert.equal(fb.retryable, false);
  assert.match(fb.content, /不猜测新参数/);
});

test("其他未知错误为不可修正", () => {
  const fb = toolFailureFeedback("t", { code: "TOOL_FAILED" });
  assert.equal(fb.retryable, false);
  assert.match(fb.content, /不要编造/);
});
