import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { batchSetTags } from "@/lib/aec/tag-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const p = await requireApiPermission("products", "edit", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const body = await request.json().catch(() => ({}));
    const items = body.items ?? body;
    return NextResponse.json(await batchSetTags(scope, items, Boolean(body.createMissing)), { headers });
  } catch (e) {
    if (e instanceof WmsError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    console.error("[aec.batch-tags]", e);
    return NextResponse.json({ error: "批量打标签失败。" }, { status: 500, headers });
  }
}
