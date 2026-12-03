import type { PermissionAction } from "@/lib/accounts/permissions";

/** Explicit credential grants. Existing Amazon tool grants never imply these. */
export const researchToolActions = {
  workflow_sync_review: "view",
  workflow_sync_confirm: "approve",
  research_start: "create",
  research_read: "view",
  research_evidence: "view",
  research_list: "view",
  research_step: "edit",
  research_confirm: "approve",
  research_record_charge: "approve",
  research_pause: "edit",
  research_resume: "edit",
  research_recover: "edit",
  research_cancel: "edit",
  research_export: "export",
  // 广告写回工具：显式独立授权，不随只读工具继承；两层确认（chat approve + sellfox approve）。
  write_capabilities: "view",
  ads_proposal_generate: "create",
  ads_proposal_review: "view",
  ads_proposal_execute: "approve",
} as const satisfies Record<string, PermissionAction>;
export type ResearchToolName = keyof typeof researchToolActions;
/** 能力发现工具（只读）：任何有效凭证可调用，不要求写授权。 */
export const liliCapabilityToolName = "write_capabilities";
/** 真正会写（需独立写授权）的工具名集合：用于 initialize 声明 writeEnabled 与默认拒绝只读凭证。 */
export const liliWriteToolNames = new Set(["ads_proposal_generate", "ads_proposal_review", "ads_proposal_execute"]);
export const researchCredentialTools = [
  ["workflow_sync_review", "Lili 工作流：对话预览本人同步申请"],
  ["workflow_sync_confirm", "Lili 工作流：对话批准并应用本人同步申请"],
  ["research_start", "Lili 开品：创建研究（真实调用仍需审批）"],
  ["research_list", "Lili 开品：查询本人任务历史"],
  ["research_evidence", "Lili 开品：分页读取本人原始证据"],
  ["research_read", "Lili 开品：读取本人研究"],
  ["research_confirm", "Lili 开品：保存用户在对话中的明确确认"],
  ["research_record_charge", "Lili 开品：保存明确确认的研究积分费用凭据"],
  ["research_step", "Lili 开品：推进研究（不能批准人工节点）"],
  ["research_pause", "Lili 开品：暂停本人研究"],
  ["research_resume", "Lili 开品：恢复暂停（不执行请求）"],
  ["research_recover", "Lili 开品：恢复失败（不重放请求）"],
  ["research_cancel", "Lili 开品：取消本人研究"],
  ["research_export", "Lili 开品：保存已确认的 HTML 报告"],
  ["ads_proposal_generate", "多宝鱼式广告写回：生成可审计优化方案（仅 PENDING，不写店铺）"],
  ["ads_proposal_review", "多宝鱼式广告写回：预览执行计划与诚实写能力（无副作用）"],
  ["ads_proposal_execute", "多宝鱼式广告写回：人类确认后走 fail-closed 闸门（当前版本恒未执行）"],
] as const;
export function isResearchTool(name: string): name is ResearchToolName {
  return Object.hasOwn(researchToolActions, name);
}

// 写工具的展示层权限沿用 agents 模块（与 research 工具同口径，已验证可工作）；
// 真实写权限由 write-chat-server 的 requireApiPermission("sellfox", view/edit/approve) 独立二次把关。
export const liliToolModule = (name: string) => name.startsWith("workflow_sync_") ? "operations" : "agents";
