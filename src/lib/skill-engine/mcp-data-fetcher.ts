import { fetchAiApi } from "@/lib/server/ai-fetch";
import { buildAiRequestHeaders, buildAiTextEndpoint, buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import { extractChatCompletionText, extractOutputText, type ResponsesApiOutput } from "@/lib/listing-ai/client";
import type { AiModelSettings } from "@/lib/ai-settings";
import type { ChatScope } from "@/lib/ai-chat/types";
import { CHAT_LIMITS } from "@/lib/ai-chat/types";
import { buildChatRuntime } from "@/lib/ai-chat/runtime";
import type { ChatDataProvider } from "@/lib/ai-chat/data-sources";
import { toolFailureFeedback } from "@/lib/ai-chat/tool-failure-feedback";
import { RuntimeToolError } from "@/lib/lili/runtime-tools";
import { canonicalResearchTool } from "@/lib/selection-research/engine";

/**
 * Skill 引擎的可选只读取数器：让 Skill 在生成报告前，像 AI 对话一样经 MCP 真实调用
 * 已启用且凭证可用的数据源（赛狐 / Amazon / 卖家精灵 / 西柚）拉取数据，把真实结果
 * 作为「本地数据事实」喂给报告模型。这是把 Skill 引擎从「只读元数据摘要」升级为
 * 「可读实时数据」的唯一增量入口，不改动既有 runSkill 协议与调用方默认行为。
 *
 * 安全边界：
 * - 复用 buildChatRuntime 的只读 provider，工具发现/调用前后复验会话与工作区；
 * - 不注入 skill 工具（createChatSkillTools），避免 skill_run → fetcher → orchestrator 递归；
 * - 每次只调用一个工具，工具/参数白名单与权限复验完全沿用 runtime.tools.call；
 * - 仅传回工具真实返回的数据文本；任何取数失败都记入 note，绝不用猜测值填充。
 */

export type SkillFetchEvidence = {
  seq: number;
  provider: string;
  tool: string;
  argsSummary: string;
  rowCount?: number;
  status: "ok" | "error";
  durationMs: number;
  errorCode?: string;
};

export type SkillDataFetchResult = {
  /** 供注入报告的「真实数据事实」文本；为空表示本轮没有可取数据。 */
  text: string;
  /** 实际调用过的工具证据（用于步骤详情与审计）。 */
  evidence: SkillFetchEvidence[];
  /** 诚实说明：未启用数据源、取数失败等，均写入报告 notes。 */
  notes: string[];
};

export type SkillDataFetcher = (hint: {
  skillName: string;
  skillSummary: string;
  steps: string[];
  inputs: Record<string, string>;
  /** Skill 声明的工具规范名（来自 skills.json tools）。用于把取数工具收敛到本技能实际需要的范围。 */
  declaredTools?: string[];
}) => Promise<SkillDataFetchResult>;

import { FETCH_PROTOCOL, buildFetchTask } from "./fetch-protocol";

function short(value: unknown, max = 160): string {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function firstJsonObjectEnd(text: string, firstStart: number): number {
  let depth = 0, inString = false, escaped = false;
  for (let i = firstStart; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function parseAction(text: string): { action: string; tool?: string; arguments?: Record<string, unknown>; data?: string } | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  const end = firstJsonObjectEnd(text, start);
  if (end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    if (!value || typeof value !== "object") return null;
    const action = String(value.action ?? "");
    if (action === "tool" && typeof value.tool === "string") {
      return { action, tool: value.tool, arguments: (value.arguments && typeof value.arguments === "object" ? value.arguments : {}) as Record<string, unknown> };
    }
    if (action === "data" && typeof value.text === "string") {
      return { action, data: value.text.slice(0, 20000) };
    }
    return null;
  } catch { return null; }
}

async function callModel(settings: AiModelSettings, system: string, user: string, signal: AbortSignal): Promise<string> {
  const isChat = settings.wireApi === "chat_completions";
  const response = await fetchAiApi(buildAiTextEndpoint(settings), {
    method: "POST",
    signal,
    headers: buildAiRequestHeaders(settings),
    body: JSON.stringify(isChat
      ? { model: settings.model, messages: [{ role: "system", content: system }, { role: "user", content: user }], response_format: { type: "json_object" } }
      : { ...buildResponsesRequestOptions(settings), model: settings.model, instructions: system, input: user, text: { format: { type: "json_object" } } }),
  });
  if (!response.ok) throw new Error("AI_HTTP_" + response.status);
  const data = await response.json() as Record<string, unknown>;
  const text = isChat ? extractChatCompletionText(data as Parameters<typeof extractChatCompletionText>[0])
    : extractOutputText(data as ResponsesApiOutput);
  if (!text || text.includes(settings.apiKey)) throw new Error("UNSAFE_OR_EMPTY_AI_RESPONSE");
  return text;
}

/**
 * 把发现到的运行时工具收敛到当前 Skill 实际需要的范围。
 *
 * 旧行为把全部 dataTools.slice(0,60) 连参数签名一起塞给取数模型，模型在 60 个工具里挑，
 * 容易选错、做无关调用、烧付费预算。这里按 skill 声明的工具分两层：
 *  - primary：命中 declaredTools（按 canonical / 运行时名 / remoteName 任一匹配）→ 给完整参数签名；
 *  - fallback：其余只读工具 → 只给名字，作为声明映射不全时的兜底，避免取数能力退化为空。
 * 这样模型优先看真正该用的工具，同时保留应急能力。
 */
export function rankSkillTools<T extends { name: string; remoteName?: string; provider?: string }>(
  tools: T[],
  declaredTools: string[] | undefined,
): { primary: T[]; fallback: T[] } {
  if (!declaredTools?.length) return { primary: [], fallback: tools };
  const normalize = (s: string) => s.replace(/^[^_]+__/, "").replace(/[._]/g, "").toLowerCase();
  const declared = new Set(declaredTools.map(normalize));
  const isPrimary = (tool: T) => {
    const names = [tool.name, tool.remoteName ?? "", canonicalResearchTool(tool.name) ?? ""];
    return names.some((name) => name && declared.has(normalize(name)));
  };
  return { primary: tools.filter(isPrimary), fallback: tools.filter((tool) => !isPrimary(tool)) };
}

function boundResult(value: unknown): { text: string; rowCount?: number } {
  let rowCount: number | undefined;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.rowCount === "number") rowCount = obj.rowCount;
    else if (Array.isArray(obj.rows)) rowCount = obj.rows.length;
  }
  let text = JSON.stringify(value);
  if (!text) text = String(value ?? "");
  if (text.length > CHAT_LIMITS.maxToolResultChars) text = text.slice(0, CHAT_LIMITS.maxToolResultChars) + "\n…[结果已截断]";
  return { text, rowCount };
}

/**
 * 构造 Skill 取数器。scope 由调用方闭包绑定，绝不接受模型参数携带身份。
 * enabledProviders 由调用方从已确认的数据源配置读取；未启用任何源时返回空结果（不报错）。
 */
export function createSkillDataFetcher(options: {
  scope: ChatScope;
  settings: AiModelSettings;
  enabledProviders: ChatDataProvider[];
  sessionGuard?: () => Promise<void>;
}): SkillDataFetcher {
  const { scope, settings, enabledProviders, sessionGuard } = options;
  return async (hint) => {
    const evidence: SkillFetchEvidence[] = [];
    const notes: string[] = [];
    if (!enabledProviders.length) {
      return { text: "", evidence, notes: ["当前工作区未确认启用任何 MCP 数据源，无法实时取数；本报告仅基于已发布快照元数据。"] };
    }
    if (!settings.apiKey) {
      return { text: "", evidence, notes: ["未配置 AI 模型，无法执行 MCP 取数。"] };
    }

    const runtime = await buildChatRuntime(scope, sessionGuard, enabledProviders);
    const discovered = await runtime.tools.discover();
    // 只保留数据类 provider 的只读可用工具；不注入 skill 工具，避免递归。
    const dataTools = discovered.tools.filter(t => t.availability === "available" && t.provider !== "skills");
    const byName = new Map(dataTools.map(t => [t.name, t]));
    if (!dataTools.length) {
      return { text: "", evidence, notes: ["已启用的数据源当前没有可用的只读工具，无法实时取数。"] };
    }

    // 按当前 Skill 声明的工具分层：primary 给完整参数签名，其余只读工具只给名字兜底。
    const { primary, fallback } = rankSkillTools(dataTools, hint.declaredTools);
    const primaryText = primary.slice(0, 40)
      .map(t => `- ${t.name} [${t.provider}]: ${short(t.description, 200)} 参数: ${short(JSON.stringify(t.inputSchema?.properties ?? {}), 400)}`)
      .join("\n");
    // 搜索/发现类工具是「无 ASIN 时先找竞品 ASIN」的前置步骤：必须给参数签名，否则模型
    // 只看裸工具名无法判断它是关键词/竞品搜索，会退而用无关数据（如店铺商品目录）代替。
    const isDiscoveryTool = (name: string) => /(search|find|list|discover|competitor|keyword|products|node|market)/i.test(name);
    const fallbackText = fallback.slice(0, 40).map(t => {
      if (isDiscoveryTool(t.name)) {
        return `- ${t.name} [${t.provider}]: ${short(t.description, 120)} 参数: ${short(JSON.stringify(t.inputSchema?.properties ?? {}), 300)}`;
      }
      return `- ${t.name} [${t.provider}]`;
    }).join("\n");
    const toolListText = [
      primaryText ? `【本技能声明的工具，优先使用，含参数签名】\n${primaryText}` : "",
      fallbackText ? `【其他可用只读工具，仅在声明工具无法满足时按需使用，调用前先确认参数；其中搜索/发现类工具可用于先找竞品 ASIN】\n${fallbackText}` : "",
    ].filter(Boolean).join("\n");
    const system = FETCH_PROTOCOL + `\n当前时间(UTC): ${new Date().toISOString()}\n可用工具（只能从中选择）：\n${toolListText}`;
    const history: Array<{ role: string; content: string }> = [{
      role: "user",
      content: buildFetchTask(hint.steps, hint.inputs, short(hint.skillSummary, 400)),
    }];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHAT_LIMITS.requestTimeoutMs);
    let collected = "";
    try {
      for (let turn = 0; turn < CHAT_LIMITS.maxTurns; turn++) {
        const prompt = history.map(h => `${h.role === "system" ? "系统" : h.role === "user" ? "用户" : "工具"}: ${h.content}`).join("\n\n");
        const raw = await callModel(settings, system, prompt.slice(-CHAT_LIMITS.maxContextChars), controller.signal);
        const action = parseAction(raw);
        if (!action) break;
        if (action.action === "data") {
          // 诚实闸门：一次工具都没成功调用就输出 data，说明模型在复述任务文字而非真实取数。
          // 给一次纠正机会，明确要求先真实调用工具；仍违规则不采纳这段数据。
          const okCount = evidence.filter((e) => e.status === "ok").length;
          if (okCount === 0 && turn < CHAT_LIMITS.maxTurns - 1) {
            history.push({ role: "assistant", content: raw });
            history.push({ role: "tool", content: "你尚未成功调用任何工具。禁止未取数就输出 data。请立即从上方「可用工具」选择一个发起真实调用（给了 ASIN 就查该 ASIN，没给就先搜竞品），拿到真实返回后再整理 data。" });
            continue;
          }
          if (okCount === 0) {
            notes.push("取数模型未执行任何真实工具调用，本轮不采纳其文字结论（避免以复述冒充数据）。");
            break;
          }
          collected = action.data ?? "";
          break;
        }
        if (action.action === "tool") {
          if (evidence.length >= CHAT_LIMITS.maxToolCalls) break;
          const name = action.tool ?? "";
          const tool = byName.get(name);
          if (!tool) { notes.push(`工具 ${short(name, 60)} 不在允许清单，已跳过。`); continue; }
          const started = Date.now();
          const seq = evidence.length + 1;
          const argsSummary = short(JSON.stringify(action.arguments ?? {}), 300);
          try {
            const result = await runtime.tools.call(name, (action.arguments ?? {}) as never, controller.signal, tool.inputSchema as never);
            await sessionGuard?.();
            const bounded = boundResult(result);
            evidence.push({ seq, provider: tool.provider, tool: tool.remoteName ?? name, argsSummary, rowCount: bounded.rowCount, status: "ok", durationMs: Date.now() - started });
            history.push({ role: "assistant", content: JSON.stringify({ action: "tool", tool: name, arguments: action.arguments ?? {} }) });
            history.push({ role: "tool", content: `${name} 返回：${bounded.text}` });
          } catch (error) {
            const code = error instanceof Error ? error.message.slice(0, 80) : "TOOL_FAILED";
            // 参数类错误回传精确原因（如 SCHEMA_REQUIRED:$.asin），让模型自修正重试；
            // 不可用/授权/Schema 变更等不可修正错误才如实告知不可得。遵循 MCP self-correction 规范。
            const detail = error instanceof RuntimeToolError ? error.detail : undefined;
            const feedback = toolFailureFeedback(name, { code, detail });
            evidence.push({ seq, provider: tool.provider, tool: tool.remoteName ?? name, argsSummary, status: "error", errorCode: code, durationMs: Date.now() - started });
            history.push({ role: "assistant", content: JSON.stringify({ action: "tool", tool: name, arguments: action.arguments ?? {} }) });
            history.push({ role: "tool", content: feedback.content });
          }
        }
      }
    } catch (error) {
      notes.push(`取数过程被中断：${error instanceof Error ? error.message.slice(0, 100) : "未知错误"}。`);
    } finally {
      clearTimeout(timeout);
    }

    if (!collected && evidence.some(e => e.status === "ok")) {
      notes.push("已调用数据源工具，但模型未能整理出数据结论；相关数值不写入报告。");
    }
    return { text: collected, evidence, notes };
  };
}
