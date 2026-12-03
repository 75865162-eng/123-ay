/**
 * Sellfox 广告写回 MCP 工具（协议层，诚实闸门）。
 *
 * 设计事实边界（与 ads-write.ts / host-page-ads.ts 一致，2026-12-04）：
 * - 生产无 Amazon Ads 真实写回 transport（ads-client.ts 明确 NOT_IMPLEMENTED），无写开关。
 * - 本模块不伪造成功：review 只返回执行计划摘要；execute 复用 buildAdsBidPlan + decideAdsExecution，
 *   在当前版本恒返回 applied=0 + NOT_ENABLED / NOT_IMPLEMENTED，绝不写库为 EXECUTED。
 * - 两段式确认（review→execute）与 workflow_sync_review/confirm 同构：digest + revision + 人类确认引用，
 *   任一项不匹配即 STALE_PLAN，拒绝执行。
 *
 * 与多宝鱼的差别仅在底层 transport 未接（基础设施事实），协议/确认/审计/权限均对齐。
 */
import type { ObjectJson, ToolDefinition } from "@/lib/selection-research/types";
import { rejectCredentials, validate } from "@/lib/selection-research/schema";
import {
  adsWriteCapability, buildAdsBidPlan, decideAdsExecution, adsWriteIdempotencyKey,
  type WritableProposal, type AdsExecutionResult,
} from "./ads-write";

const workspaceId = { type: "string", minLength: 1, maxLength: 100 };
const proposalId = { type: "string", minLength: 1, maxLength: 100 };
const digest = { type: "string", pattern: "^[a-f0-9]{64}$" };

/** 三个广告写工具。所有 annotations 明确 readOnlyHint:false，供 MCP 客户端展示写风险。 */
export const adsWriteMcpTools: ToolDefinition[] = [
  {
    name: "write_capabilities",
    description: "List the HONEST write capabilities of this MCP connection. Each domain reports its real status: 'protocol_ready_transport_not_implemented' (proposal/approval/audit exist, but no real Amazon write transport — execute returns NOT_IMPLEMENTED and NOTHING is written), 'ready' (a real verified executor exists), or 'not_implemented' (no executor; never claim execution). Call this before planning any store change so you never invent a capability. No side effects. Requires valid Bearer identity.",
    inputSchema: { type: "object", properties: { workspaceId }, required: ["workspaceId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "ads_proposal_generate",
    description: "Generate auditable Amazon ads optimization proposals (LOWER_BID/RAISE_BID/PAUSE with bidMultiplier) for this credential's scoped stores. Read-only market signal; creates only PENDING proposals for later human review. No external write, no bid change. Requires sellfox edit permission and an explicit ads_proposal_generate credential grant.",
    inputSchema: { type: "object", properties: { workspaceId, days: { type: "integer", minimum: 1, maximum: 90 } }, required: ["workspaceId"], additionalProperties: false },
    annotations: { readOnlyHint: false },
  },
  {
    name: "ads_proposal_review",
    description: "Preview the exact execution plan for a set of APPROVED ads proposals in this credential's scope. Returns the deterministic change digest, base revision, per-item READY/SKIPPED verdict, and the HONEST write capability (NOT_ENABLED / NOT_IMPLEMENTED). No dispatch, no write, no state change. Present the plan and capability in chat before requesting one human confirmation. Requires sellfox view permission and an explicit ads_proposal_review credential grant.",
    inputSchema: { type: "object", properties: { workspaceId, ids: { type: "array", items: proposalId, minItems: 1, maxItems: 200 } }, required: ["workspaceId", "ids"], additionalProperties: false },
    annotations: { readOnlyHint: false },
  },
  {
    name: "ads_proposal_execute",
    description: "After the human explicitly approves the exact ads_proposal_review plan in chat, pass its expectedDigest/expectedRevision and quote the human reply. This calls the SAME fail-closed write gate as the ERP UI: in the current build there is no Amazon Ads write transport, so every item returns NOT_IMPLEMENTED/NOT_ENABLED with applied=0 and NOTHING is written or sent. Never invent human consent and never claim a bid was changed. Requires sellfox approve permission and an explicit ads_proposal_execute credential grant.",
    inputSchema: { type: "object", properties: {
      workspaceId, ids: { type: "array", items: proposalId, minItems: 1, maxItems: 200 },
      expectedDigest: digest, expectedRevision: { type: "integer", minimum: 0 },
      userConfirmation: { type: "string", minLength: 1, maxLength: 2000 },
    }, required: ["workspaceId", "ids", "expectedDigest", "expectedRevision", "userConfirmation"], additionalProperties: false },
    annotations: { readOnlyHint: false },
  },
];

export function isAdsWriteTool(name: string): boolean {
  return adsWriteMcpTools.some(tool => tool.name === name);
}

/** 与 ads-proposals API 的 PROPOSAL_SELECT 对齐，仅取闸门所需字段。 */
export type ScopedProposal = WritableProposal & { organizationId: string; workspaceId: string };

/**
 * review 摘要的输入：一批已批准方案 + 环境。digest 只覆盖会影响写回的字段（排序后），
 * 与 execute 重算一致；任何参数漂移都导致 STALE_PLAN。
 */
export function adsPlanDigest(input: { ids: string[]; proposals: ScopedProposal[] }): string {
  // node:crypto 在服务端适配层汇总后传入；此处用纯 JS FNV-1a 保证逻辑层可独立测试、无 IO。
  const basis = JSON.stringify({
    ids: [...input.ids].sort(),
    items: input.proposals.map(p => ({
      id: p.id, action: p.action, entityType: p.entityType, externalId: p.externalId,
      status: p.status, current: p.current ?? null, proposed: p.proposed ?? null,
    })).sort((a, b) => a.id.localeCompare(b.id)),
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < basis.length; i += 1) {
    hash ^= basis.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").repeat(8).slice(0, 64);
}

export type AdsWriteDeps = {
  /** 列出本凭证范围内指定 id 的方案（适配层负责 org/workspace/店铺范围约束）。 */
  findApproved(ids: string[]): Promise<ScopedProposal[]>;
  /** 生成方案（适配层复用 generateAdsProposals）。 */
  generate(days?: number): Promise<unknown>;
  /** 写能力闸门；默认真实 adsWriteCapability，测试可注入。 */
  capability?: () => ReturnType<typeof adsWriteCapability>;
  /** 执行裁决；默认真实 decideAdsExecution，测试可注入以断言调用次数。 */
  decide?: (input: Parameters<typeof decideAdsExecution>[0]) => AdsExecutionResult;
};

function onlyApprovedInScope(ids: string[], proposals: ScopedProposal[], workspace: string): ScopedProposal[] {
  const idSet = new Set(ids);
  return proposals.filter(p => idSet.has(p.id) && p.status === "APPROVED" && p.workspaceId === workspace);
}

function buildPlan(proposals: ScopedProposal[]) {
  return buildAdsBidPlan(proposals.map(p => ({
    id: p.id, action: p.action, entityType: p.entityType, externalId: p.externalId,
    status: p.status, current: p.current, proposed: p.proposed,
  })));
}

/** 纯逻辑执行器：无 DB / 无凭证 / 无 IO，可独立单测。写副作用被完全隔离在 deps.decide 内。 */
export async function executeAdsWriteTool(name: string, args: ObjectJson, deps: AdsWriteDeps): Promise<ObjectJson> {
  const tool = adsWriteMcpTools.find(t => t.name === name);
  if (!tool) throw new Error("UNKNOWN_ADS_WRITE_TOOL");
  rejectCredentials(args);
  validate(tool.inputSchema, args);
  const workspace = String(args.workspaceId);
  const ids = (args.ids ?? []) as string[];

  if (name === "write_capabilities") {
    // 能力清单如实来自代码事实，不虚构任何写域。
    return {
      ok: true,
      workspaceId: workspace,
      capabilities: [
        { domain: "ads_bid_proposal", tools: ["ads_proposal_generate", "ads_proposal_review", "ads_proposal_execute"], status: "protocol_ready_transport_not_implemented", realExecutor: false,
          note: "方案生成/审批/预览/审计已就绪；Amazon Ads 真实写回 transport 未实现（ads-client.ts NOT_IMPLEMENTED）。execute 恒返回 NOT_IMPLEMENTED，applied=0，绝不改动店铺。" },
        { domain: "workspace_data_sync", tools: ["workflow_sync_review", "workflow_sync_confirm"], status: "ready", realExecutor: true,
          note: "数据中心同步/任务控制变更经 review→confirm 走 applyChange 真实执行器（受 digest/revision 与权限闸门约束）。" },
        { domain: "listing_update", tools: [], status: "not_implemented", realExecutor: false, note: "无 Listing 写执行器；不提供工具，绝不伪造上架/改 Listing。" },
        { domain: "fba_shipment_create", tools: [], status: "not_implemented", realExecutor: false, note: "无货件创建写执行器；不提供工具。" },
        { domain: "promotion_coupon_create", tools: [], status: "not_implemented", realExecutor: false, note: "无促销/优惠券写执行器；不提供工具。" },
      ],
      principle: "读取开放；写入需对话中人类确认；未实现的写域明确标注，绝不伪造成功（对齐多宝鱼安全模型）。",
    } as unknown as ObjectJson;
  }

  if (name === "ads_proposal_generate") {
    const generated = await deps.generate(args.days === undefined ? undefined : Number(args.days));
    return { ok: true, generated, writeExecution: (deps.capability ?? adsWriteCapability)() } as unknown as ObjectJson;
  }

  const proposals = onlyApprovedInScope(ids, await deps.findApproved(ids), workspace);
  if (proposals.length !== new Set(ids).size) throw new Error("ADS_PROPOSAL_NOT_FOUND_OR_NOT_APPROVED");
  const plan = buildPlan(proposals);
  const capability = (deps.capability ?? adsWriteCapability)();
  const digest = adsPlanDigest({ ids, proposals });
  const revision = capability.enabled && capability.transport === "ready" ? 1 : 0;

  if (name === "ads_proposal_review") {
    return {
      ok: true,
      preview: {
        ids: [...ids].sort(), digest, revision,
        capability,
        items: plan.items,
        note: capability.transport === "unimplemented" || !capability.enabled
          ? "写回 transport 未实现/未开启：即便人类确认，execute 也只会返回未执行，不会改动 Amazon 店铺。绝不伪造成功。"
          : "执行计划已生成；真实写回仍需能力与 transport 就绪。",
      },
      nextAction: { kind: "CHAT_CONFIRM", channel: "codex_chat", browserRequired: false },
    } as unknown as ObjectJson;
  }

  // execute：人类确认 + digest/revision 双校验，任一漂移即拒绝。
  if (!String(args.userConfirmation).trim()) throw new Error("HUMAN_CONFIRMATION_REQUIRED");
  if (args.expectedDigest !== digest || args.expectedRevision !== revision) throw new Error("STALE_ADS_PLAN");
  const idempotencyKey = adsWriteIdempotencyKey({
    organizationId: "scoped", workspaceId: workspace, proposalId: [...ids].sort().join(","),
    action: "execute", proposed: { ids: [...ids].sort() },
  });
  const result = (deps.decide ?? decideAdsExecution)({ capability, plan, idempotencyKey });
  // 诚实：applied 恒为 0（当前闸门），isError 反映"未执行"但不是协议错误。
  return {
    ok: result.applied > 0,
    execution: result,
    applied: result.applied,
    note: result.applied === 0 ? "未发生任何写回：本版本无 Amazon Ads 写 transport，未改动店铺。请在 ERP 用正式变更单流程处理。" : undefined,
  } as unknown as ObjectJson;
}
