import { NextResponse } from "next/server";
import { requireAmazonReadSession } from "@/lib/auth/amazon-read-session";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { auditAmazonDataRead } from "@/lib/amazon-sync/read-audit";
import { AmazonPerfError, parseAmazonPerfQuery, readAmazonPerformance } from "@/lib/amazon/performance-read";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

/** 亚马逊版销售利润工作台：表格形式对齐赛狐，数据来自亚马逊销售与流量报告。 */
export async function GET(request: Request) {
  try {
    const permission = await requireAmazonReadSession(request);
    if (!permission.ok) return permission.response;
    const scope = workspaceScopeFromRequest(request);
    const tenantScope = { organizationId: permission.user.organizationId, workspaceId: scope.workspaceId };
    await auditAmazonDataRead(tenantScope, permission.user.id, "amazon/performance", permission.user.role);
    const query = parseAmazonPerfQuery(new URL(request.url));
    return NextResponse.json(await readAmazonPerformance(query, tenantScope), { headers });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof AmazonPerfError ? error.message : "读取亚马逊销售利润失败，请稍后重试。" },
      { status: error instanceof AmazonPerfError ? error.status : 500, headers },
    );
  }
}
