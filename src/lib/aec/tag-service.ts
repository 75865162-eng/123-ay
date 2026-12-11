/**
 * AEC 标签与策略主档 service（租户隔离）。
 * 铁律：人工锁定（locked / source=MANUAL）的标签禁止被系统或 Agent 自动写入覆盖；
 * 每次标签变更写 AecTagHistory，综合标签可追溯。金额/大整数不涉及（本服务只管标签）。
 */
import { prisma } from "@/lib/db/prisma";
import { WmsError } from "@/lib/wms/contracts";
import { scoped } from "@/lib/wms/access";
import { Prisma } from "@prisma/client";
import {
  AEC_RULE_VERSION, type AecScope,
  validateTagInput, composeLabel,
} from "./contracts";

const ASIN_RE = /^[A-Z0-9]{10}$/;
const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_BATCH = 500;

function toDate(v: string | null | undefined): Date | null { return v ? new Date(`${v}T00:00:00.000Z`) : null; }

/** 创建或更新策略主档（业务键 account+marketplace+asin+sku）。 */
export async function upsertProfile(scope: AecScope, raw: unknown) {
  if (!raw || typeof raw !== "object") throw new WmsError("主档记录格式无效。", 400);
  const r = raw as Record<string, unknown>;
  const accountId = String(r.accountId ?? "").trim().slice(0, 128);
  const marketplace = String(r.marketplace ?? "").trim().toUpperCase().slice(0, 16);
  const asin = String(r.asin ?? "").trim().toUpperCase();
  const sku = String(r.sku ?? "").trim();
  if (asin && !ASIN_RE.test(asin)) throw new WmsError("ASIN 须为 10 位字母数字。", 400);
  if (sku && !SKU_RE.test(sku)) throw new WmsError("SKU 格式无效。", 400);
  if (!accountId && !marketplace && !asin && !sku) throw new WmsError("主档至少填写一个业务键字段。", 400);
  const data = {
    accountId, marketplace, asin, sku,
    productRecordId: String(r.productRecordId ?? "").trim().slice(0, 128),
    note: String(r.note ?? "").trim().slice(0, 1000),
    updatedBy: scope.actorUserId,
  };
  const key = {
    organizationId_workspaceId_accountId_marketplace_asin_sku: {
      organizationId: scope.organizationId, workspaceId: scope.workspaceId,
      accountId, marketplace, asin, sku,
    },
  };
  return prisma.aecProductProfile.upsert({
    where: key,
    create: { ...scoped(scope), ...data, createdBy: scope.actorUserId },
    update: { ...data },
  });
}

/** 查询主档列表，支持 asin / sku / 维度标签筛选。 */
export async function queryProfiles(scope: AecScope, params: URLSearchParams) {
  const asin = params.get("asin")?.trim().toUpperCase().slice(0, 20) ?? "";
  const sku = params.get("sku")?.trim().slice(0, 128) ?? "";
  const dimension = params.get("dimension") ?? "";
  const code = params.get("code")?.trim().toUpperCase() ?? "";
  const where: Prisma.AecProductProfileWhereInput = {
    ...scoped(scope),
    ...(asin ? { asin: { contains: asin } } : {}),
    ...(sku ? { sku: { contains: sku } } : {}),
    ...(dimension && code ? { tags: { some: { dimension, code } } } : {}),
  };
  const profiles = await prisma.aecProductProfile.findMany({
    where, orderBy: [{ updatedAt: "desc" }], take: MAX_BATCH,
    include: { tags: true },
  });
  return profiles.map(p => ({
    ...p,
    labels: composeLabel(p.tags.map(t => ({ dimension: t.dimension, code: t.code }))),
  }));
}

/** 查询单个主档 + 标签 + 最近历史。 */
export async function getProfile(scope: AecScope, id: string) {
  const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id }, include: { tags: true } });
  if (!profile) throw new WmsError("AEC 主档不存在。", 404);
  const history = await prisma.aecTagHistory.findMany({
    where: { ...scoped(scope), profileId: id }, orderBy: [{ createdAt: "desc" }], take: 50,
  });
  return { ...profile, labels: composeLabel(profile.tags.map(t => ({ dimension: t.dimension, code: t.code }))), history };
}

/**
 * 写入单条标签。force=false 时，若目标维度已有 locked 标签或来源 MANUAL，拒绝覆盖。
 * force=true 仅用于人工在界面显式修改（由 API 层要求 edit 权限）。
 */
export async function setTag(scope: AecScope, profileId: string, raw: unknown, force = false) {
  const v = validateTagInput(raw);
  if (!v.ok) throw new WmsError(v.error, 400);
  const tag = v.value;
  const profile = await prisma.aecProductProfile.findFirst({ where: { ...scoped(scope), id: profileId } });
  if (!profile) throw new WmsError("AEC 主档不存在。", 404);

  return prisma.$transaction(async tx => {
    const existing = await tx.aecProductTag.findUnique({
      where: {
        organizationId_workspaceId_profileId_dimension: {
          organizationId: scope.organizationId, workspaceId: scope.workspaceId,
          profileId, dimension: tag.dimension,
        },
      },
    });
    if (existing && !force && (existing.locked || existing.source === "MANUAL")) {
      throw new WmsError(`${tag.dimension} 标签已被人工锁定，系统不可覆盖。`, 409);
    }
    const created = await tx.aecProductTag.upsert({
      where: {
        organizationId_workspaceId_profileId_dimension: {
          organizationId: scope.organizationId, workspaceId: scope.workspaceId,
          profileId, dimension: tag.dimension,
        },
      },
      create: {
        ...scoped(scope), profileId,
        dimension: tag.dimension, code: tag.code, source: tag.source, locked: tag.locked,
        effectiveFrom: toDate(tag.effectiveFrom), effectiveTo: toDate(tag.effectiveTo),
        ruleVersion: AEC_RULE_VERSION, note: tag.note, createdBy: scope.actorUserId,
      },
      update: {
        code: tag.code, source: tag.source, locked: tag.locked,
        effectiveFrom: toDate(tag.effectiveFrom), effectiveTo: toDate(tag.effectiveTo),
        ruleVersion: AEC_RULE_VERSION, note: tag.note,
      },
    });
    if (!existing || existing.code !== tag.code) {
      await tx.aecTagHistory.create({
        data: {
          ...scoped(scope), profileId, dimension: tag.dimension,
          fromCode: existing?.code ?? null, toCode: tag.code,
          reason: tag.note || (force ? "人工修改" : "系统计算"), source: tag.source,
          ruleVersion: AEC_RULE_VERSION, createdBy: scope.actorUserId,
        },
      });
    }
    return created;
  });
}

/**
 * 批量打标签（候选匹配 / 表格上传共用）。
 * items: [{ asin, sku, accountId, marketplace, dimension, code, source, locked? }]
 * 按业务键找主档，找不到则跳过并在 skipped 返回，不自动造主档（除非 createMissing=true）。
 */
export async function batchSetTags(scope: AecScope, items: unknown, createMissing = false) {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BATCH) {
    throw new WmsError(`一次须提交 1–${MAX_BATCH} 条标签记录。`, 400);
  }
  const applied: string[] = [];
  const skipped: Array<{ row: number; reason: string }> = [];
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    if (!raw || typeof raw !== "object") { skipped.push({ row: i + 1, reason: "格式无效" }); continue; }
    const r = raw as Record<string, unknown>;
    const v = validateTagInput(r);
    if (!v.ok) { skipped.push({ row: i + 1, reason: v.error }); continue; }
    const key = {
      accountId: String(r.accountId ?? "").trim().slice(0, 128),
      marketplace: String(r.marketplace ?? "").trim().toUpperCase().slice(0, 16),
      asin: String(r.asin ?? "").trim().toUpperCase(),
      sku: String(r.sku ?? "").trim(),
    };
    if (key.asin && !ASIN_RE.test(key.asin)) { skipped.push({ row: i + 1, reason: "ASIN 无效" }); continue; }
    let profile = await prisma.aecProductProfile.findFirst({
      where: { ...scoped(scope), ...key } as Prisma.AecProductProfileWhereInput,
    });
    if (!profile) {
      if (!createMissing) { skipped.push({ row: i + 1, reason: "主档不存在" }); continue; }
      profile = await upsertProfile(scope, key);
    }
    try {
      await setTag(scope, profile.id, v.value, true);
      applied.push(profile.id);
    } catch (e) {
      skipped.push({ row: i + 1, reason: e instanceof WmsError ? e.message : "写入失败" });
    }
  }
  return { applied: applied.length, skipped, ids: [...new Set(applied)] };
}

/** 查询标签历史。 */
export async function queryHistory(scope: AecScope, profileId?: string) {
  return prisma.aecTagHistory.findMany({
    where: { ...scoped(scope), ...(profileId ? { profileId } : {}) },
    orderBy: [{ createdAt: "desc" }], take: 100,
  });
}
