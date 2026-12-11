import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { getProfile } from "@/lib/aec/tag-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const { id } = await ctx.params;
    return NextResponse.json({ item: await getProfile(scope, id) }, { headers });
  } catch (e) {
    if (e instanceof WmsError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    console.error("[aec.profile.get]", e);
    return NextResponse.json({ error: "读取 AEC 主档失败。" }, { status: 500, headers });
  }
}
