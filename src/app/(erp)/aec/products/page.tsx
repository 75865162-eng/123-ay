import { AppShell } from "@/components/app-shell/app-shell";
import { AecWorkbench } from "@/components/aec/aec-workbench";
export const metadata = { title: "商品策略中心 · AEC" };
export default function AecProductsPage() {
  return <AppShell title="商品策略中心" subtitle="生命周期 · 经营策略 · 季节属性 · 经营目标 · 候选批量打标签"><AecWorkbench view="products" /></AppShell>;
}
