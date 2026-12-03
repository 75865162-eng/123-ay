import type { AiModelSettings } from "@/lib/ai-settings";
import { fetchAiApi } from "@/lib/server/ai-fetch";
import { buildAiRequestHeaders, buildAiTextEndpoint, buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import { canonicalResearchTool } from "./engine";
import { researchValidationMessages } from "./validation-feedback";
import type { Action, Agent } from "./types";
import { parseAction } from "./fixture";

const PROMPT_CONTEXT_LIMIT = 180_000;
const TOOL_CATALOG_LIMIT = 10_000;
const TOOL_PARAM_LIMIT = 5;
const SKILL_MARKDOWN_LIMIT = 16_000;
const RAW_RESPONSE_LIMIT = 8_000;

/**
 * Build the duobaoyu.ai-style compact tool catalog: the model sees tool NAMES (plus the canonical
 * skill name and a few parameter names) and picks a few per step. Live MCP registries expose 100+
 * tools whose full inputSchema can reach >120KB for a single tool; embedding them verbatim pushed
 * the prompt past 180KB and failed every live research run with RESEARCH_CONTEXT_TOO_LARGE_REQUIRES_REVIEW.
 *
 * Two representations are returned:
 *  - `tools`: minimal objects (name + empty inputSchema) so the model knows callable names and the
 *    host still re-validates arguments against the live registry schema at dispatch time (engine.ts).
 *  - `catalogText`: a <10KB plain-text table of `runtimeName => canonical | params` lines. This is the
 *    skill-field -> datasource-field map: Skills declare canonical tools (market_find_products etc.),
 *    the registry exposes runtime names (sellersprite__asin.list etc.), and canonicalResearchTool maps
 *    between them. Keeping both lets the model answer a Skill's canonical field with the real tool name.
 *    Each parameter is annotated with a compact type code and a `!` when required, so the model builds
 *    correctly-typed arguments on the first call (e.g. integer pages, non-empty string ids).
 */
const PARAM_TYPE_CODES: Record<string, string> = { string: "s", integer: "i", number: "n", boolean: "b", array: "a", object: "o" };

function compactParams(tool: Record<string, unknown>): string {
  const source = tool.inputSchema;
  if (!source || typeof source !== "object" || Array.isArray(source)) return "";
  const schema = source as Record<string, unknown>;
  const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
    ? schema.properties as Record<string, unknown> : {};
  const required = Array.isArray(schema.required) ? new Set(schema.required.filter((v): v is string => typeof v === "string")) : new Set<string>();
  const keys = Object.keys(properties);
  // Required first so the model always sees fields it MUST send within the budget.
  keys.sort((a, b) => Number(required.has(b)) - Number(required.has(a)));
  return keys.slice(0, TOOL_PARAM_LIMIT).map((key) => {
    const prop = properties[key];
    const type = prop && typeof prop === "object" && !Array.isArray(prop) && typeof (prop as Record<string, unknown>).type === "string"
      ? (prop as Record<string, unknown>).type as string : "string";
    return `${key}:${PARAM_TYPE_CODES[type] ?? "s"}${required.has(key) ? "!" : ""}`;
  }).join(",");
}

function buildToolCatalog(tools: Record<string, unknown>[]): { tools: Record<string, unknown>[]; catalogText: string } {
  const minimal = tools.map((tool) => ({ name: typeof tool.name === "string" ? tool.name : "", inputSchema: { type: "object" } }));
  const lines: string[] = [];
  for (const tool of tools) {
    const name = typeof tool.name === "string" ? tool.name : "";
    const canonical = canonicalResearchTool(name);
    const arrow = canonical && canonical !== name ? ` => ${canonical}` : "";
    lines.push(`${name}${arrow} | ${compactParams(tool)}`);
  }
  let catalogText = lines.join("\n");
  if (Buffer.byteLength(catalogText, "utf8") > TOOL_CATALOG_LIMIT) {
    // Fallback: names only, still under budget and enough for name-based dispatch.
    catalogText = tools.map((tool) => (typeof tool.name === "string" ? tool.name : "")).join("\n");
  }
  return { tools: minimal, catalogText };
}

function compactRawResponse(raw: unknown): unknown {
  if (raw === undefined || raw === null) return raw;
  const serialized = typeof raw === "string" ? raw : JSON.stringify(raw);
  if (serialized.length <= RAW_RESPONSE_LIMIT) return raw;
  return { truncated: true, note: "原始响应过大已截断；关键证据以结构化 results/claims 为准。", head: serialized.slice(0, RAW_RESPONSE_LIMIT) };
}

function compactSkillForPrompt(skill: Record<string, unknown>): Record<string, unknown> {
  if (typeof skill?.markdown !== "string" || skill.markdown.length <= SKILL_MARKDOWN_LIMIT) return skill;
  return { ...skill, markdown: skill.markdown.slice(0, SKILL_MARKDOWN_LIMIT) + "\n…[Skill 正文已截断，完整正文请用 meta_load_skill 加载]" };
}

/** Existing ERP AI transport, credentials remain exclusively in request headers. */
export function createResearchAiAgent(settings: AiModelSettings, request: typeof fetchAiApi = fetchAiApi): Agent {
  return { async next(context) {
    if (!settings.apiKey) throw new Error("RESEARCH_AI_NOT_CONFIGURED");
    // Keep full evidence persisted, but avoid repeating registry/Skill snapshots inside every AI request.
    const run = context.run;
    const catalog = buildToolCatalog(context.tools as unknown as Record<string, unknown>[]);
    const compactSkill = compactSkillForPrompt(context.skill as unknown as Record<string, unknown>);
    const prompt = JSON.stringify({
      skill: compactSkill,
      tools: catalog.tools,
      toolCatalog: catalog.catalogText,
      toolUsage: "只从 tools/catalogText 中选择实际注册的运行时工具名发起 call；catalogText 每行格式为 `运行时工具名 => skill规范名 | 参数名...`。Skill 用到的 market_* 等规范字段必须通过这里的 => 映射回运行时工具名，再用对应参数取数；不要用未注册的名字。参数以运行时真实 schema 为准，主机会在 dispatch 时校验。",
      run: {
        id: run.id,
        validationFeedback: run.validationFeedback ? {
          ...run.validationFeedback,
          message: researchValidationMessages[run.validationFeedback.code] ?? "上次结构校验失败，请修正后重新提交。",
        } : undefined,
        brief: run.brief, requirement: run.requirement, asin: run.asin, marketplace: run.marketplace, stage: run.stage,
        requiredProviders: run.requiredProviders, selectedCandidateId: run.selectedCandidateId, results: run.results,
        calls: run.calls?.map(({ id, stage, provider, tool, arguments: args, status, rawResponse, errorCode }) => ({
          id, stage, provider, tool, arguments: args, status, errorCode,
          rawResponse: tool === "meta_load_skill" && args.skill_name === context.skill.name
            ? { note: "Exact Skill body is supplied in context.skill." }
            : compactRawResponse(rawResponse),
        })),
      },
    });
    if (prompt.length > PROMPT_CONTEXT_LIMIT) throw new Error("RESEARCH_CONTEXT_TOO_LARGE_REQUIRES_REVIEW");
    const chat = settings.wireApi === "chat_completions";
    const response = await request(buildAiTextEndpoint(settings), {
      method: "POST", signal: AbortSignal.timeout(25_000), headers: buildAiRequestHeaders(settings),
      body: JSON.stringify(chat ? { model: settings.model, messages: [{ role: "system", content: context.instructions }, { role: "user", content: prompt }], response_format: { type: "json_object" } }
        : { ...buildResponsesRequestOptions(settings), model: settings.model, instructions: context.instructions, input: prompt, text: { format: { type: "json_object" } } }),
    });
    // Persist only a bounded host-generated status code, never provider text or secrets.
    if (!response.ok) throw new Error("RESEARCH_AI_HTTP_" + (Number.isInteger(response.status) && response.status >= 400 && response.status <= 599 ? response.status : "INVALID"));
    const value = await response.json() as { choices?: { message?: { content?: string } }[]; output_text?: string; output?: { content?: { text?: string }[] }[] };
    const text = chat ? value.choices?.[0]?.message?.content : value.output_text ?? value.output?.flatMap((part) => part.content ?? []).map((part) => part.text ?? "").join("\n");
    if (!text || text.includes(settings.apiKey)) throw new Error("UNSAFE_OR_EMPTY_AI_RESPONSE");
    return parseAction(text) as unknown as Action;
  } };
}
