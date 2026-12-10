import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireAmazonReadSession } from "@/lib/auth/amazon-read-session";
import { workspaceScopeFromRequest } from "@/lib/workspace/scope";
import { auditAmazonDataRead } from "@/lib/amazon-sync/read-audit";
import { AmazonPerfError, parseAmazonPerfQuery, readAmazonPerformance } from "@/lib/amazon/performance-read";
import { amazonPerformancePage } from "@/lib/amazon/performance-page";

export const runtime = "nodejs";

function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/** 亚马逊版销售利润导出：按当前筛选导出聚合结果（全部页），缺失值保持空，不造数。 */
export async function GET(request: Request) {
  try {
    const permission = await requireAmazonReadSession(request);
    if (!permission.ok) return permission.response;
    const scope = workspaceScopeFromRequest(request);
    const tenantScope = { organizationId: permission.user.organizationId, workspaceId: scope.workspaceId };
    await auditAmazonDataRead(tenantScope, permission.user.id, "amazon/performance/export", permission.user.role);

    const url = new URL(request.url);
    const requested = parseAmazonPerfQuery(url);
    // 导出全部：分页放大到后端上限，保证跨页完整（生产本页 96 ASIN，远低于上限）。
    const query = { ...requested, page: 1, pageSize: 500 };
    const result = await readAmazonPerformance(query, tenantScope);

    const wanted = url.searchParams.getAll("column").filter(Boolean);
    const columns = amazonPerformancePage.columns.filter((c) => (wanted.length ? wanted.includes(c.key) : c.defaultVisible !== false));
    const headers = columns.map((c) => c.label);
    const pick = (row: Record<string, unknown>, key: string): unknown => key === "store" ? row.name : row[key];

    if (url.searchParams.get("format") === "csv") {
      const data = result.rows.map((row) => columns.map((c) => csvCell(pick(row, c.key) ?? "")));
      const output = [headers.map(csvCell), ...data].join("\r\n");
      return new Response(`\uFEFF${output}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="amazon-performance-${requested.from || "all"}-${requested.to || "all"}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("亚马逊销售利润");
    sheet.columns = columns.map((c) => ({ header: c.label, key: c.key, width: c.kind === "image" ? 10 : c.key === "identity" ? 40 : 16 }));
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF176B87" } };
    for (const row of result.rows) sheet.addRow(Object.fromEntries(columns.map((c) => [c.key, pick(row, c.key) ?? ""])));
    const output = await workbook.xlsx.writeBuffer();
    return new Response(output, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="amazon-performance-${requested.from || "all"}-${requested.to || "all"}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof AmazonPerfError ? error.message : "导出亚马逊销售利润失败，请稍后重试。" },
      { status: error instanceof AmazonPerfError ? error.status : 500 },
    );
  }
}
