import { listSellerSpriteRemoteTools, callSellerSpriteRemoteTool, type SellerSpriteMcpSettings } from "@/lib/integrations/sellersprite";
import { isPaidReadOnlyTool } from "@/lib/lili/runtime-tools";
import { canonicalResearchTool } from "./engine";
import type { ToolPolicy, Transport } from "./types";

const stages: Record<string, number[]> = {
  market_find_products: [1, 2, 5], market_find_node: [1], market_scan_node: [1, 2],
  market_get_asin: [1, 2, 3, 5], market_research_keyword: [1, 2, 5], market_mine_keywords: [1, 2],
  market_get_reviews: [3, 5], market_list_competitors: [2, 3], market_aba_trend: [1, 2],
};

export function sellerSpritePolicy(tool: { name: string; description?: string }): ToolPolicy | null {
  const canonical = canonicalResearchTool(tool.name);
  if (!canonical) return null;
  return {
    provider: "sellersprite", paid: true, units: 1, unit: "calls",
    pricingSource: (tool.description ?? "SellerSprite runtime registered read-only tool") + " Price per request is not represented as a fixed credit amount; the first paid request requires persisted task-level human approval, and later requests may use that task authorization within its saved call limits.",
    maxCalls: 3, stages: stages[canonical] ?? [1, 2, 3, 4, 5],
  };
}

/**
 * Current user's existing SellerSprite setting; keys remain inside this transport.
 * `relaxed` 仅供前台对话/Lili 通用运行时使用：放开“能调用哪些工具”的白名单，只保留只读安全判定，
 * 成本交给调用层（工具调用次数、积分计量、余额门禁）约束。选品研究引擎不得传 relaxed=true——
 * 它依赖 sellerSpritePolicy/canonicalResearchTool 的五阶段证据链语义。
 */
export function createSellerSpriteResearchTransport(settings: SellerSpriteMcpSettings, options?: { relaxed?: boolean }): Transport {
  const accepts = (tool: { name: string; annotations?: { readOnlyHint?: boolean } }) =>
    options?.relaxed
      ? isPaidReadOnlyTool(tool.name, tool.annotations?.readOnlyHint)
      : Boolean(sellerSpritePolicy(tool) && tool.annotations?.readOnlyHint !== false);
  return {
    async listTools(signal) {
      const remote = await listSellerSpriteRemoteTools(settings, signal);
      return remote.filter(accepts).map((tool) => ({
        name: tool.name, description: tool.description,
        inputSchema: tool.inputSchema as never, annotations: { readOnlyHint: true },
      }));
    },
    async callTool(name, args, signal, expectedSchema) {
      return await callSellerSpriteRemoteTool(settings, name, args, signal, expectedSchema) as never;
    },
  };
}
