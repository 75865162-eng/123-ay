import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { WmsError } from "@/lib/wms/contracts";
import { runAndRecordDecision, queryDecisions } from "@/lib/aec/decision-service";
import type { AecDecisionInput } from "@/lib/aec/decision";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const p = await requireApiPermission("products", "view", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    return NextResponse.json({ items: await queryDecisions(scope, new URL(request.url).searchParams) }, { headers });
  } catch (e) {
    console.error("[aec.decisions.get]", e);
    return NextResponse.json({ error: "读取决策记录失败。" }, { status: 500, headers });
  }
}

/** 影子运行：计算并记录决策，不执行任何广告/采购动作。 */
export async function POST(request: Request) {
  const p = await requireApiPermission("products", "edit", request);
  if (!p.ok) return p.response;
  try {
    const scope = { organizationId: p.user.organizationId, workspaceId: workspaceScopeFromRequest(request).workspaceId, actorUserId: p.user.id };
    const body = await request.json().catch(() => ({}));
    const profileId = String(body.profileId ?? "").trim();
    if (!profileId) return NextResponse.json({ error: "缺少 profileId。" }, { status: 400, headers });
    const input = body.input as AecDecisionInput;
    if (!input || typeof input !== "object") return NextResponse.json({ error: "缺少决策输入。" }, { status: 400, headers });
    return NextResponse.json(await runAndRecordDecision(scope, profileId, input), { headers });
  } catch (e) {
    if (e instanceof WmsError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    console.error("[aec.decisions.post]", e);
    return NextResponse.json({ error: "决策计算失败。" }, { status: 500, headers });
  }
}
