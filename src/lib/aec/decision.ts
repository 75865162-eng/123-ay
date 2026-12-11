/**
 * AEC 统一决策编排（文档第六/十章）。纯函数、确定性、影子模式。
 * 铁律：
 * - 不直接从标签跳到竞价：读标签→预测→库存→风险→P0-P4→约束引擎→草稿。
 * - 库存是供应约束：产品级"积极扩量"遇库存"马上断货"→ 必以断货为约束。
 * - 三态输出：EXECUTABLE_DRAFT / NEEDS_REVIEW / BLOCKED；缺关键数据→BLOCKED，不硬给数字。
 * - 广告增量与历史归因不重复计算；季节权重变化只重算、不自动放大预算/采购。
 */
import {
  evaluateAdsInventoryConstraint, type ConstraintResult,
} from "@/lib/ads-inventory/constraint";
import type { AecHealthLevel } from "./inventory-health";

/** 决策优先级 P0–P4（数字越小越优先）。 */
export const AEC_PRIORITIES = {
  P0: "数据异常/权限异常/数据过期 → 禁止自动决策",
  P1: "马上断货/补货无法及时到达 → 保护库存",
  P2: "清库存/停止补货/人工经营指令 → 遵守经营目标",
  P3: "利润风险/广告浪费 → 控制成本",
  P4: "库存冗余/销量增长/旺季机会 → 扩大销售",
} as const;
export type AecPriority = keyof typeof AEC_PRIORITIES;

export type AecDecisionStatus = "EXECUTABLE_DRAFT" | "NEEDS_REVIEW" | "BLOCKED";

export type AecDecisionInput = {
  sku: string;
  asOf: string;
  /** 四维度标签代码。 */
  tags: { lifecycle?: string; strategy?: string; season?: string; goal?: string };
  /** 是否被人工锁定（人工锁定→不得自动覆盖）。 */
  manualLocked?: boolean;
  /** 库存健康度（AEC 引擎结果）。 */
  health: { level: AecHealthLevel; stockoutDate: string | null; supplyCoverageMonths: number | null };
  /** 数据质量：过期快照/缺成本/广告报表未更新。 */
  dataQuality: { staleSnapshot: boolean; missingCost: boolean; adsReportStale: boolean };
  /** 传给约束引擎的原始数据。 */
  constraint: Parameters<typeof evaluateAdsInventoryConstraint>[0];
  /** 三场景预测总量（BASE 用于判断增长机会）。 */
  forecastTotals?: { base: number | null; growth: number | null } | null;
};

export type AecDecision = {
  status: AecDecisionStatus;
  priority: AecPriority;
  kind: string;
  summary: string;
  constraint: ConstraintResult | null;
  /** 冲突检测命中项。 */
  conflicts: string[];
  rules: string[];
  evidence: Record<string, unknown>;
  idempotencyKey: string;
};

/** 冲突检测（文档 10.1）。返回命中的冲突描述。 */
export function detectConflicts(input: AecDecisionInput): string[] {
  const conflicts: string[] = [];
  const { strategy, lifecycle } = input.tags;
  const level = input.health.level;
  if (strategy === "EXPAND" && level === "STOCKOUT_IMMINENT") {
    conflicts.push("产品级「积极扩量」与库存级「马上断货」冲突：以断货风险为约束，不得扩量。");
  }
  if ((level === "OVERSTOCK" || level === "SEVERE_OVERSTOCK") && input.constraint.ads.acosPct != null && input.constraint.ads.acosPct > 100) {
    conflicts.push("高库存但 ACOS 严重亏损：不能无条件扩量，先判断去库存利润空间。");
  }
  if (lifecycle === "NEW" && level === "INSUFFICIENT") {
    conflicts.push("新品期但库存不足：不得因新品增长目标盲目扩量。");
  }
  if (strategy === "CLEARANCE" && input.constraint.ads.orders === 0) {
    conflicts.push("清库存但广告无订单：不能只提高竞价，应检查产品竞争力。");
  }
  if (input.manualLocked) {
    conflicts.push("商品被人工锁定：AI 不得自动覆盖经营策略。");
  }
  return conflicts;
}

/** 数据质量门禁（P0）：任一异常 → BLOCKED。 */
export function dataQualityBlocked(dq: AecDecisionInput["dataQuality"]): string[] {
  const blocks: string[] = [];
  if (dq.staleSnapshot) blocks.push("库存快照过期");
  if (dq.missingCost) blocks.push("缺少成本/利润数据");
  if (dq.adsReportStale) blocks.push("广告报表未更新");
  return blocks;
}

/** 主决策：编排优先级 + 约束 + 三态输出。 */
export function makeDecision(input: AecDecisionInput): AecDecision {
  const conflicts = detectConflicts(input);
  const blocked = dataQualityBlocked(input.dataQuality);
  const idempotencyKey = `${input.sku}|${input.asOf}|${input.tags.strategy ?? ""}|${input.health.level}`;

  // P0：数据质量异常 → 禁止自动决策
  if (blocked.length > 0 || input.manualLocked) {
    return {
      status: "BLOCKED", priority: "P0", kind: "DATA_QUALITY",
      summary: `自动决策被阻断：${[...blocked, ...(input.manualLocked ? ["人工锁定"] : [])].join("、")}。`,
      constraint: null, conflicts, rules: [AEC_PRIORITIES.P0],
      evidence: { sku: input.sku, asOf: input.asOf, health: input.health.level }, idempotencyKey,
    };
  }

  // 调约束引擎（确定性，所有数字由它产出）
  const constraint = evaluateAdsInventoryConstraint(input.constraint);

  // P1：断货优先——库存约束压倒扩量标签
  if (input.health.level === "STOCKOUT_IMMINENT" || constraint.decision === "BLOCK_BOOST") {
    return {
      status: "NEEDS_REVIEW", priority: "P1", kind: "STOCKOUT_RISK",
      summary: `库存供应风险优先：${constraint.reasons[0] ?? "预计断货，暂停低效广告扩张并核实补货。"} 需人工确认补货与广告限流方案。`,
      constraint, conflicts, rules: [AEC_PRIORITIES.P1],
      evidence: { sku: input.sku, health: input.health.level, stockoutDate: input.health.stockoutDate,
        decision: constraint.decision, allowed: constraint.allowedActions, forbidden: constraint.forbiddenActions },
      idempotencyKey,
    };
  }

  // P2：清库存 / 停止补货 / 人工策略指令
  if (input.tags.strategy === "CLEARANCE" || input.tags.strategy === "STOP_REPLENISH") {
    const canClear = constraint.decision === "ALLOW_CLEARANCE";
    return {
      status: canClear ? "EXECUTABLE_DRAFT" : "NEEDS_REVIEW",
      priority: "P2", kind: "CLEARANCE",
      summary: canClear
        ? `符合清库存条件：${constraint.reasons.find(r => r.includes("清仓")) ?? "可在利润底线内扩大有效流量。"}`
        : "清库存策略已激活，但当前利润/转化条件不满足自动扩量，需人工审查。",
      constraint, conflicts, rules: [AEC_PRIORITIES.P2],
      evidence: { sku: input.sku, strategy: input.tags.strategy, clearance: constraint.clearance },
      idempotencyKey,
    };
  }

  // P3：利润风险 / ACOS 优化
  if (constraint.decision === "OPTIMIZE_ACOS") {
    return {
      status: "EXECUTABLE_DRAFT", priority: "P3", kind: "ACOS_OPTIMIZE",
      summary: `利润/广告效率优化：${constraint.reasons[0] ?? "按转化与 ACOS 调整关键词。"}`,
      constraint, conflicts, rules: [AEC_PRIORITIES.P3],
      evidence: { sku: input.sku, currentAcosPct: constraint.currentAcosPct, targetAcosPct: constraint.targetAcosPct },
      idempotencyKey,
    };
  }

  // P4：库存冗余 / 增长机会
  if (input.health.level === "OVERSTOCK" || input.health.level === "SEVERE_OVERSTOCK" || input.tags.strategy === "EXPAND") {
    return {
      status: "NEEDS_REVIEW", priority: "P4", kind: "EXPAND",
      summary: "存在扩量机会，但需人工审核预算增加幅度（不得全局统一加预算，不自动放大采购）。",
      constraint, conflicts, rules: [AEC_PRIORITIES.P4],
      evidence: { sku: input.sku, health: input.health.level, forecast: input.forecastTotals ?? null },
      idempotencyKey,
    };
  }

  // 约束引擎数据不足 → BLOCKED，不硬给竞价数字
  if (constraint.decision === "NEEDS_DATA") {
    return {
      status: "BLOCKED", priority: "P0", kind: "NEEDS_DATA",
      summary: `关键数据不足，不生成广告调整：${constraint.missingInputs.join("、") || "详见证据"}。`,
      constraint, conflicts, rules: [AEC_PRIORITIES.P0],
      evidence: { sku: input.sku, missingInputs: constraint.missingInputs }, idempotencyKey,
    };
  }

  // HOLD / ALLOW_CLEARANCE(非清策略) → 维持现状，需复核
  return {
    status: "NEEDS_REVIEW", priority: "P3", kind: "HOLD",
    summary: `维持当前策略：${constraint.reasons[0] ?? "暂无充分信号触发调整。"}`,
    constraint, conflicts, rules: [AEC_PRIORITIES.P3],
    evidence: { sku: input.sku, decision: constraint.decision }, idempotencyKey,
  };
}
