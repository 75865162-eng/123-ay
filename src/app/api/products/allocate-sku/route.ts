import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { assertWorkspaceAccess } from "@/lib/workspace/access";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { prisma } from "@/lib/db/prisma";
import { allocateSkuForNewProduct } from "@/lib/products/sku-allocation-service";

export const runtime = "nodejs";

/**
 * Reserve a fresh SKU for a "new product" form. Callers invoke this when the
 * form opens (not at save time) so two concurrent editors can never be handed
 * the same number. The reservation is short-lived and auto-expires.
 */
export async function POST(request: Request) {
  try {
    // Match POST /api/products: either edit or create permission can add a
    // product, so either can reserve a SKU for a new form.
    const editPermission = await requireApiPermission("products", "edit", request);
    let user = editPermission.ok ? editPermission.user : null;
    if (!user) {
      const createPermission = await requireApiPermission("products", "create", request);
      if (!createPermission.ok) return createPermission.response;
      user = createPermission.user;
    }

    const scope = workspaceScopeFromRequest(request);
    if (!(await assertWorkspaceAccess(user.organizationId, scope.workspaceId, user.id, undefined, request))) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const allocated = await allocateSkuForNewProduct({
      prisma,
      organizationId: user.organizationId,
      workspaceId: scope.workspaceId,
      ownerUserId: user.id,
    });

    return NextResponse.json(allocated, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to allocate SKU.";
    console.error("[api/products/allocate-sku]", { result: "error", message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
