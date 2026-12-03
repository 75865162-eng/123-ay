/**
 * 广告写工具的服务端适配层：认证 / 权限 / DB 范围约束均复用 sync-chat-server 范式。
 * 纯逻辑在 write-tools.ts；此处只负责把本凭证范围的 APPROVED 方案喂给闸门。
 *
 * 安全边界：
 * - 每次调用重新认证（id/revision/tools 漂移即拒绝）。
 * - 写权限默认关闭：credential.tools 必须显式包含对应写工具（写工具不随只读凭证继承）。
 * - 需要 sellfox 的 view / edit / approve 实时权限；approve 仅 execute 需要。
 * - 方案只取本组织/工作区、状态 APPROVED；绝不扩大范围。
 */
import { prisma } from "@/lib/db/prisma";
import { authenticateAmazonMcp } from "@/lib/amazon-sync/mcp";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import type { ObjectJson } from "@/lib/selection-research/types";
import { executeAdsWriteTool, type AdsWriteDeps, type ScopedProposal } from "./write-tools";
import { generateAdsProposals } from "./ads-proposal";

const mcpAudience = (request: Request) => new URL("/api/lili/mcp", process.env.LILI_PUBLIC_ORIGIN || request.url).href;
const WRITE_ACTION: Record<string, "view" | "edit" | "approve"> = {
  write_capabilities: "view",
  ads_proposal_generate: "edit",
  ads_proposal_review: "view",
  ads_proposal_execute: "approve",
};
const CAPABILITY_TOOL = "write_capabilities";

export async function callAdsWriteTool(request: Request, name: string, args: ObjectJson): Promise<ObjectJson> {
  const initial = await authenticateAmazonMcp(request.headers.get("authorization"), mcpAudience(request));
  // 能力清单只读、无副作用：不要求写工具授权；真正写工具必须显式授予。
  const reauth = async () => {
    const current = await authenticateAmazonMcp(request.headers.get("authorization"), mcpAudience(request));
    if (current.id !== initial.id || current.revision !== initial.revision) throw new Error("ADS_WRITE_ACCESS_DENIED");
    if (name !== CAPABILITY_TOOL && !current.tools.includes(name)) throw new Error("ADS_WRITE_ACCESS_DENIED");
    return current;
  };
  const current = await reauth();
  const requestedWorkspace = typeof args.workspaceId === "string" ? args.workspaceId : "";
  if (requestedWorkspace !== current.workspaceId) throw new Error("ADS_WRITE_ACCESS_DENIED");

  const permission = await requireApiPermission("sellfox", WRITE_ACTION[name] ?? "view", request);
  if (!permission.ok || permission.user.organizationId !== current.organizationId || permission.user.id !== current.userId) throw new Error("ADS_WRITE_ACCESS_DENIED");

  const scope = { organizationId: current.organizationId, workspaceId: current.workspaceId };
  const deps: AdsWriteDeps = {
    async findApproved(ids) {
      await reauth();
      const rows = await prisma.sellfoxAdsProposal.findMany({
        where: { ...scope, id: { in: ids }, status: "APPROVED" },
        select: { id: true, action: true, entityType: true, externalId: true, status: true, current: true, proposed: true, organizationId: true, workspaceId: true },
      });
      return rows as unknown as ScopedProposal[];
    },
    async generate(days) {
      await reauth();
      return generateAdsProposals(scope.organizationId, scope.workspaceId, days === undefined ? undefined : { days });
    },
  };
  return executeAdsWriteTool(name, args, deps);
}
