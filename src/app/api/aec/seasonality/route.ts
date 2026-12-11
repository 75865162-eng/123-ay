import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { resolveWeights, saveWeights, listWeightVersions } from "@/lib/aec/seasonality-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const profileId = new URL(request.url).searchParams.get("profileId") ?? "";
    if (!profileId) return NextResponse.json({ error: "缺少 profileId。" }, { status: 400, headers });
    const [current, versions] = await Promise.all([resolveWeights(scope, profileId), listWeightVersions(scope, profileId)]);
    return NextResponse.json({ current, versions }, { headers });
  } catch (e) {
    console.error("[aec.seasonality.get]", e);
    return NextResponse.json({ error: "读取季节权重失败。" }, { status: 500, headers });
  }
}

export async function POST(request: Request) {
  const p = await requireApiPermission("products", "edit", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const body = await request.json().catch(() => ({}));
    const profileId = String(body.profileId ?? "").trim();
    if (!profileId) return NextResponse.json({ error: "缺少 profileId。" }, { status: 400, headers });
    return NextResponse.json({ item: await saveWeights(scope, profileId, body) }, { headers });
  } catch (e) {
    if (e instanceof WmsError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    console.error("[aec.seasonality.post]", e);
    return NextResponse.json({ error: "保存季节权重失败。" }, { status: 500, headers });
  }
}
