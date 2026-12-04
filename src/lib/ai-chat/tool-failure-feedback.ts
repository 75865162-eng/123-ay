/**
 * 工具调用失败后回传给模型的提示词：把「具体哪个字段错了」如实说清楚，让模型能自修正重试，
 * 而不是用一句「数据不可得」直接掐断 MCP 规范要求的 self-correction 机会。
 *
 * 依据：MCP Tools 规范（Clients SHOULD provide tool execution errors to language models
 * to enable self-correction）——参数类错误是可操作的、应回传细节；工具不可用/授权失效/
 * Schema 已变更属于不可修正类，才如实告知不可得。金额/高精度值保持字符串原样，不改数据。
 */
export type ToolFailureInfo = { code: string; detail?: string };

const PARAM_ERRORS = new Set(["INVALID_TOOL_ARGUMENTS", "UNSUPPORTED_TOOL_SCHEMA"]);

export function toolFailureFeedback(toolName: string, failure: ToolFailureInfo): { content: string; retryable: boolean } {
  const { code, detail } = failure;
  if (PARAM_ERRORS.has(code)) {
    const reason = detail ? `具体原因：${detail}。` : "";
    return {
      retryable: true,
      content: `${toolName} 参数未通过校验。${reason}请对照上方「可用工具」的参数签名修正 arguments 后重新调用本工具（检查必填字段、类型、枚举值、字段名拼写，金额/高精度值保持字符串原样）。修正后仍失败，再如实说明该数据不可得，不要编造数字。`,
    };
  }
  if (code === "RUNTIME_TOOL_UNAVAILABLE_OR_FORBIDDEN") {
    return { retryable: false, content: `${toolName} 当前不可用或未授权（${code}），请如实说明该数据不可得，不要编造，也不要换个伪造的工具名重试。` };
  }
  if (code === "APPROVED_SCHEMA_CHANGED") {
    return { retryable: false, content: `${toolName} 的参数签名已更新（${code}），本轮不猜测新参数；请如实说明该数据不可得，不要编造。` };
  }
  return { retryable: false, content: `${toolName} 调用失败（${code}）。请如实说明该数据不可得，不要编造数字。` };
}
