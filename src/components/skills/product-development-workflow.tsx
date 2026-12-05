"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { Check, Download, LoaderCircle, Play, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { extHeaders } from "@/lib/workspace/ext-headers";

type StepState = {
  index: number;
  name: string;
  status: "running" | "done" | "error";
  detail?: string;
};

type StreamEvent =
  | { type: "workflow"; event: { type: string; index: number; name?: string; slug?: string; asins?: string[]; digits?: number; message?: string; attempt?: number } }
  | { type: "workflow_delta"; index: number; text: string }
  | { type: "fusion_start" }
  | { type: "fusion_done" }
  | { type: "done"; report: string; downloadId: string; historyId: string | null; fileName: string }
  | { type: "error"; code: string; message: string };

const STEPS = ["细分市场发现", "产品深度研究", "差评痛点分析", "关税与到岸成本", "候选评分与利润", "11章融合成文"];

export function ProductDevelopmentWorkflow() {
  const [brief, setBrief] = useState("");
  const [marketplace, setMarketplace] = useState("US");
  const [steps, setSteps] = useState<StepState[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [download, setDownload] = useState<{ downloadId: string; historyId: string | null; fileName: string } | null>(null);
  const reportRef = useRef<HTMLDivElement | null>(null);

  const upsert = useCallback((s: StepState) => {
    setSteps((current) => {
      const next = [...current];
      const i = next.findIndex((x) => x.index === s.index);
      if (i >= 0) next[i] = { ...next[i], ...s };
      else next.push(s);
      return next.sort((a, b) => a.index - b.index);
    });
  }, []);

  const run = useCallback(async () => {
    if (running) return;
    if (!brief.trim()) { setError("请填写需求方向。"); return; }
    setRunning(true);
    setError("");
    setSteps([]);
    setDownload(null);
    try {
      const response = await fetch("/api/skills/workflow/product-development/run", {
        method: "POST", headers: extHeaders(true),
        body: JSON.stringify({ inputs: { brief, marketplace, dateRange: "last30days" } }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `运行请求失败（HTTP ${response.status}）。`);
      }
      if (!response.body) throw new Error("服务端未返回流式响应。");
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      const handle = (line: string) => {
        if (!line.startsWith("data:")) return;
        const raw = line.slice(5).trim();
        if (!raw) return;
        let event: StreamEvent;
        try { event = JSON.parse(raw) as StreamEvent; } catch { return; }
        if (event.type === "workflow") {
          const e = event.event;
          if (e.type === "step_start") {
            upsert({ index: e.index, name: STEPS[e.index] ?? e.name ?? "步骤", status: "running" });
          } else if (e.type === "step_done") {
            const extra = e.asins?.length ? ` · 竞品ASIN ${e.asins.slice(0, 3).join("/")}` : "";
            upsert({ index: e.index, name: STEPS[e.index] ?? e.name ?? "步骤", status: "done", detail: `${e.digits ?? 0}数字${extra}` });
          } else if (e.type === "step_error") {
            upsert({ index: e.index, name: STEPS[e.index] ?? e.name ?? "步骤", status: "error", detail: e.message });
          } else if (e.type === "retry") {
            upsert({ index: e.index, name: STEPS[e.index] ?? e.name ?? "步骤", status: "running", detail: `第${e.attempt}次尝试 · 未取得竞品ASIN，重试取数` });
          }
        } else if (event.type === "fusion_start") {
          upsert({ index: 5, name: STEPS[5], status: "running" });
        } else if (event.type === "fusion_done") {
          upsert({ index: 5, name: STEPS[5], status: "done", detail: "10章AI结论 + 来源审计 + 原生附录" });
        } else if (event.type === "done") {
          setDownload({ downloadId: event.downloadId, historyId: event.historyId, fileName: event.fileName });
        } else if (event.type === "error") {
          setError(`${event.code}: ${event.message}`);
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handle(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) handle(buffer);
      reportRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "运行失败。");
    } finally {
      setRunning(false);
    }
  }, [brief, marketplace, running, upsert]);

  const downloadUrl = download
    ? download.historyId
      ? `/api/skills/runs/${encodeURIComponent(download.historyId)}/document`
      : `/api/skills/product-development/export/${encodeURIComponent(download.downloadId)}`
    : "";

  return (
    <div className="space-y-[var(--gap-section)]" ref={reportRef}>
      <section className="rounded-lg border border-border bg-surface p-[var(--pad-card)]">
        <h2 className="mb-1 text-section font-semibold text-foreground">开品文档工作流 · 从方向到工厂清单</h2>
        <p className="mb-4 text-sm text-muted">
          自动串联 5 个 Skill：细分发现 → 产品研究 → 差评分析 → 到岸成本 → 候选评分，
          上游竞品 ASIN 自动传给下游，最后把 5 份真实报告交给大模型综合成 11 章开品文档（含来源审计与原生数据附录）。
          本流程会调用付费市场数据，请确认已启用只读数据源。
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className="text-meta font-semibold">需求方向</span>
            <input className="erp-field w-full" value={brief} onChange={(e) => setBrief(e.target.value)}
              placeholder="例如：美国站三管腰挂箭袋 arrow bag quiver，靶射/狩猎场景" />
          </label>
          <label className="space-y-1">
            <span className="text-meta font-semibold">站点</span>
            <select className="erp-field w-full" value={marketplace} onChange={(e) => setMarketplace(e.target.value)}>
              {["US", "UK", "DE", "FR", "CA", "JP", "AU"].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4"><Button onClick={() => void run()} disabled={running}>
          {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          {running ? "运行中（约 5–15 分钟）…" : "生成开品文档"}
        </Button></div>
      </section>

      {steps.length > 0 && <section className="rounded-lg border border-border bg-surface p-[var(--pad-card)]">
        <h3 className="mb-3 text-section font-semibold">执行进度</h3>
        <ol className="space-y-2">
          {steps.map((s) => <li key={s.index} className="flex items-center gap-2 text-sm">
            {s.status === "running" ? <LoaderCircle className="h-4 w-4 animate-spin text-brand" />
              : s.status === "done" ? <Check className="h-4 w-4 text-emerald-600" />
                : <X className="h-4 w-4 text-red-600" />}
            <span className="font-semibold">{s.index + 1}. {s.name}</span>
            {s.detail && <span className="text-muted">— {s.detail}</span>}
          </li>)}
        </ol>
      </section>}

      {error && <Alert tone="danger">{error}</Alert>}

      {download && <section className="rounded-lg border border-border bg-surface p-[var(--pad-card)]">
        <h3 className="mb-2 text-section font-semibold text-emerald-700">开品文档已生成</h3>
        <p className="mb-3 text-sm text-muted">含 11 章决策结论、显式假设沙盘、来源与审计、原生数据附录。</p>
        <a href={downloadUrl} download={download.fileName} className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm hover:border-brand">
          <Download className="h-4 w-4" /> 下载 {download.fileName}
        </a>
        {download.historyId && <p className="mt-2 text-sm"><Link className="text-brand underline" href={`/lili/v2/start?run=${encodeURIComponent(download.historyId)}`}>到历史回看</Link></p>}
      </section>}
    </div>
  );
}
