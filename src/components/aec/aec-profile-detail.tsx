"use client";
/** AEC 经营详情四区：A 经营属性 / B 需求与库存 / C 广告经营 / D AI 决策。真实数据，缺数据 NEEDS_DATA。 */
import { useCallback, useEffect, useState } from "react";
import { workspaceScopeChangedEventName } from "@/lib/workspace/workspace-scope-events";

type Detail = {
  id: string; asin: string; sku: string; accountId: string; marketplace: string; note: string;
  labels: string;
  tags: Array<{ dimension: string; code: string; source: string; locked: boolean; ruleVersion: string }>;
  history: Array<{ fromCode: string | null; toCode: string; reason: string; createdAt: string }>;
};
type Health = { level: string; label: string; fbaCoverageMonths: number | null; supplyCoverageMonths: number | null; stockoutDate: string | null; snapshotAt: string | null; reasons: string[]; reason?: string };

function headers(): Headers {
  const h = new Headers();
  try { const v = JSON.parse(localStorage.getItem("amazon_bulk_ad_workspace_scope") ?? "{}") as { workspaceId?: string }; h.set("x-workspace-id", v.workspaceId || "default"); }
  catch { h.set("x-workspace-id", "default"); }
  return h;
}
function Val({ v }: { v: unknown }) { return v === null || v === undefined || v === "" ? <span className="text-muted">NEEDS_DATA</span> : <>{String(v)}</>; }

export function AecProfileDetail({ profileId }: { profileId: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [d, h] = await Promise.all([
        fetch(`/api/aec/profiles/${profileId}`, { headers: headers(), cache: "no-store" }),
        fetch(`/api/aec/inventory-health?profileId=${encodeURIComponent(profileId)}`, { headers: headers(), cache: "no-store" }),
      ]);
      const dj = await d.json().catch(() => ({}));
      if (!d.ok) throw Error(dj.error ?? "读取经营详情失败");
      setDetail(dj.item as Detail);
      setHealth((await h.json().catch(() => ({}))) as Health);
    } catch (e) { setError(e instanceof Error ? e.message : "读取失败"); }
    finally { setLoading(false); }
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const reset = () => { setDetail(null); setHealth(null); };
    window.addEventListener(workspaceScopeChangedEventName, reset);
    return () => window.removeEventListener(workspaceScopeChangedEventName, reset);
  }, []);

  if (loading) return <p className="p-4 text-sm text-muted">读取中…</p>;
  if (error) return <p role="alert" className="p-4 text-sm text-danger-ink">{error}</p>;
  if (!detail) return <p className="p-4 text-sm text-muted">无经营档案。</p>;

  const dimLabel: Record<string, string> = { LIFECYCLE: "生命周期", STRATEGY: "经营策略", SEASON: "季节属性", GOAL: "经营目标" };
  return (
    <div className="grid gap-4 p-4 text-sm">
      <section className="rounded border border-border bg-surface p-4">
        <h2 className="mb-2 font-semibold">A. 商品经营属性</h2>
        <p className="text-muted">ASIN <Val v={detail.asin} /> · SKU <Val v={detail.sku} /> · 店铺 <Val v={detail.accountId} /> · 站点 <Val v={detail.marketplace} /></p>
        <p className="mt-1">综合标签：<strong>{detail.labels || "NEEDS_DATA"}</strong></p>
        <div className="mt-2 flex flex-wrap gap-2">
          {detail.tags.map(t => <span key={t.dimension} className="rounded border border-border px-2 py-0.5 text-xs">{dimLabel[t.dimension] ?? t.dimension}: {t.code}{t.locked ? "（人工锁定）" : ""}</span>)}
        </div>
        {detail.history.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-muted">标签变更历史（{detail.history.length}）</summary>
          <ul className="mt-1 space-y-0.5 text-xs text-muted">{detail.history.map((h, i) => <li key={i}>{h.createdAt.slice(0, 10)} · {h.fromCode || "—"} → {h.toCode} · {h.reason || "—"}</li>)}</ul>
        </details>}
      </section>
      <section className="rounded border border-border bg-surface p-4">
        <h2 className="mb-2 font-semibold">B. 需求与库存预测</h2>
        {health ? <>
          <p>库存健康：<strong className={health.level === "STOCKOUT_IMMINENT" ? "text-danger-ink" : ""}>{health.label}</strong> · FBA 覆盖 <Val v={health.fbaCoverageMonths !== null ? `${health.fbaCoverageMonths} 月` : null} /> · 供给覆盖 <Val v={health.supplyCoverageMonths !== null ? `${health.supplyCoverageMonths} 月` : null} /></p>
          <p className="mt-1">预计断货日：<Val v={health.stockoutDate} /> · 快照：<Val v={health.snapshotAt} /></p>
          {health.reasons?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-muted">{health.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}
          {health.reason && <p className="mt-1 text-xs text-muted">{health.reason}</p>}
        </> : <p className="text-muted">NEEDS_DATA（无库存快照或预测）</p>}
      </section>
      <section className="rounded border border-border bg-surface p-4">
        <h2 className="mb-2 font-semibold">C. 广告经营分析</h2>
        <p className="text-muted">广告花费 / 销售额 / ACOS / TACOS / CTR / CVR 来自 Amazon Ads 报表；按 SKU 关联见「PPC 经营指标」。本页不复制广告原始报表，避免重复口径。</p>
      </section>
      <section className="rounded border border-border bg-surface p-4">
        <h2 className="mb-2 font-semibold">D. AI 决策</h2>
        <p className="text-muted">决策草稿、证据与规则版本见「AI 决策任务中心」。影子运行不自动执行。</p>
      </section>
    </div>
  );
}
