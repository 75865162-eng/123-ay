import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { ProductDevelopmentWorkflow } from "@/components/skills/product-development-workflow";
import { getAuthorizationContext } from "@/lib/auth/authorization-context";
import { roleCanPerformAction } from "@/lib/accounts/permissions";
import { SKILL_MODULE_ID } from "@/lib/skill-engine/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "开品文档工作流" };

export default async function ProductDevelopmentWorkflowPage() {
  const authorization = await getAuthorizationContext();
  if (!authorization) redirect(`/HKQ?next=${encodeURIComponent("/skills/workflow/product-development")}`);
  if (!roleCanPerformAction(authorization.user.role, SKILL_MODULE_ID, "view", authorization.permissions)) {
    redirect("/forbidden");
  }
  return (
    <AppShell title="开品文档工作流" subtitle="5 步 Skill 串联 · ASIN 自动传递 · 11 章融合成文">
      <div className="space-y-[var(--gap-section)]">
        <Link href="/skills" className="inline-block text-meta text-brand hover:underline">← 返回 Skill 库</Link>
        <ProductDevelopmentWorkflow />
      </div>
    </AppShell>
  );
}
