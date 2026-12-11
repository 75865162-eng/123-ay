import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { queryProfiles, upsertProfile } from "@/lib/aec/tag-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

function err(error: unknown) {
  if (error instanceof WmsError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  console.error("[aec.profiles]", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  return NextResponse.json({ error: "AEC 商品策略服务暂不可用。" }, { status: 500, headers });
}

export async function GET(request: Request) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    return NextResponse.json({ items: await queryProfiles(scope, new URL(request.url).searchParams) }, { headers });
  } catch (e) { return err(e); }
}

export async function POST(request: Request) {
  const p = await requireApiPermission("products", "edit", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const body = await request.json().catch(() => ({}));
    return NextResponse.json({ item: await upsertProfile(scope, body) }, { headers });
  } catch (e) { return err(e); }
}
