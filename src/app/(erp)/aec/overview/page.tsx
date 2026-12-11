import { AppShell } from "@/components/app-shell/app-shell";
import { AecWorkbench } from "@/components/aec/aec-workbench";
export const metadata = { title: "经营决策驾驶舱 · AEC" };
export default function AecOverviewPage() {
  return <AppShell title="经营决策驾驶舱" subtitle="商品经营策略中枢 · 真实数据影子运行 · 只计算不自动执行"><AecWorkbench view="overview" /></AppShell>;
}
