import { AppShell } from "@/components/app-shell/app-shell";
import { AecWorkbench } from "@/components/aec/aec-workbench";
export const metadata = { title: "季节性预测中心 · AEC" };
export default function AecSeasonalityPage() {
  return <AppShell title="季节性预测中心" subtitle="12 月权重 10–100 · 父级继承子级覆盖 · 权重是需求指数非增长百分比"><AecWorkbench view="seasonality" /></AppShell>;
}
