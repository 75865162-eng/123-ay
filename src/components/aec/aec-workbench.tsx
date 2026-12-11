"use client";
/**
 * AEC 商品经营策略中枢 Workbench（统一组件，按 view 切换页面）。
 * 全部真实数据：来自 /api/aec/*。缺数据字段显示 NEEDS_DATA / 空，绝不造数。
 */
import { useCallback, useEffect, useState } from "react";
import { StandardDataTable } from "@/components/ui/table-variants";
import type { DataTableColumn } from "@/components/ui/data-table";
import { ListPageTemplate } from "@/components/templates/page-templates";
import { workspaceScopeChangedEventName } from "@/lib/workspace/workspace-scope-events";

type View = "overview" | "products" | "seasonality" | "inventory" | "tasks";

type Profile = {
  id: string; accountId: string; marketplace: string; asin: string; sku: string;
  labels: string; note: string; updatedAt: string;
  tags?: Array<{ dimension: string; code: string; source: string; locked: boolean }>;
};
type Decision = {
  id: string; status: string; kind: string; summary: string; profileId: string;
  ruleVersion: string; createdAt: string;
};

const cls = "h-9 min-w-0 rounded border border-border bg-background px-2 text-sm";
const btn = "h-9 rounded border border-border bg-background px-3 text-sm disabled:opacity-50";

function headersForScope(): Headers {
  const h = new Headers();
  try { const v = JSON.parse(localStorage.getItem("amazon_bulk_ad_workspace_scope") ?? "{}") as { workspaceId?: string }; h.set("x-workspace-id", v.workspaceId || "default"); }
  catch { h.set("x-workspace-id", "default"); }
  return h;
}
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { ...Object.fromEntries(headersForScope()), ...(init?.headers ?? {}) }, cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Error((json as { error?: string }).error ?? `请求失败(${res.status})`);
  return json as T;
}
const statusText: Record<string, string> = {
  EXECUTABLE_DRAFT: "可执行草稿", NEEDS_REVIEW: "待人工审核", BLOCKED: "已阻断",
};

export function AecWorkbench({ view }: { view: View }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [asin, setAsin] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tagDim, setTagDim] = useState("STRATEGY");
  const [tagCode, setTagCode] = useState("");
  const [batchResult, setBatchResult] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams();
      if (asin) params.set("asin", asin.toUpperCase());
      const [p, d] = await Promise.all([
        api<{ items: Profile[] }>(`/api/aec/profiles?${params}`),
        api<{ items: Decision[] }>("/api/aec/decisions"),
      ]);
      setProfiles(p.items ?? []); setDecisions(d.items ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "AEC 数据读取失败。"); }
    finally { setLoading(false); }
  }, [asin]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const reset = () => { setProfiles([]); setDecisions([]); };
    window.addEventListener(workspaceScopeChangedEventName, reset);
    return () => window.removeEventListener(workspaceScopeChangedEventName, reset);
  }, []);

  // 批量打标签（候选模式：运营选择维度+标签，对选中主档批量写入）
  const applyTag = async () => {
    if (!tagCode || selected.size === 0) return;
    setBatchResult("");
    try {
      const items = profiles.filter(p => selected.has(p.id)).map(p => ({
        accountId: p.accountId, marketplace: p.marketplace, asin: p.asin, sku: p.sku,
        dimension: tagDim, code: tagCode, source: "MANUAL",
      }));
      const r = await api<{ applied: number; skipped: unknown[] }>("/api/aec/profiles/batch-tags", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items }),
      });
      setBatchResult(`已应用 ${r.applied} 条${r.skipped.length ? `，跳过 ${r.skipped.length} 条` : ""}`);
      await load();
    } catch (e) { setBatchResult(e instanceof Error ? e.message : "批量打标签失败。"); }
  };

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next;
  });

  const productColumns: DataTableColumn<Profile>[] = [
    { key: "pick", header: "", width: 36, render: p => <input type="checkbox" aria-label={`选择 ${p.asin || p.sku}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} /> },
    { key: "asin", header: "ASIN / SKU", width: 170, render: p => <>{p.asin || "—"}<span className="block text-muted">{p.sku || "—"}</span></> },
    { key: "site", header: "店铺/站点", width: 130, render: p => <>{p.accountId || "—"}<span className="block text-muted">{p.marketplace || "—"}</span></> },
    { key: "labels", header: "综合标签", width: 260, render: p => p.labels || <span className="text-muted">NEEDS_DATA</span> },
    { key: "note", header: "备注", width: 140, render: p => p.note || "—" },
    { key: "updated", header: "更新于", width: 140, render: p => p.updatedAt.slice(0, 10) },
  ];
  const decisionColumns: DataTableColumn<Decision>[] = [
    { key: "status", header: "决策状态", width: 110, render: d => <span className={d.status === "BLOCKED" ? "text-danger-ink" : d.status === "EXECUTABLE_DRAFT" ? "text-success-ink" : "text-warning-ink"}>{statusText[d.status] ?? d.status}</span> },
    { key: "kind", header: "类型", width: 120, render: d => d.kind },
    { key: "summary", header: "摘要", width: 460, render: d => d.summary },
    { key: "rule", header: "规则版本", width: 100, render: d => d.ruleVersion || "—" },
    { key: "at", header: "生成于", width: 150, render: d => d.createdAt.slice(0, 16).replace("T", " ") },
  ];

  if (view === "overview") {
    const blocked = decisions.filter(d => d.status === "BLOCKED").length;
    const review = decisions.filter(d => d.status === "NEEDS_REVIEW").length;
    const drafts = decisions.filter(d => d.status === "EXECUTABLE_DRAFT").length;
    return (
      <ListPageTemplate
        header={<div className="space-y-1"><p className="text-body text-muted">AEC 经营决策驾驶舱 · 基于真实 ASIN 数据与影子运行决策汇总。<strong>只计算、不自动改广告、不下采购单。</strong></p>
          {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
          <div className="flex flex-wrap gap-4 text-sm">
            <span>经营档案 <strong>{profiles.length}</strong></span>
            <span className="text-danger-ink">已阻断 <strong>{blocked}</strong></span>
            <span className="text-warning-ink">待审核 <strong>{review}</strong></span>
            <span className="text-success-ink">可执行草稿 <strong>{drafts}</strong></span>
          </div>
        </div>}
        table={<StandardDataTable ariaLabel="AEC 经营决策记录" rows={decisions} getRowKey={d => d.id} columns={decisionColumns} empty={loading ? "读取中…" : "暂无决策记录（影子运行后生成）。"} />}
      />
    );
  }

  if (view === "products") {
    return (
      <ListPageTemplate
        header={<div className="space-y-1"><p className="text-body text-muted">商品策略中心：按生命周期/策略/季节/目标四维打标签，支持候选批量匹配。<strong>人工锁定标签系统不可覆盖。</strong></p>
          {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
        </div>}
        filters={<section className="space-y-3 border-b border-border pb-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs">ASIN<input className={cls} value={asin} onChange={e => setAsin(e.target.value)} placeholder="筛选 ASIN" /></label>
            <button type="button" className={btn} onClick={() => void load()} disabled={loading}>{loading ? "读取中…" : "刷新"}</button>
            <span className="text-xs text-muted" data-testid="aec-product-count">共 {profiles.length} 条经营档案</span>
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
            <label className="grid gap-1 text-xs">维度<select className={cls} value={tagDim} onChange={e => { setTagDim(e.target.value); setTagCode(""); }}>
              <option value="LIFECYCLE">生命周期</option><option value="STRATEGY">经营策略</option><option value="SEASON">季节属性</option><option value="GOAL">经营目标</option>
            </select></label>
            <label className="grid gap-1 text-xs">候选标签<select className={cls} value={tagCode} onChange={e => setTagCode(e.target.value)}>
              <option value="">请选择</option>
              {(tagDim === "LIFECYCLE" ? [["NEW","新品期"],["GROWTH","成长期"],["MATURE","成熟期"],["DECLINE","衰退期"]]
                : tagDim === "STRATEGY" ? [["CLEARANCE","清库存"],["OBSERVE","新品观察"],["EXPAND","积极扩量"],["CAP_AD","控制广告"],["PROFIT_FIRST","利润优先"],["STOP_REPLENISH","停止补货"]]
                : tagDim === "SEASON" ? [["YEAR_ROUND","全年销售"],["OFF_SEASON","淡季"],["PEAK_SEASON","旺季"],["PRE_PEAK","旺季前准备"],["POST_PEAK","旺季结束"]]
                : [["PROFIT_MAX","利润最大化"],["SALES_GROWTH","销售增长"],["TURNOVER","库存周转"],["RISK_CONTROL","风险控制"]]
              ).map(([c, l]) => <option key={c} value={c}>{l}</option>)}
            </select></label>
            <button type="button" className={btn} onClick={() => void applyTag()} disabled={loading || selected.size === 0 || !tagCode}>对选中 {selected.size} 项打标签</button>
            {batchResult && <span className="text-xs text-success-ink" data-testid="aec-batch-result">{batchResult}</span>}
          </div>
        </section>}
        table={<StandardDataTable ariaLabel="AEC 商品经营档案" rows={profiles} getRowKey={p => p.id} columns={productColumns} empty={loading ? "读取中…" : "暂无经营档案。请先在商品主档建立 ASIN/SKU 关联后创建 AEC 主档。"} />}
      />
    );
  }

  if (view === "seasonality") {
    return (
      <ListPageTemplate
        header={<div className="space-y-1"><p className="text-body text-muted">季节性预测中心：每个 ASIN 独立配置 12 个月权重（10–100），父级可继承、子级可覆盖。<strong>权重是相对需求指数，不是增长百分比；权重突变只重算预测与风险，不自动放大预算/采购。</strong></p>
          {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
        </div>}
        filters={<section className="flex flex-wrap items-end gap-2 border-b border-border pb-4">
          <label className="grid gap-1 text-xs">ASIN<input className={cls} value={asin} onChange={e => setAsin(e.target.value)} placeholder="选择经营档案后配置" /></label>
          <span className="text-xs text-muted">在「商品策略中心」选中档案可查看其 12 月权重配置；当前演示入口以真实档案为准。</span>
        </section>}
        table={<StandardDataTable ariaLabel="AEC 经营档案与季节权重" rows={profiles} getRowKey={p => p.id} columns={productColumns} empty={loading ? "读取中…" : "暂无可配置档案。"} />}
      />
    );
  }

  if (view === "inventory") {
    return (
      <ListPageTemplate
        header={<div className="space-y-1"><p className="text-body text-muted">库存补货中心：FBA 可售 + 带 ETA 在途 + 90 天逐日模拟，输出覆盖月数/2.5-3.5 分档/预计断货日/最晚发货日。<strong>无 ETA 在途不计入确定供给；晚于断货日到货不提前抵扣。</strong></p>
          {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
        </div>}
        table={<StandardDataTable ariaLabel="AEC 库存补货档案" rows={profiles} getRowKey={p => p.id} columns={productColumns} empty={loading ? "读取中…" : "暂无档案。"} />}
      />
    );
  }

  // tasks
  return (
    <ListPageTemplate
      header={<div className="space-y-1"><p className="text-body text-muted">AI 决策任务中心：影子运行产生的决策草稿与待审任务。<strong>每条决策带规则版本与证据指针，可追溯。</strong></p>
        {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      </div>}
      table={<StandardDataTable ariaLabel="AEC 决策任务" rows={decisions} getRowKey={d => d.id} columns={decisionColumns} empty={loading ? "读取中…" : "暂无决策任务。"} />}
    />
  );
}
