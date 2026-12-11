import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { prisma } from "@/lib/db/prisma";
import { scoped } from "@/lib/wms/access";
import { AEC_HEALTH_LABELS, type AecHealthLevel } from "@/lib/aec/inventory-health";
import { readInventoryInput } from "@/lib/aec/inventory-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

/** 按 profileId 读取其绑定 SKU 的真实库存健康度；无绑定或无快照 → NEEDS_DATA，不造数。 */
export async function GET(request: Request) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const profileId = new URL(request.url).searchParams.get("profileId") ?? "";
    if (!profileId) return NextResponse.json({ error: "缺少 profileId。" }, { status: 400, headers });
    const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id: profileId } });
    if (!profile) return NextResponse.json({ error: "AEC 主档不存在。" }, { status: 404, headers });

    const today = new Date().toISOString().slice(0, 10);
    const demand = Array.from({ length: 90 }, () => 0); // 无预测时全 0 → evaluate 返回 NEEDS_DATA
    const { input, snapshotAt, reason } = await readInventoryInput(
      scope,
      { sellerSku: profile.sku, sellerAccountId: profile.accountId, marketplaceId: profile.marketplace },
      demand, today,
    );
    if (!input) {
      const level: AecHealthLevel = "NEEDS_DATA";
      return NextResponse.json({ level, label: AEC_HEALTH_LABELS[level], snapshotAt: null, reason: reason ?? "无库存数据", projection: [] }, { headers });
    }
    const { evaluateInventoryHealth } = await import("@/lib/aec/inventory-health");
    const health = evaluateInventoryHealth(input);
    return NextResponse.json({ ...health, snapshotAt, profileId }, { headers });
  } catch (e) {
    console.error("[aec.inventory-health]", e);
    return NextResponse.json({ error: "读取库存健康度失败。" }, { status: 500, headers });
  }
}
