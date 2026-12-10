import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/api-permissions";
import { sellfoxBrowseQuery, SellfoxBrowseError } from "@/lib/sellfox/browse-query";
import { sellfoxBrowseStoreIds } from "@/lib/sellfox/browse-store-scope";
import { attachPerformanceDaily } from "@/lib/sellfox/performance-trend";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";

export const runtime = "nodejs";

const MAX_MEMBERS = 20;
const MAX_DAYS = 366;
const SAFE_SKU = /^[A-Za-z0-9._:\-\s]{1,128}$/;

/**
 * 销售利润「分析」弹窗逐日真实数据，按需单取。
 *
 * 列表接口不再随每行返回 6 份日序列：打开弹窗时才按当前筛选 + 该行成员取一次，
 * 从源头压掉冷查询体积与服务端峰值内存。缺日仍保留 null，不补零。
 */
export async function GET(request: Request) {
  try {
    const permission = await requireApiPermission("sellfox", "view", request);
    if (!permission.ok) return permission.response;
    const scope = workspaceScopeFromRequest(request);
    const url = new URL(request.url);
    const query = sellfoxBrowseQuery(url, "performance");
    const storeIds = await sellfoxBrowseStoreIds(query, permission.user.organizationId, scope.workspaceId, {
      id: permission.user.id, role: permission.user.role,
    });

    const storeId = url.searchParams.get("storeId")?.trim() ?? "";
    const members = (url.searchParams.get("mskus") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
    const from = query.from ?? query.to;
    const to = query.to ?? query.from;
    if (!storeId || storeId.length > 256) throw new SellfoxBrowseError("缺少或无效的店铺标识。", 400);
    if (!members.length || members.length > MAX_MEMBERS || members.some((value) => !SAFE_SKU.test(value))) {
      throw new SellfoxBrowseError("缺少或无效的 MSKU 成员。", 400);
    }
    if (storeIds && !storeIds.includes(storeId)) throw new SellfoxBrowseError("店铺不属于当前数据授权范围。", 403);
    if (!from || !to) throw new SellfoxBrowseError("请先选择订购时间范围。", 400);
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) throw new SellfoxBrowseError("分析时间范围最多 366 天。", 400);

    const row: Record<string, unknown> = { storeId, members, msku: members[0] };
    await attachPerformanceDaily([row], {
      organizationId: permission.user.organizationId,
      workspaceId: scope.workspaceId,
    }, { from, to });
    return NextResponse.json({
      daily: row.daily ?? {},
      dailyQuantity: row.dailyQuantity ?? {},
      dailyProfit: row.dailyProfit ?? {},
      dailyOrders: row.dailyOrders ?? {},
      dailyNetRevenue: row.dailyNetRevenue ?? {},
      dailyAdCost: row.dailyAdCost ?? {},
      dates: Object.keys(row.daily ?? {}).sort(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof SellfoxBrowseError ? error.message : "读取销售利润趋势失败，请稍后重试。" },
      { status: error instanceof SellfoxBrowseError ? error.status : 500 },
    );
  }
}
