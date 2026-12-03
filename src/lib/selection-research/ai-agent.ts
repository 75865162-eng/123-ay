import type { AiModelSettings } from "@/lib/ai-settings";
import { fetchAiApi } from "@/lib/server/ai-fetch";
import { buildAiRequestHeaders, buildAiTextEndpoint, buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import type { Action, Agent } from "./types";
import { parseAction } from "./fixture";

const PROMPT_CONTEXT_LIMIT = 180_000;
const TOOL_DESCRIPTION_LIMIT = 400;
const SKILL_MARKDOWN_LIMIT = 16_000;

/**
 * Bound the tool catalog inside the AI prompt without touching the authoritative schema used for
 * argument validation. Live MCP registries can expose a single schema with hundreds of properties
 * or deep anyOf/allOf trees (e.g. erp__data_query >120KB); embedding all of them verbatim pushed the
 * prompt past 180KB and failed every live research run with RESEARCH_CONTEXT_TOO_LARGE_REQUIRES_REVIEW.
 * The compact form keeps tool name, a short description, every property name/type and required list
 * so the model can still choose a tool and build arguments; the host re-validates against the full
 * registry schema at dispatch time.
 */
function compactToolForPrompt(tool: Record<string, unknown>): Record<string, unknown> {
  const source = tool.inputSchema;
  let inputSchema: Record<string, unknown> = { type: "object" };
  if (source && typeof source === "object" && !Array.isArray(source)) {
    const schema = source as Record<string, unknown>;
    const properties = schema.properties;
    if (properties && typeof properties === "object" && !Array.isArray(properties)) {
      const compactProperties: Record<string, Record<string, unknown>> = {};
      for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const prop = value as Record<string, unknown>;
          const entry: Record<string, unknown> = { type: typeof prop.type === "string" ? prop.type : "string" };
          if (typeof prop.description === "string") entry.description = prop.description.slice(0, 80);
          compactProperties[name] = entry;
        } else {
          compactProperties[name] = { type: "string" };
        }
      }
      inputSchema = { type: typeof schema.type === "string" ? schema.type : "object", properties: compactProperties };
      if (Array.isArray(schema.required)) inputSchema.required = (schema.required as unknown[]).slice(0, 100);
      inputSchema.note = "compact catalog view; full schema is re-checked by the host at dispatch time";
    }
  }
  const description = typeof tool.description === "string" ? tool.description.slice(0, TOOL_DESCRIPTION_LIMIT) : tool.description;
  return { ...tool, description, inputSchema };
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
    const compactTools = (context.tools as unknown as Record<string, unknown>[]).map(compactToolForPrompt);
    const compactSkill = compactSkillForPrompt(context.skill as unknown as Record<string, unknown>);
    const prompt = JSON.stringify({ skill: compactSkill, tools: compactTools, run: {
      id: run.id, validationFeedback: run.validationFeedback, brief: run.brief, requirement: run.requirement, asin: run.asin, marketplace: run.marketplace, stage: run.stage,
      requiredProviders: run.requiredProviders, selectedCandidateId: run.selectedCandidateId, results: run.results,
      calls: run.calls?.map(({ id, stage, provider, tool, arguments: args, status, rawResponse, errorCode }) => ({
        id, stage, provider, tool, arguments: args, status, errorCode,
        rawResponse: tool === "meta_load_skill" && args.skill_name === context.skill.name ? { note: "Exact Skill body is supplied in context.skill." } : rawResponse,
      })),
    } });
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
