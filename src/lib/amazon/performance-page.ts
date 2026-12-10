import type { ReplicaPage } from "@/lib/sellfox/replica-pages";

/**
 * 亚马逊版「销售利润」页配置：表格形式对齐赛狐 performance 页，
 * 数据源改为亚马逊销售与流量报告（AmazonSalesTrafficProductSnapshot），
 * 成本只取商品管理页 ProductRecord.purchasePrice，缺的不造数。
 *
 * 不加入 replicaPages 数组，因此赛狐导航（sellfox-nav / domain-tabs）零影响。
 */
export const amazonPerformancePage: ReplicaPage = {
  id: "amazonPerformance",
  href: "/amazon/performance",
  title: "销售利润",
  nav: "亚马逊数据 → 销售利润",
  subtitle: "读取亚马逊销售与流量报告（byASIN 日事实）；成本取商品管理页采购价，缺失留空不造数。",
  endpoint: "/api/amazon/performance",
  dataSource: {
    showSellfoxTabs: false,
    fxEndpoint: "/api/sellfox/fx-rates", // 复用同一批已复核汇率，仅影响展示换算
    overviewEndpoint: "/api/sellfox/overview", // 店铺/站点下拉名单
    trendEndpoint: "/api/amazon/performance/trend",
    exportEndpoint: "/api/amazon/performance/export",
    filePrefix: "amazon",
    fetchTrend: true,
    helpMessage: "本页把赛狐销售利润页的表格形式套用到亚马逊原生数据：销量/销售额/订单/流量来自销售与流量报告；成本来自商品管理页采购价（按 SKU 精确匹配）。可用维度、筛选、排序、分页、导出、自定义列、按ASIN汇总与分析弹窗；“同步/导入/费用/调价”等写操作本页仅说明状态，不写库。",
    writeNotice: "该操作会写入数据；亚马逊版销售利润页只读，不执行写入。",
  },
  stub: false,
  query: "workbench",
  dimensions: [
    { id: "asin", label: "ASIN" },
    { id: "parentAsin", label: "父ASIN" },
    { id: "msku", label: "MSKU" },
    { id: "sku", label: "SKU" },
    { id: "store", label: "店铺" },
  ],
  defaultDimension: "asin",
  defaultSortBy: "saleRevenue",
  metrics: [],
  searchTypes: [
    { id: "asin", label: "ASIN" },
    { id: "msku", label: "MSKU" },
    { id: "sku", label: "SKU" },
    { id: "title", label: "标题" },
  ],
  showDate: true,
  dateLabel: "统计日期",
  currency: true,
  fulfillment: false,
  status: false,
  tagFilter: false,
  salespersonFilter: false,
  columns: [
    { key: "mainImage", label: "图片", kind: "image", hint: "商品主图来自目录快照；亚马逊销售与流量报告不含图片 URL，缺失显示空图，不造图。" },
    { key: "identity", label: "标题/ASIN", kind: "titleAsin", hint: "标题取目录快照 itemName（真实字段）；ASIN 为亚马逊子体 ASIN，点击在亚马逊打开。" },
    { key: "msku", label: "MSKU", hint: "卖家 SKU（sellerSku），来自销售与流量报告；无对应值时显示“-”。" },
    { key: "parentAsin", label: "父ASIN", hint: "变体父体 ASIN，用于把同一款子体归到一起；报告未提供时显示“-”。" },
    { key: "store", label: "店铺/站点", kind: "store", hint: "数据所属店铺与亚马逊站点（Marketplace ID → 站点名）。" },
    { key: "analysis", label: "分析", kind: "icon", hint: "查看该行的日/周/月趋势；数据取自销售与流量报告的真实逐日序列，缺日不补零。" },
    { key: "grossProfit", label: "毛利润", kind: "money", hint: "毛利润 = 销售额 − 商品成本。商品成本来自商品管理页采购价（按 SKU 精确匹配）；匹配不到或跨币种缺已复核汇率时留空并标注原因，不造数。" },
    { key: "avgGrossProfit", label: "平均毛利润", kind: "money", hint: "平均毛利润 = 毛利润 ÷ 销量；销量为 0 或毛利润缺失时显示“-”。" },
    { key: "grossProfitRate", label: "毛利率", kind: "rate", hint: "毛利率 = 毛利润 ÷ 销售额；销售额为 0 或缺失时显示“-”。" },
    { key: "saleRevenue", label: "销售额", kind: "money", sortable: true, hint: "orderedProductSales（销售与流量报告 byASIN），原币种按币种分列，不跨币种相加。" },
    { key: "netRevenue", label: "净销售额", kind: "money", hint: "亚马逊销售报告口径 orderedProductSales，本数据源无独立折扣字段，与销售额同值。" },
    { key: "orderNum", label: "订单量", kind: "qty", hint: "totalOrderItems：所选日期区间内该 ASIN 的订购商品件数。" },
    { key: "saleQuantity", label: "销量", kind: "qty", hint: "unitsOrdered：所选日期区间的订购件数（销售与流量报告口径）。" },
    { key: "sessions", label: "会话数", kind: "qty", defaultVisible: false, hint: "sessions：买家详情页会话数，来自销售与流量报告。" },
    { key: "pageViews", label: "浏览量", kind: "qty", defaultVisible: false, hint: "pageViews：详情页浏览量，来自销售与流量报告。" },
    { key: "commodityCost", label: "商品成本", kind: "money", defaultVisible: false, hint: "采购成本：商品管理页 ProductRecord.purchasePrice，按 sellerSku 精确匹配；跨币种按已复核汇率折算，缺汇率/缺匹配留空。" },
    { key: "currency", label: "币种", defaultVisible: false, hint: "该行金额的原币种（orderedProductSales.currencyCode）；金额按币种分列，不跨币种相加。" },
  ],
  actions: [
    { id: "export", label: "导出" },
    { id: "columns", label: "自定义列" },
    { id: "refresh", label: "刷新" },
    { id: "help", label: "帮助" },
  ],
  checks: [
    { id: "hideZero", label: "隐藏销量为 0 的产品" },
    { id: "groupAsin", label: "按ASIN汇总" },
  ],
  emptyTitle: "暂无数据",
  emptyHint: "当前店铺和日期范围内没有亚马逊销售与流量快照，请到同步中心拉取后再刷新。",
};
