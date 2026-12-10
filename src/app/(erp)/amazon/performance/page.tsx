import { AppShell } from "@/components/app-shell/app-shell";
import { AmazonPerformanceWorkbench } from "./_components/AmazonPerformanceWorkbench";

export const metadata = { title: "销售利润 · 亚马逊数据" };

export default function AmazonPerformancePage() {
  return (
    <AppShell
      title="销售利润"
      subtitle="亚马逊数据 → 销售利润。表格形式对齐赛狐；销量/销售额/订单/流量来自销售与流量报告，成本来自商品管理页采购价，缺失留空不造数。"
    >
      <AmazonPerformanceWorkbench />
    </AppShell>
  );
}
