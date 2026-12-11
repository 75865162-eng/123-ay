/**
 * AEC 决策 service：编排决策 + 影子模式持久化。
 * 影子运行只写 aec_decision_record（决策与证据），不写广告、不下采购单、不动 AdjustmentDraft 的真实执行。
 */
import { prisma } from "@/lib/db/prisma";
import { WmsError } from "@/lib/wms/contracts";
import { scoped } from "@/lib/wms/access";
import { AEC_RULE_VERSION, type AecScope } from "./contracts";
import { makeDecision, type AecDecisionInput } from "./decision";

/** 计算并记录一次决策（幂等：同 sku+asOf+策略+健康度 已有记录则直接返回，防重复触发）。 */
export async function runAndRecordDecision(scope: AecScope, profileId: string, input: AecDecisionInput) {
  const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id: profileId } });
  if (!profile) throw new WmsError("AEC 主档不存在。", 404);
  const decision = makeDecision(input);

  const existing = await prisma.aecDecisionRecord.findUnique({
    where: {
      organizationId_workspaceId_idempotencyKey: {
        organizationId: scope.organizationId, workspaceId: scope.workspaceId,
        idempotencyKey: decision.idempotencyKey,
      },
    },
  });
  if (existing) return { decision, record: existing, deduped: true };

  const record = await prisma.aecDecisionRecord.create({
    data: {
      ...scoped(scope), profileId,
      status: decision.status, kind: decision.kind, summary: decision.summary,
      ruleVersion: AEC_RULE_VERSION,
      evidence: { ...decision.evidence, conflicts: decision.conflicts } as object,
      result: { constraint: decision.constraint, rules: decision.rules } as object,
      idempotencyKey: decision.idempotencyKey,
      createdBy: scope.actorUserId,
      // executedAt 保持 null：影子模式，未真实执行
    },
  });
  return { decision, record, deduped: false };
}

/** 查询决策记录，支持按状态/档案筛选。 */
export async function queryDecisions(scope: AecScope, params: URLSearchParams) {
  const profileId = params.get("profileId") ?? "";
  const status = params.get("status") ?? "";
  return prisma.aecDecisionRecord.findMany({
    where: {
      ...scoped(scope),
      ...(profileId ? { profileId } : {}),
      ...(status ? { status } : {}),
    },
    orderBy: [{ createdAt: "desc" }], take: 200,
  });
}
