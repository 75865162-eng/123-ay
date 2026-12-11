import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { setTag } from "@/lib/aec/tag-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const p = await requireApiPermission("products", "edit", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const { id } = await ctx.params;
    const body = await request.json().catch(() => ({}));
    // 人工在界面显式改标签 → force=true（编辑权限已校验）；系统自动写走 service 直接调用，不用此路由。
    return NextResponse.json({ item: await setTag(scope, id, body, true) }, { headers });
  } catch (e) {
    if (e instanceof WmsError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    console.error("[aec.tags]", e);
    return NextResponse.json({ error: "写入 AEC 标签失败。" }, { status: 500, headers });
  }
}
