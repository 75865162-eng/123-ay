import { AppShell } from "@/components/app-shell/app-shell";
import { AecProfileDetail } from "@/components/aec/aec-profile-detail";
export const metadata = { title: "经营详情 · AEC" };
export default async function AecDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppShell title="经营详情" subtitle="经营属性 · 需求库存 · 广告分析 · AI 决策"><AecProfileDetail profileId={id} /></AppShell>;
}
