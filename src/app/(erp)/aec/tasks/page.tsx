import { AppShell } from "@/components/app-shell/app-shell";
import { AecWorkbench } from "@/components/aec/aec-workbench";
export const metadata = { title: "AI 决策任务中心 · AEC" };
export default function AecTasksPage() {
  return <AppShell title="AI 决策任务中心" subtitle="影子运行决策草稿 · 规则版本与证据可追溯 · 未自动执行"><AecWorkbench view="tasks" /></AppShell>;
}
