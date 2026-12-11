import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { queryHistory } from "@/lib/aec/tag-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const profileId = new URL(request.url).searchParams.get("profileId") ?? undefined;
    return NextResponse.json({ items: await queryHistory(scope, profileId) }, { headers });
  } catch (e) {
    console.error("[aec.history]", e);
    return NextResponse.json({ error: "读取标签历史失败。" }, { status: 500, headers });
  }
}
