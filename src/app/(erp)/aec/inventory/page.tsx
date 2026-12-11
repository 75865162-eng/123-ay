import { AppShell } from "@/components/app-shell/app-shell";
import { AecWorkbench } from "@/components/aec/aec-workbench";
export const metadata = { title: "库存补货中心 · AEC" };
export default function AecInventoryPage() {
  return <AppShell title="库存补货中心" subtitle="FBA 可售 + 带 ETA 在途 + 90 天模拟 · 2.5/3.5 月分档 · 断货优先"><AecWorkbench view="inventory" /></AppShell>;
}
