/**
 * AEC 库存健康 service（租户隔离）。
 * 数据现实（如实呈现，不造数）：
 * - AmazonInventorySnapshot 有在途数量但无 ETA → 归为"无 ETA 不计入确定供给"。
 * - 带 ETA 的在途来自 AmazonReplenishmentPlan.inputSnapshot.receipts（用户已维护的补货批次）。
 * - FBA 可售取快照最新一批 fulfillableQuantity。
 */
import { prisma } from "@/lib/db/prisma";
import type { AecScope } from "./contracts";
import {
  evaluateInventoryHealth, mergeChildHealth, type AecInboundBatch,
  type AecInventoryHealth, type AecInventoryInput, type AecHealthLevel,
} from "./inventory-health";

type Snapshot = {
  sellerSku: string; asin: string; fulfillableQuantity: number;
  inboundWorkingQuantity: number; inboundShippedQuantity: number; inboundReceivingQuantity: number;
  capturedAt: Date;
};

/** 读取某 SKU/店铺的最新库存快照 + 带 ETA 在途，组装健康度输入。 */
export async function readInventoryInput(
  scope: AecScope,
  key: { sellerSku: string; sellerAccountId?: string; marketplaceId?: string },
  dailyDemand: number[],
  today: string,
): Promise<{ input: AecInventoryInput | null; snapshotAt: string | null; reason?: string }> {
  const where = {
    organizationId: scope.organizationId,
    workspaceId: scope.workspaceId,
    sellerSku: key.sellerSku,
    ...(key.sellerAccountId ? { sellerAccountId: key.sellerAccountId } : {}),
    ...(key.marketplaceId ? { marketplaceId: key.marketplaceId } : {}),
  };
  const snap = await prisma.amazonInventorySnapshot.findFirst({
    where, orderBy: [{ capturedAt: "desc" }],
  }) as Snapshot | null;
  if (!snap) return { input: null, snapshotAt: null, reason: "无库存快照" };

  const batches: AecInboundBatch[] = [];
  const plans = await prisma.amazonReplenishmentPlan.findMany({
    where: {
      organizationId: scope.organizationId, workspaceId: scope.workspaceId,
      sellerSku: key.sellerSku,
      ...(key.sellerAccountId ? { sellerAccountId: key.sellerAccountId } : {}),
      ...(key.marketplaceId ? { marketplaceId: key.marketplaceId } : {}),
    },
    orderBy: [{ generatedAt: "desc" }], take: 5,
  });
  for (const plan of plans) {
    const snapJson = plan.inputSnapshot as Record<string, unknown> | null;
    const receipts = Array.isArray(snapJson?.receipts) ? snapJson!.receipts : [];
    for (const r of receipts) {
      if (!r || typeof r !== "object") continue;
      const row = r as Record<string, unknown>;
      const qty = Number(row.quantity);
      const eta = typeof row.eta === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.eta) ? row.eta : null;
      if (Number.isFinite(qty) && qty > 0) batches.push({ quantity: qty, eta, source: "ReplenishmentPlan" });
    }
    if (batches.length > 0) break; // 用最近一个有在途批次的计划
  }
  // 快照里的在途量（无 ETA）单独作为一条"无 ETA"批次，供 UI 展示"已忽略"。
  const snapshotInbound = snap.inboundWorkingQuantity + snap.inboundShippedQuantity + snap.inboundReceivingQuantity;
  if (snapshotInbound > 0 && batches.filter(b => b.eta).length === 0) {
    batches.push({ quantity: snapshotInbound, eta: null, source: "InventorySnapshot(no ETA)" });
  }

  return {
    input: {
      fbaAvailable: snap.fulfillableQuantity,
      inbound: batches,
      dailyDemand,
      today,
    },
    snapshotAt: snap.capturedAt.toISOString(),
  };
}

/** 对一组子 SKU 逐个算健康度，父级按风险优先合并。 */
export function buildFamilyHealth(children: AecInventoryHealth[]): {
  children: AecInventoryHealth[];
  familyLevel: AecHealthLevel;
} {
  return { children, familyLevel: mergeChildHealth(children) };
}

export { evaluateInventoryHealth };
