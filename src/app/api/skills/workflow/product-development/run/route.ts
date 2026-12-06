import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { assertWorkspaceAccess } from "@/lib/workspace/access";
import { workspaceScopeFromRequest, WorkspaceScopeError } from "@/lib/workspace/scope";
import { prisma } from "@/lib/db/prisma";
import { resolveUserAiTextSettings } from "@/lib/server/user-ai-settings";
import { loadSkillBody } from "@/lib/skill-engine/config";
import { SKILL_MODULE_ID, SKILL_RUN_ACTION, type DataSource, type StructuredReport, type SkillRunEvent } from "@/lib/skill-engine/types";
import { runSkill } from "@/lib/skill-engine/runner";
import { createSkillDataFetcher } from "@/lib/skill-engine/mcp-data-fetcher";
import { getChatDataSourceSnapshot } from "@/lib/ai-chat/data-sources";
import { getCurrentUserFromRequest } from "@/lib/auth/session";
import { exportReport } from "@/lib/skill-engine/exporter";
import { putReport } from "@/lib/skill-engine/report-store";
import { fetchAiApi } from "@/lib/server/ai-fetch";
import { withFetchRetry, isRetryableGatewayStatus, isRetryableNetworkError } from "@/lib/server/ai-fetch-retry";
import { buildAiRequestHeaders, buildAiTextEndpoint, buildResponsesRequestOptions } from "@/lib/server/ai-runtime";
import { extractChatCompletionText, extractOutputText, type ResponsesApiOutput } from "@/lib/listing-ai/client";
import {
  runProductDevelopmentWorkflow, PRODUCT_WORKFLOW_SLUG,
  type StepExecutor, type WorkflowEvent,
} from "@/lib/skill-engine/workflow-orchestrator";
import { buildFusionTask, parseFusionDocument, planFusionBatches, mergeFusionBatches, type FusionSource } from "@/lib/skill-engine/fusion-protocol";
import { renderFusionReport } from "@/lib/skill-engine/fusion-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 5 步串联取数+报告约需 600-800s，融合生成 10 章 JSON 偶发撞网关超时需重试，
// 留足余量避免平台在重试完成前砍断 SSE。
export const maxDuration = 1500;

type WrappedWorkflowEvent = { type: "workflow"; event: WorkflowEvent };
type StreamEvent =
  | WrappedWorkflowEvent
  | { type: "workflow_delta"; index: number; text: string }
  | { type: "fusion_start" }
  | { type: "fusion_done" }
  | { type: "done"; report: string; downloadId: string; historyId: string | null; fileName: string }
  | { type: "error"; code: string; message: string };

function extractAiText(data: unknown, chat: boolean): string {
  return chat
    ? extractChatCompletionText(data as Parameters<typeof extractChatCompletionText>[0])
    : extractOutputText(data as ResponsesApiOutput);
}

export async function POST(request: Request) {
  try {
    const permission = await requireApiPermission(SKILL_MODULE_ID, SKILL_RUN_ACTION, request);
    if (!permission.ok) return permission.response;
    const { user } = permission;

    let body: { inputs?: unknown };
    try {
      body = (await request.json()) as { inputs?: unknown };
    } catch {
      return NextResponse.json({ error: "请求体不是有效 JSON。" }, { status: 400 });
    }
    const inputs: Record<string, string> = {};
    if (body.inputs && typeof body.inputs === "object" && !Array.isArray(body.inputs)) {
      for (const [key, value] of Object.entries(body.inputs as Record<string, unknown>)) {
        if (typeof value === "string") inputs[key.slice(0, 60)] = value.slice(0, 2000);
      }
    }
    if (!inputs.brief?.trim()) {
      return NextResponse.json({ error: "请填写需求方向（brief）。" }, { status: 400 });
    }
    inputs.marketplace = (inputs.marketplace || "US").toUpperCase();
    inputs.dateRange = inputs.dateRange || "last30days";

    const scope = workspaceScopeFromRequest(request);
    if (process.env.DATABASE_URL && !(await assertWorkspaceAccess(user.organizationId, scope.workspaceId, user.id, undefined, request))) {
      return NextResponse.json({ error: "无权访问该工作区。" }, { status: 403 });
    }

    let sources: DataSource[] = [];
    if (process.env.DATABASE_URL) {
      const rows = await prisma.amazonSyncDataSource.findMany({
        where: { organizationId: user.organizationId, workspaceId: scope.workspaceId },
        select: {
          id: true, resource: true, sellerAccountId: true, marketplaceId: true,
          activeRunId: true, lastSuccessAt: true, rowCount: true, freshnessMinutes: true,
          publishedRun: { select: { status: true, executionVersion: true, resource: true, sourceId: true, finishedAt: true, stage: true } },
        },
        take: 201,
      });
      sources = rows.slice(0, 200).map((row) => ({ ...row, freshnessMinutes: row.freshnessMinutes ?? 1440 }));
    }

    const aiSettings = await resolveUserAiTextSettings(
      { organizationId: user.organizationId, id: user.id }, scope,
    );
    if (!aiSettings.apiKey) {
      return NextResponse.json({ error: "当前工作区未配置 AI 模型，无法生成开品文档。" }, { status: 400 });
    }

    const chatScope = { organizationId: user.organizationId, workspaceId: scope.workspaceId, userId: user.id };
    const sessionGuard = async () => {
      const current = await getCurrentUserFromRequest(request);
      if (!current || current.id !== user.id || current.organizationId !== user.organizationId) {
        throw new Error("ERP 登录会话已失效，请重新登录。");
      }
    };
    let dataFetcher: ReturnType<typeof createSkillDataFetcher> | undefined;
    try {
      const snapshot = await getChatDataSourceSnapshot(chatScope);
      if (snapshot.enabledProviders.length) {
        dataFetcher = createSkillDataFetcher({ scope: chatScope, settings: aiSettings, enabledProviders: snapshot.enabledProviders, sessionGuard });
      }
    } catch {
      // 数据源配置读取失败降级为无实时取数，步骤报告会如实标注 NEEDS_DATA。
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const push = (event: StreamEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        const workflowHistoryIds: Array<{ name: string; id: string | null }> = [];
        try {
          // StepExecutor：真正跑一个 skill，复用 runSkill + 落库；runSkill 的 step/delta 转发给前端。
          // persistReport 的结果用独立闭包变量接收（hook 里设置）。
          let persistedResult: { downloadId: string; historyId: string | null } | undefined;
          const executeStep: StepExecutor = async (args) => {
            persistedResult = undefined;
            const loaded = await loadSkillBody(args.slug);
            if (!loaded) throw new Error(`SKILL_NOT_FOUND: ${args.slug}`);
            let report: StructuredReport | undefined;
            const generator = runSkill(
              { view: loaded.view, body: loaded.body, inputs: args.inputs, aiSettings, sources, actor: user.id, dataFetcher, aiTimeoutMs: 180_000 },
              {
                persistReport: async (r, fileName) => {
                  report = r;
                  const bytes = await exportReport(loaded.view.exportFormat, r, fileName);
                  const downloadId = putReport({ bytes, fileName, format: loaded.view.exportFormat, organizationId: user.organizationId, userId: user.id });
                  let historyId: string | null = null;
                  try {
                    const { saveSkillRun } = await import("@/lib/skill-engine/run-history");
                    historyId = await saveSkillRun({
                      scope: { organizationId: user.organizationId, workspaceId: scope.workspaceId, ownerId: user.id },
                      slug: loaded.view.slug, skillName: loaded.view.name, inputs: args.inputs,
                      exportFormat: loaded.view.exportFormat, fileName, report: r, bytes,
                      model: aiSettings.model, provider: aiSettings.provider,
                      marketplace: String(args.inputs.marketplace ?? "").toUpperCase(),
                    });
                  } catch {
                    historyId = null;
                  }
                  workflowHistoryIds[args.index] = { name: args.name, id: historyId };
                  persistedResult = { downloadId, historyId };
                  return persistedResult;
                },
              },
            );
            for await (const event of generator as AsyncGenerator<SkillRunEvent>) {
              if (event.type === "step") {
                push({ type: "workflow", event: { type: "step_done", index: args.index, slug: args.slug, name: `${args.name} · ${event.step.label}`, asins: [], digits: 0 } });
              } else if (event.type === "delta") {
                push({ type: "workflow_delta", index: args.index, text: event.text });
              } else if (event.type === "error") {
                throw new Error(`${event.code}: ${event.message}`);
              }
            }
            const persisted = persistedResult as { downloadId: string; historyId: string | null } | undefined;
            if (!report || !persisted) throw new Error("STEP_NO_REPORT");
            return { report, downloadId: persisted.downloadId, historyId: persisted.historyId };
          };

          const result = await runProductDevelopmentWorkflow(inputs, {
            executeStep,
            emit: (event) => push({ type: "workflow", event }),
          });

          // 融合：把 5 步真实报告 JSON 交给 LLM 综合成 11 章文档。
          push({ type: "fusion_start" });
          const fusionSources: FusionSource[] = result.steps.map((s) => ({
            slug: s.slug,
            name: s.name,
            markdown: s.report?.markdown ?? "NEEDS_DATA（该步骤未成功执行）",
            rows: s.report?.rows ?? [],
          }));
          // 兜底：编排器历史链路可能漏传 ASIN（报告 ASIN 只在 rows、markdown 只写“已获取N个详情”）。
          // 这里从最终报告 rows + markdown 再汇总一次，确保融合 prompt 与头部显示真实 ASIN，而非 NEEDS_DATA。
          const { extractAsinsFromReport, pickPrimaryAsinFromReport } = await import("@/lib/skill-engine/asin-extract");
          const resolvedAsins = Array.from(new Set(result.steps.flatMap((s) =>
            s.report ? extractAsinsFromReport(s.report) : [],
          )));
          const finalDiscoveredAsins = resolvedAsins.length ? resolvedAsins : result.discoveredAsins;
          // 主 ASIN：优先编排器选出的；否则取报告里出现频次最高的；再否则取汇总列表首个。
          const primaryFromReports = result.steps
            .filter((s) => s.report)
            .map((s) => pickPrimaryAsinFromReport(s.report!))
            .find((a): a is string => Boolean(a)) ?? null;
          const finalPrimaryAsin = result.primaryAsin ?? primaryFromReports ?? resolvedAsins[0] ?? null;
          const chat = aiSettings.wireApi === "chat_completions";
          // 融合分批：一次生成 10 章大 JSON 稳定超过网关 100s 上限（524，重试也救不回），
          // 拆成每批 3 章、只注入相关步骤报告，单次输出小到能在网关窗口内完成，最后本地合并。
          const fusionInput = {
            requirement: inputs.brief,
            marketplace: inputs.marketplace,
            primaryAsin: finalPrimaryAsin,
            discoveredAsins: finalDiscoveredAsins,
            sources: fusionSources,
          };
          // 每批 1 章：实测复杂指令下 gpt-6-astra 生成 3 章稳定 >100s 撞 Cloudflare 524，
          // 单章（含表格/假设推演指令）实测 85-93s 且真实 prompt 更小（只注入依赖步骤），留足网关余量。
          const batches = planFusionBatches(1);
          // 每章串行曾导致 10 批累计超 maxDuration；服务器端实测 3 路并发单章 50-56s 稳定完成，
          //故按 3 路并发池调度，结果按批次顺序归并。偶发并发 fetch failed 由重试兜底。
          const runBatch = async (batch: (typeof batches)[number]) => {
            const task = buildFusionTask(fusionInput, batch);
            const requestBody = chat
              ? { model: aiSettings.model, messages: [{ role: "system", content: task.system }, { role: "user", content: task.user }], response_format: { type: "json_object" }, reasoning: { effort: "medium" } }
              : { ...buildResponsesRequestOptions(aiSettings, { reasoningEffort: "medium" }), model: aiSettings.model, instructions: task.system, input: task.user, text: { format: { type: "json_object" } } };
            const fusionResponse = await withFetchRetry(
              async () => {
                const res = await fetchAiApi(buildAiTextEndpoint(aiSettings), {
                  method: "POST", signal: AbortSignal.timeout(180_000),
                  headers: buildAiRequestHeaders(aiSettings), body: JSON.stringify(requestBody),
                });
                if (!res.ok && isRetryableGatewayStatus(res.status)) {
                  throw new Error(`AI_GATEWAY_TRANSIENT_${res.status}`);
                }
                return res;
              },
              {
                attempts: 4,
                delayMs: 800,
                shouldRetry: (e) => (e instanceof Error && e.message.startsWith("AI_GATEWAY_TRANSIENT_")) || isRetryableNetworkError(e),
                onRetry: (attempt, e) => console.warn(`[fusion] 批次${batch.start}-${batch.end} 瞬时错误，第 ${attempt} 次重试: ${e instanceof Error ? e.message : "unknown"}`),
              },
            );
            if (!fusionResponse.ok) throw new Error(`FUSION_AI_HTTP_${fusionResponse.status}`);
            const fusionText = extractAiText(await fusionResponse.json(), chat);
            if (!fusionText || fusionText.includes(aiSettings.apiKey)) throw new Error("FUSION_AI_UNSAFE");
            return parseFusionDocument(fusionText, batch);
          };
          const CONCURRENCY = 3;
          const parts: ReturnType<typeof parseFusionDocument>[] = new Array(batches.length);
          for (let i = 0; i < batches.length; i += CONCURRENCY) {
            const slice = batches.slice(i, i + CONCURRENCY);
            const results = await Promise.all(slice.map((b, j) => runBatch(b).then((r) => ({ i: i + j, r }))));
            for (const { i: idx, r } of results) parts[idx] = r;
          }
          const doc = mergeFusionBatches(parts);
          const html = renderFusionReport(doc, {
            requirement: inputs.brief, marketplace: inputs.marketplace,
            primaryAsin: finalPrimaryAsin, discoveredAsins: finalDiscoveredAsins,
            sources: fusionSources, historyIds: workflowHistoryIds.filter(Boolean), model: aiSettings.model,
            generatedAt: new Date().toISOString(), workflowErrors: result.errors,
          });
          push({ type: "fusion_done" });

          // 融合文档按 html 落库：复用 saveSkillRun/历史/下载底座，不新增表。
          const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
          const fileName = `开品文档_${(inputs.brief || "product").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40)}_${stamp}.html`;
          const bytes = new TextEncoder().encode(html);
          const downloadId = putReport({ bytes, fileName, format: "html", organizationId: user.organizationId, userId: user.id });
          let historyId: string | null = null;
          try {
            const { saveSkillRun } = await import("@/lib/skill-engine/run-history");
            historyId = await saveSkillRun({
              scope: { organizationId: user.organizationId, workspaceId: scope.workspaceId, ownerId: user.id },
              slug: PRODUCT_WORKFLOW_SLUG, skillName: "开品文档工作流", inputs,
              exportFormat: "html", fileName,
              report: { title: doc.title, markdown: html, rows: [], notes: ["由 5 步 Skill 报告经 LLM 综合生成，含原生数据附录。"] },
              bytes, model: aiSettings.model, provider: aiSettings.provider, marketplace: inputs.marketplace,
            });
          } catch {
            historyId = null;
          }
          push({ type: "done", report: html, downloadId, historyId, fileName });
        } catch (error) {
          const code = error instanceof Error ? error.message.split(":")[0].slice(0, 40) : "WORKFLOW_FAILED";
          push({ type: "error", code, message: error instanceof Error ? error.message.slice(0, 300) : "开品文档生成失败。" });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceScopeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : "运行请求失败。" }, { status: 500 });
  }
}
