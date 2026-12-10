"use client";

import { PrefetchLink } from "@/components/app-shell/prefetch-link";
import { ReplicaWorkbench } from "@/components/sellfox/replica/replica-workbench";
import { amazonPerformancePage } from "@/lib/amazon/performance-page";

/** 亚马逊数据模块的一级导航：聚焦经营分析相关入口，当前页高亮。 */
const NAV = [
  { href: "/amazon/performance", label: "销售利润" },
  { href: "/amazon/sales-traffic", label: "销售与流量" },
  { href: "/amazon/catalog", label: "在线商品与库存" },
  { href: "/amazon/settlement-summary", label: "结算月度汇总" },
  { href: "/amazon/sku-profit-final", label: "SKU 最终利润" },
];

export function AmazonPerformanceWorkbench() {
  return (
    <div>
      <nav className="sf-tabs" aria-label="亚马逊数据页面">
        {NAV.map((item) => (
          <PrefetchLink key={item.href} href={item.href} aria-current={item.href === amazonPerformancePage.href ? "page" : undefined}>
            {item.label}
          </PrefetchLink>
        ))}
      </nav>
      <ReplicaWorkbench page={amazonPerformancePage} />
    </div>
  );
}
