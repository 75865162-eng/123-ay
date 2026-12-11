/**
 * AEC 12 月季节权重 service（租户隔离，带版本）。
 * 父级继承：子 SKU 无自己权重时，可 inheritFrom 父 ASIN profile 的最新版本。
 */
import { prisma } from "@/lib/db/prisma";
import { WmsError } from "@/lib/wms/contracts";
import { scoped } from "@/lib/wms/access";
import { validateWeights } from "./forecast";
import type { AecScope } from "./contracts";

/** 保存一个新版本权重（不覆盖旧版本，便于追溯"权重从10改100"的历史）。 */
export async function saveWeights(scope: AecScope, profileId: string, raw: unknown) {
  const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id: profileId } });
  if (!profile) throw new WmsError("AEC 主档不存在。", 404);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const v = validateWeights(r.weights);
  if (!v.ok) throw new WmsError(v.error, 400);
  const mode = String(r.mode ?? "STANDARDIZED").toUpperCase();
  if (!["STANDARDIZED", "BASE_MONTH"].includes(mode)) throw new WmsError("预测模式须为 STANDARDIZED/BASE_MONTH。", 400);
  const inheritFromId = String(r.inheritFromId ?? "").trim().slice(0, 128);

  return prisma.$transaction(async tx => {
    const latest = await tx.aecSeasonalityWeight.findFirst({
      where: { ...scoped(scope), profileId }, orderBy: [{ version: "desc" }],
    });
    const nextVersion = (latest?.version ?? 0) + 1;
    return tx.aecSeasonalityWeight.create({
      data: {
        ...scoped(scope), profileId, version: nextVersion,
        weights: v.weights, mode, inheritFromId,
        note: String(r.note ?? "").trim().slice(0, 500), createdBy: scope.actorUserId,
      },
    });
  });
}

/** 读取当前有效权重：优先自身最新版本；若标记继承且自身无版本，回溯父档。 */
export async function resolveWeights(scope: AecScope, profileId: string, depth = 0): Promise<{
  weights: number[] | null;
  mode: string;
  version: number | null;
  inheritedFrom: string | null;
  reason?: string;
}> {
  if (depth > 3) return { weights: null, mode: "STANDARDIZED", version: null, inheritedFrom: null, reason: "继承层级过深" };
  const latest = await prisma.aecSeasonalityWeight.findFirst({
    where: { ...scoped(scope), profileId }, orderBy: [{ version: "desc" }],
  });
  if (latest) {
    const v = validateWeights(latest.weights);
    return {
      weights: v.ok ? v.weights : null,
      mode: latest.mode, version: latest.version, inheritedFrom: null,
      ...(v.ok ? {} : { reason: v.error }),
    };
  }
  const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id: profileId } });
  if (profile?.asin) {
    const parent = await prisma.aecProductProfile.findFirst({
      where: { ...scoped(scope), asin: profile.asin, sku: "" },
    });
    if (parent && parent.id !== profileId) {
      const inherited = await resolveWeights(scope, parent.id, depth + 1);
      return { ...inherited, inheritedFrom: parent.id };
    }
  }
  return { weights: null, mode: "STANDARDIZED", version: null, inheritedFrom: null, reason: "未配置季节权重且无父级可继承" };
}

/** 权重版本历史。 */
export async function listWeightVersions(scope: AecScope, profileId: string) {
  return prisma.aecSeasonalityWeight.findMany({
    where: { ...scoped(scope), profileId }, orderBy: [{ version: "desc" }],
  });
}
