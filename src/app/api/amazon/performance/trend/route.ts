import { NextResponse } from "next/server";
import { requireAmazonReadSession } from "@/lib/auth/amazon-read-session";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { AmazonPerfError, readAmazonPerformanceTrend } from "@/lib/amazon/performance-read";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

/** 亚马逊销售利润「分析」弹窗逐日真实数据：按当前行 ASIN/MSKU/站点单取，缺日 null 不补零。 */
export async function GET(request: Request) {
  try {
    const permission = await requireAmazonReadSession(request);
    if (!permission.ok) return permission.response;
    const scope = workspaceScopeFromRequest(request);
    const p = new URL(request.url).searchParams;
    const date = (key: string) => { const v = p.get(key)?.trim() ?? ""; if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AmazonPerfError(`${key} 必须是 YYYY-MM-DD。`); return v; };
    const body = await readAmazonPerformanceTrend(
      { organizationId: permission.user.organizationId, workspaceId: scope.workspaceId },
      { from: date("from"), to: date("to"), asin: p.get("asin")?.trim() || undefined, msku: p.get("msku")?.trim() || undefined, marketplace: p.get("marketplace")?.trim() || undefined },
    );
    return NextResponse.json(body, { headers });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof AmazonPerfError ? error.message : "读取趋势失败，请稍后重试。" },
      { status: error instanceof AmazonPerfError ? error.status : 500, headers },
    );
  }
}
