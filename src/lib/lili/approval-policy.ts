/** Host policy accompanies original SOPs; never rewrites supplier instructions or invents executors. */
export const liliApprovalPolicy = {
  version: 1, channel: "codex_chat", approvalUnit: "specific_task_plan",
  repeatApprovalWithinScope: false, browserRequired: false,
  scopeChangesRequireChatConfirmation: true, businessChoicesRequireHumanReply: true,
  unsupportedExecution: "report_in_chat_without_dispatch",
} as const;
