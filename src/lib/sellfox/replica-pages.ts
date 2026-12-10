export type ReplicaId = "sales" | "performance" | "listings" | "orders" | "shipments" | "restock" | "amazonPerformance";

/**
 * 数据源注入：把赛狐表格形式复用到其它数据源（如亚马逊）时，仅覆盖数据端点与文案。
 * 所有字段缺省时，ReplicaWorkbench 行为与赛狐页完全一致（零回归）。
 */
export type ReplicaDataSource = {
  /** 是否渲染赛狐顶部 tab 导航；亚马逊页用自身导航，设为 false。 */
  showSellfoxTabs?: boolean;
  /** 汇率端点；缺省 /api/sellfox/fx-rates。 */
  fxEndpoint?: string;
  /** 店铺概览端点；缺省 /api/sellfox/overview。 */
  overviewEndpoint?: string;
  /** 逐日趋势端点；缺省 /api/sellfox/performance/trend。 */
  trendEndpoint?: string;
  /** 服务端导出端点前缀（拼 ? 参数）；缺省 /api/sellfox/{domain}/export。 */
  exportEndpoint?: string;
  /** 帮助弹窗文案；缺省赛狐只读复刻说明。 */
  helpMessage?: string;
  /** 写操作禁用原因前缀；缺省赛狐说明。 */
  writeNotice?: string;
  /** 导出文件名前缀；缺省 sellfox。 */
  filePrefix?: string;
  /** 分析弹窗是否走独立趋势接口（fetchTrend）；缺省 false（用行内 daily）。 */
  fetchTrend?: boolean;
};
export type ReplicaColumnKind = "text" | "image" | "qty" | "decimal" | "money" | "rate" | "store" | "mskuPrice" | "skuName" | "titleAsin" | "asinMsku" | "salesWindow" | "tags" | "people" | "metric" | "missing" | "icon";
export type ReplicaColumn = { key: string; label: string; kind?: ReplicaColumnKind; defaultVisible?: boolean; sortable?: boolean; hint?: string };
export type ReplicaAction = { id: string; label: string; disabled?: boolean; reason?: string };
export type ReplicaDimension = { id: string; label: string; disabled?: boolean; reason?: string };
export type ReplicaCheck = { id: string; label: string; disabled?: boolean; reason?: string };
export type ReplicaQuery = "workbench" | "agent" | "snapshot" | "stub";

export type ReplicaPage = {
  id: ReplicaId;
  href: string;
  title: string;
  nav: string;
  subtitle: string;
  endpoint: string;
  /** 数据源注入；缺省走赛狐全套端点与文案，保证赛狐页零回归。 */
  dataSource?: ReplicaDataSource;
  stub: boolean;
  query: ReplicaQuery;
  dimensions: ReplicaDimension[];
  /** 首屏默认维度；缺省取第一个可用维度。 */
  defaultDimension?: string;
  /** 首屏默认排序列；缺省不排序。金额/销量页默认对主指标降序，进入即见头部商品（对齐 wimoor 默认降序）。 */
  defaultSortBy?: string;
  metrics: { id: string; label: string }[];
  searchTypes: { id: string; label: string }[];
  showDate: boolean;
  dateLabel: string;
  currency: boolean;
  fulfillment: boolean;
  status: boolean;
  tagFilter: boolean;
  salespersonFilter: boolean;
  columns: ReplicaColumn[];
  actions: ReplicaAction[];
  checks: ReplicaCheck[];
  emptyTitle: string;
  emptyHint: string;
};

const locked = "赛狐页面有此控件，本地快照没有对应字段，不造数。";
const noWrite = "此复刻页不发起同步或导入，避免写入数据库。";
const salesDims: ReplicaDimension[] = [
  { id: "asin", label: "ASIN" },
  { id: "parentAsin", label: "父ASIN" },
  { id: "msku", label: "MSKU" },
  { id: "sku", label: "SKU" },
  { id: "spu", label: "SPU" },
  { id: "store", label: "店铺" },
  { id: "developer", label: "开发员" },
  { id: "category", label: "品类", disabled: true, reason: "销量/利润日快照没有品类字段；Listing 快照的 bsrCategory 尚未同步，接入前不造数。" },
  { id: "salesperson", label: "业务员", disabled: true, reason: "销量日快照没有业务员维度，不从 Listing 开发员伪造。" },
];

const searchAsin = [
  { id: "asin", label: "ASIN" },
  { id: "parentAsin", label: "父ASIN" },
  { id: "msku", label: "MSKU" },
  { id: "sku", label: "SKU" },
  { id: "title", label: "标题" },
];

export const replicaPages: ReplicaPage[] = [
  {
    id: "sales",
    href: "/sellfox/sales",
    title: "销量统计",
    nav: "数据 → 销量统计",
    subtitle: "读取 SellfoxSalesDailySnapshot 汇总。同步按钮不在此页写入。",
    endpoint: "/api/sellfox/sales",
    stub: false,
    query: "workbench",
    dimensions: salesDims,
    // 销量页首屏按品名(MSKU) grain：经真实赛狐页面 1:1 校准并由测试锁定。
    // v4 规划文档 D1 称「默认 ASIN」为一般性描述，不覆盖实地校准结果；保持 msku。
    defaultDimension: "msku",
    // 首屏按当前指标（默认销量）降序，进入即见头部商品，对齐 wimoor 金额列默认 desc。
    defaultSortBy: "subtotal",
    metrics: [
      { id: "quantity", label: "销量" },
      { id: "orders", label: "订单量" },
      { id: "revenue", label: "销售额" },
    ],
    searchTypes: searchAsin,
    showDate: true,
    dateLabel: "日期范围",
    currency: true,
    fulfillment: true,
    status: false,
    tagFilter: true,
    salespersonFilter: true,
    columns: [
      { key: "sku", label: "品名/品SKU", kind: "skuName" },
      { key: "mainImage", label: "图片", kind: "image" },
      { key: "store", label: "店铺/站点", kind: "store" },
      { key: "quantity", label: "销量", kind: "qty", sortable: true, hint: "所选日期区间的销量合计，与小计（指标=销量）口径一致。" },
      { key: "totalInventory", label: "FBA总库存", kind: "qty", hint: "取最近一次 FBA 库存快照的可售 + 在途合计；任一行缺快照则该行留空，不补 0。" },
      { key: "awdInventory", label: "AWD库存", kind: "missing", hint: "快照未包含 AWD 库存字段，显示 - 表示无数据，不补 0。" },
      { key: "awdInTransit", label: "AWD在途", kind: "missing", hint: "快照未包含 AWD 在途字段，显示 - 表示无数据，不补 0。" },
      { key: "subtotal", label: "小计", kind: "metric", sortable: true, hint: "当前指标在所选区间内的合计；金额按币种分列，不跨币种相加。" },
      { key: "asin", label: "ASIN", defaultVisible: false },
      { key: "parentAsin", label: "父ASIN", defaultVisible: false },
      { key: "msku", label: "MSKU/售价", kind: "mskuPrice", defaultVisible: false },
      { key: "analysis", label: "分析", kind: "icon", defaultVisible: false },
      { key: "operations", label: "运营", kind: "icon", defaultVisible: false },
      { key: "insight", label: "销量洞察", kind: "icon", defaultVisible: false },
      { key: "spu", label: "款名/SPU", kind: "missing", defaultVisible: false },
      { key: "productTags", label: "产品标签", kind: "tags", defaultVisible: false },
      { key: "title", label: "标题", defaultVisible: false },
      { key: "salesperson", label: "业务员", kind: "people", defaultVisible: false },
      { key: "owner", label: "业绩归属人", kind: "missing", defaultVisible: false },
      { key: "category", label: "分类", kind: "missing", defaultVisible: false },
      { key: "brand", label: "商品品牌", defaultVisible: false },
      { key: "fulfillable", label: "FBA可售", kind: "qty", defaultVisible: false },
    ],
    actions: [
      { id: "sync", label: "同步", disabled: true, reason: noWrite },
      { id: "export", label: "导出" },
      { id: "columns", label: "自定义列" },
      { id: "refresh", label: "刷新" },
      { id: "help", label: "帮助" },
    ],
    checks: [
      { id: "parentAsin", label: "按父ASIN汇总" },
      { id: "realtime", label: "实时统计", disabled: true, reason: "页面只读已同步快照，不在浏览器里拉赛狐。" },
      { id: "hideZero", label: "隐藏销量为0的产品" },
      { id: "evaluation", label: "测评产品", disabled: true, reason: locked },
      { id: "exchange", label: "去除换货销量", disabled: true, reason: locked },
    ],
    emptyTitle: "暂无数据",
    emptyHint: "当前店铺和日期范围内没有销量快照。",
  },
  {
    id: "performance",
    href: "/sellfox/performance",
    title: "销售利润",
    nav: "数据 → 销售利润",
    subtitle: "读取 SellfoxProductDailySnapshot。金额缺失保持空白，不补 0。",
    endpoint: "/api/sellfox/performance",
    stub: false,
    query: "workbench",
    dimensions: salesDims.map((item) => item.id === "salesperson" ? { id: "salesperson", label: "业务员", disabled: true, reason: "利润查询维度没有业务员键；业务员只作筛选（payload.userNameList）。" } : item),
    // 首屏按销售额降序，进入即见头部商品，对齐 wimoor 金额列默认 desc。
    defaultSortBy: "saleRevenue",
    metrics: [],
    searchTypes: searchAsin,
    showDate: true,
    dateLabel: "订购时间",
    currency: true,
    fulfillment: true,
    status: false,
    tagFilter: true,
    salespersonFilter: true,
    columns: [
      { key: "mainImage", label: "图片", kind: "image", hint: "商品主图，取 Listing 当前快照或销售利润快照 imageUrl；缺失显示空图，不造图。" },
      { key: "identity", label: "标题/ASIN", kind: "titleAsin", hint: "标题取已同步的商品标题；ASIN 为亚马逊标准识别码，点击可在亚马逊打开。" },
      { key: "msku", label: "MSKU", hint: "卖家 SKU：亚马逊后台的商家库存编码；无对应值时显示“-”。" },
      { key: "parentAsin", label: "父ASIN", hint: "变体父体 ASIN，用于把同一款的子体归到一起。" },
      { key: "store", label: "店铺/站点", kind: "store", hint: "数据所属店铺与亚马逊站点。" },
      { key: "sku", label: "品名/SKU", kind: "skuName", hint: "品名与 SKU：品名取商品标题，SKU 为卖家自定义编码。" },
      { key: "analysis", label: "分析", kind: "icon", hint: "查看该行的日/周/月趋势与环比；数据取自当前筛选下已同步快照，缺日不补零。" },
      { key: "salesperson", label: "业务员", kind: "people", hint: "业务员取销售利润快照 userNameList（商品级属性）；多人以“、”分隔，仅作筛选，指标不拆分。" },
      { key: "grossProfit", label: "毛利润", kind: "money", hint: "毛利润 = 总收入 − 总支出（含各项平台费、采购成本、头程、广告、退款等）。下单时间口径，快照约 15 分钟更新一次。" },
      { key: "avgGrossProfit", label: "平均毛利润", kind: "money", hint: "平均毛利润 = 毛利润 ÷ 销量；销量为 0 时显示“-”。" },
      { key: "grossProfitRate", label: "毛利率", kind: "rate", hint: "毛利率 = 毛利润 ÷ 销售额；销售额为 0 时显示“-”。" },
      { key: "netProfitRate", label: "净销售额毛利率", kind: "rate", hint: "净销售额毛利率 = 毛利润 ÷ 净销售额；净销售额 = 销售额 − 商品折扣 + FBM 买家运费。" },
      { key: "saleRevenue", label: "销售额", kind: "money", sortable: true, hint: "销售额：Pending/Unshipped/Shipped 订单的产品金额求和（下单时间口径），不含移除订单。" },
      { key: "netRevenue", label: "净销售额", kind: "money", hint: "净销售额 = 销售额 − 商品折扣 + FBM 买家运费。" },
      { key: "orderNum", label: "订单量", kind: "qty", hint: "所选订购时间区间内的订单数量。" },
      { key: "fulfillable", label: "FBA可售", kind: "qty", hint: "最近一次 FBA 库存快照可售量；任一行缺快照则该行留空，不补 0。" },
      { key: "saleQuantity", label: "销量", kind: "qty", hint: "Pending/Unshipped/Shipped 订单的销量求和，不含移除订单与多渠道订单。" },
      { key: "evaluationSaleNum", label: "测评销量", kind: "qty", hint: "标记为测评订单的销量，默认按记账时间统计。" },
      { key: "channelSaleNum", label: "多渠道销量", kind: "qty", hint: "多渠道订单中非 canceled 状态的已订购数量之和。" },
      { key: "promotionDiscount", label: "促销折扣", kind: "money", hint: "促销折扣 = 商品折扣 + 运费折扣。" },
      { key: "giftWrapFee", label: "礼品包装费", kind: "money", hint: "客户支付给卖家的礼品包装费用。" },
      { key: "shippingChargeAmount", label: "买家运费", kind: "money", hint: "客户支付的运费金额，含 FBA 与 FBM 买家运费。" },
      // 以下为快照真实存在、赛狐也展示的费用字段；默认隐藏，可在「自定义列」勾选。
      { key: "adCost", label: "广告花费", kind: "money", defaultVisible: false, hint: "广告花费：SP/SB/SD/ST 等类型广告花费，与广告管理口径一致。" },
      { key: "commodityCost", label: "商品成本", kind: "money", defaultVisible: false, hint: "采购成本：按批次成本 > FBA 平均采购成本 > 商品列表采购成本的优先级取值。" },
      { key: "headTripPrice", label: "头程费用", kind: "money", defaultVisible: false, hint: "头程费用：按批次成本 > FBA 平均头程 > 商品列表头程的优先级取值。" },
      { key: "amazonCommissionPrice", label: "销售佣金", kind: "money", defaultVisible: false, hint: "亚马逊按售出商品收取一定比例的佣金。" },
      { key: "shippingPrice", label: "运费", kind: "money", defaultVisible: false, hint: "产品从仓库发往客户的物流配送费（含 FBA/FBM/多渠道）。" },
      { key: "taxPrice", label: "税费", kind: "money", defaultVisible: false, hint: "商品价格税、运费税、礼品包装税之和（买家支付给卖家的正项税）。" },
      { key: "refundNum", label: "退款量", kind: "qty", defaultVisible: false, hint: "按退款时间筛选的退款数量。" },
      { key: "refundPrice", label: "退款金额", kind: "money", defaultVisible: false, hint: "按退款时间筛选的退款总金额。" },
      { key: "refundRate", label: "退款率", kind: "rate", defaultVisible: false, hint: "退款率 = 退款量 ÷ 销量；销量为 0 时显示“-”。" },
      { key: "fbaQuantity", label: "FBA销量", kind: "qty", defaultVisible: false, hint: "由 FBA 履约的订单销量。" },
      { key: "fbmQuantity", label: "FBM销量", kind: "qty", defaultVisible: false, hint: "由卖家自履约（FBM）的订单销量。" },
      { key: "fbaStorageFeeAmount", label: "FBA仓储费", kind: "money", defaultVisible: false, hint: "月仓储费，亚马逊未返回真实数据前按日预估，20 号后去除“估”。" },
      { key: "fbaLongTermStorageFeeAmount", label: "长期仓储费", kind: "money", defaultVisible: false, hint: "长期仓储费，按当月长期仓储费报告的 MSKU 费用占比分摊。" },
      { key: "fbaOverageFeeAmount", label: "超量仓储费", kind: "money", defaultVisible: false, hint: "超量仓储费。" },
      { key: "promotionTotalAmount", label: "促销费", kind: "money", defaultVisible: false, hint: "促销费：秒杀费 + 优惠券 + Vine 之和。" },
      { key: "couponPaymentAmount", label: "优惠券", kind: "money", defaultVisible: false, hint: "亚马逊收取的优惠券服务费。" },
      { key: "sellerDealPaymentAmount", label: "秒杀费", kind: "money", defaultVisible: false, hint: "店铺内秒杀总费用。" },
      { key: "vineFeeAmount", label: "Vine费用", kind: "money", defaultVisible: false, hint: "Vine 计划费用。" },
      { key: "serviceFeeAmount", label: "服务费", kind: "money", defaultVisible: false, hint: "退货入仓费、库存配置费、合作承运费等服务类费用。" },
      { key: "compensationAmount", label: "赔偿金", kind: "money", defaultVisible: false, hint: "亚马逊对损坏、丢失等自身过失给予卖家的补偿。" },
      { key: "evaluationFee", label: "测评费", kind: "money", defaultVisible: false, hint: "取自测评订单的费用，默认按记账时间统计。" },
      { key: "chargebackAmount", label: "信用卡拒付退款", kind: "money", defaultVisible: false, hint: "买家通过信用卡公司发起的退款。" },
      { key: "guaranteeClaimAmount", label: "A-Z索赔退款", kind: "money", defaultVisible: false, hint: "与亚马逊商城交易保障索赔相关的扣款。" },
      { key: "shippingChargebackAmount", label: "买家运费扣除", kind: "money", defaultVisible: false, hint: "亚马逊代配送后收回的、此前支付给卖家的买家运费。" },
      { key: "giftwrapChargebackAmount", label: "礼品包装费扣除", kind: "money", defaultVisible: false, hint: "亚马逊代包装后收回的礼品包装费。" },
      { key: "costOfPointsGrantedAmount", label: "积分", kind: "money", defaultVisible: false, hint: "积分花费，日本站独有。" },
      { key: "orderOtherPriceAmount", label: "订单其他费", kind: "money", defaultVisible: false, hint: "付款类型订单维度的其他费汇总（固定费、数字服务费等）。" },
      { key: "digitalServicesFeeAmount", label: "数字服务费", kind: "money", defaultVisible: false, hint: "数字服务相关费用。" },
      { key: "otherPriceAmount", label: "其他费", kind: "money", defaultVisible: false, hint: "平台相关服务费，如图片服务费、SAFE-T 索赔等。" },
      { key: "subscriptionAmount", label: "订阅费", kind: "money", defaultVisible: false, hint: "卖家账号订阅费（店铺级费用）。" },
      { key: "codFeeAmount", label: "COD费用", kind: "money", defaultVisible: false, hint: "货到付款费用，含 COD 费与 COD 税。" },
      { key: "currency", label: "币种", defaultVisible: false, hint: "该行金额的原币种；金额按币种分列，不跨币种相加。" },
      { key: "notaxRevenue", label: "不含税销售额", kind: "missing", defaultVisible: false, hint: "赛狐按站点扣税后展示；本地快照无独立“不含税销售额”字段，显示“-”不造数。英德西法意荷瑞波比印日站点需要从销售额反推税费，暂未接入。" },
    ],
    actions: [
      { id: "customFee", label: "自定义费用", disabled: true, reason: noWrite },
      { id: "customMetric", label: "自定义指标", disabled: true, reason: locked },
      { id: "export", label: "导出" },
      { id: "columns", label: "自定义列" },
      { id: "refresh", label: "刷新" },
      { id: "help", label: "帮助" },
    ],
    checks: [
      { id: "onlySettle", label: "只统计已结算订单" },
      { id: "groupAsin", label: "按ASIN汇总" },
    ],
    emptyTitle: "暂无数据",
    emptyHint: "当前店铺和订购时间范围内没有销售利润快照。",
  },
  {
    id: "listings",
    href: "/sellfox/listings",
    title: "在线产品",
    nav: "销售 → 在线产品",
    subtitle: "读取 SellfoxListingSnapshot 的当前快照视图 sellfox_listing_current。",
    endpoint: "/api/sellfox/listings",
    stub: false,
    query: "agent",
    dimensions: [
      { id: "child", label: "子体" },
      { id: "parent", label: "父体", disabled: true, reason: "父体汇总未接入，不造父体行。" },
    ],
    metrics: [],
    searchTypes: searchAsin,
    showDate: true,
    dateLabel: "上架时间",
    currency: false,
    fulfillment: true,
    status: true,
    tagFilter: false,
    salespersonFilter: false,
    columns: [
      { key: "status", label: "状态" },
      { key: "mainImage", label: "图片", kind: "image" },
      { key: "asin", label: "ASIN/MSKU", kind: "asinMsku" },
      { key: "title", label: "标题" },
      { key: "analysis", label: "分析", kind: "icon" },
      { key: "attrs", label: "属性", kind: "missing" },
      { key: "productTags", label: "产品标签", kind: "tags" },
      { key: "parentAsin", label: "父ASIN" },
      { key: "parentSku", label: "父SKU" },
      { key: "fnsku", label: "FNSKU" },
      { key: "sku", label: "品名/SKU", kind: "skuName" },
      { key: "store", label: "店铺/站点", kind: "store" },
      { key: "price", label: "价格", kind: "money" },
      { key: "sales7", label: "7|14|30天销量", kind: "salesWindow" },
      { key: "fulfillable", label: "可售", kind: "qty" },
      { key: "salesperson", label: "业务员", kind: "missing" },
      { key: "ops", label: "操作", kind: "icon" },
    ],
    actions: [
      { id: "pair", label: "配对", disabled: true, reason: noWrite },
      { id: "autoPair", label: "自动配对", disabled: true, reason: noWrite },
      { id: "assign", label: "分配业务员", disabled: true, reason: noWrite },
      { id: "sync", label: "同步", disabled: true, reason: noWrite },
      { id: "price", label: "调价", disabled: true, reason: noWrite },
      { id: "print", label: "打印", disabled: true, reason: locked },
      { id: "tag", label: "标签", disabled: true, reason: noWrite },
      { id: "import", label: "导入/导出", disabled: true, reason: "导入会写数据；当前页导出请用右侧导出，只下载已加载行。" },
      { id: "export", label: "导出" },
      { id: "columns", label: "自定义列" },
      { id: "refresh", label: "刷新" },
    ],
    checks: [],
    emptyTitle: "暂无数据",
    emptyHint: "当前筛选下没有在线产品快照。",
  },
  {
    id: "orders",
    href: "/sellfox/orders",
    title: "全部订单",
    nav: "订单 → 全部订单",
    subtitle: "读取 SellfoxOrderSnapshot。Worker 每 12 小时同步，此页不写库。",
    endpoint: "/api/sellfox/orders",
    stub: false,
    query: "snapshot",
    dimensions: [
      { id: "current", label: "2025年至今" },
      { id: "history", label: "历史订单", disabled: true, reason: "没有订单快照，历史订单不单独造一份空表。" },
    ],
    metrics: [],
    searchTypes: [
      { id: "order", label: "订单号" },
      { id: "asin", label: "ASIN" },
      { id: "msku", label: "MSKU" },
      { id: "sku", label: "SKU" },
    ],
    showDate: true,
    dateLabel: "订购时间",
    currency: true,
    fulfillment: true,
    status: true,
    tagFilter: false,
    salespersonFilter: true,
    columns: [
      { key: "store", label: "店铺/站点" },
      { key: "orderId", label: "订单号" },
      { key: "sellerOrderId", label: "卖家订单号" },
      { key: "purchaseAt", label: "订购时间" },
      { key: "payAt", label: "付款时间" },
      { key: "refundAt", label: "退款时间" },
      { key: "status", label: "订单状态" },
      { key: "revenue", label: "销售收益" },
      { key: "asin", label: "图片/ASIN/MSKU" },
      { key: "sku", label: "品名/SKU" },
      { key: "qty", label: "销量" },
      { key: "refundQty", label: "退款量" },
      { key: "promo", label: "促销编码" },
      { key: "amount", label: "产品金额" },
      { key: "profit", label: "订单利润/订单利润率" },
      { key: "ops", label: "操作" },
    ],
    actions: [
      { id: "fee", label: "录入费用", disabled: true, reason: noWrite },
      { id: "eval", label: "标记测评", disabled: true, reason: noWrite },
      { id: "invoice", label: "上传发票", disabled: true, reason: noWrite },
      { id: "sync", label: "同步订单", disabled: true, reason: noWrite },
      { id: "cost", label: "导入成本", disabled: true, reason: noWrite },
      { id: "columns", label: "自定义列" },
      { id: "export", label: "导出" },
    ],
    checks: [{ id: "unlimited", label: "不限制时间", disabled: true, reason: "请用订购时间筛选；不提供无日期的全表扫描开关。" }],
    emptyTitle: "暂无数据",
    emptyHint: "当前店铺和订购时间范围内没有订单快照。",
  },
  {
    id: "shipments",
    href: "/sellfox/shipments",
    title: "货件",
    nav: "FBA → 货件",
    subtitle: "读取 SellfoxFbaShipmentSnapshot 的最近一次完整采集。接口失败的店铺单独列出。",
    endpoint: "/api/sellfox/shipments",
    stub: false,
    query: "snapshot",
    dimensions: [],
    metrics: [],
    searchTypes: [
      { id: "shipment", label: "货件编号" },
      { id: "msku", label: "MSKU" },
      { id: "asin", label: "ASIN" },
    ],
    showDate: true,
    dateLabel: "创建时间",
    currency: false,
    fulfillment: false,
    status: true,
    tagFilter: false,
    salespersonFilter: false,
    columns: [
      { key: "store", label: "店铺/站点" },
      { key: "shipmentId", label: "货件编号" },
      { key: "name", label: "货件名称" },
      { key: "status", label: "货件状态" },
      { key: "createdAt", label: "创建时间" },
      { key: "shippedAt", label: "发货时间" },
      { key: "mskuCount", label: "MSKU种类" },
      { key: "declared", label: "申报量" },
      { key: "shipped", label: "已发货" },
      { key: "received", label: "签收量" },
      { key: "fc", label: "物流中心" },
      { key: "ops", label: "操作" },
    ],
    actions: [
      { id: "sync", label: "同步", disabled: true, reason: noWrite },
      { id: "export", label: "导出" },
      { id: "columns", label: "自定义列" },
      { id: "refresh", label: "刷新" },
    ],
    checks: [],
    emptyTitle: "暂无数据",
    emptyHint: "当前筛选下没有货件快照。",
  },
  {
    id: "restock",
    href: "/sellfox/restock",
    title: "补货建议",
    nav: "FBA → 补货建议",
    subtitle: "按可售、在途和 7/14/30 日均实时计算。备货 30 天、安全 7 天，不另存建议表。",
    endpoint: "/api/sellfox/restock",
    stub: false,
    query: "snapshot",
    dimensions: [
      { id: "asin", label: "ASIN" },
      { id: "msku", label: "MSKU" },
    ],
    metrics: [],
    searchTypes: searchAsin,
    showDate: false,
    dateLabel: "",
    currency: false,
    fulfillment: true,
    status: true,
    tagFilter: false,
    salespersonFilter: false,
    columns: [
      { key: "mainImage", label: "图片", kind: "image" },
      { key: "asin", label: "ASIN/MSKU", kind: "asinMsku" },
      { key: "sku", label: "品名/SKU", kind: "skuName" },
      { key: "store", label: "店铺/站点" },
      { key: "fulfillable", label: "FBA可售", kind: "qty" },
      { key: "reservedQty", label: "预留", kind: "qty" },
      { key: "unsellable", label: "不可售", kind: "qty" },
      { key: "warehousing", label: "在仓", kind: "qty" },
      { key: "inTransit", label: "在途", kind: "qty" },
      { key: "avg7", label: "7日均", kind: "decimal" },
      { key: "avg14", label: "14日均", kind: "decimal" },
      { key: "avg30", label: "30日均", kind: "decimal" },
      { key: "daily", label: "加权日均", kind: "decimal" },
      { key: "cover", label: "可售天数", kind: "decimal" },
      { key: "suggest", label: "建议补货量", kind: "qty" },
      { key: "suggestDate", label: "建议补货日" },
      { key: "local", label: "本地发FBA", kind: "missing" },
      { key: "salesperson", label: "业务员", kind: "missing" },
    ],
    actions: [
      { id: "generate", label: "生成建议", disabled: true, reason: "打开页面即按当前快照计算，不另存建议。" },
      { id: "sync", label: "同步", disabled: true, reason: noWrite },
      { id: "export", label: "导出" },
      { id: "columns", label: "自定义列" },
      { id: "refresh", label: "刷新" },
    ],
    checks: [],
    emptyTitle: "暂无数据",
    emptyHint: "当前筛选下没有可计算的在线产品。",
  },
];

export function replicaPage(id: string) {
  return replicaPages.find((item) => item.id === id);
}

export type DatePreset = "today" | "yesterday" | "d7" | "d14" | "d30" | "m2" | "m3" | "d90" | "thisMonth" | "lastMonth" | "custom";

export function shanghaiToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addCalendarDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * 计算快捷区间的日期范围。
 * `days`：数据延迟天数（T+N）。亚马逊销量/广告快照有 T+1 延迟，传 1 时整段区间
 * 相对"今天"整体后移一天，避免打开页面就落在"今天全空"上（看起来像掉数）。
 * 默认 0 保持原有语义不变，既有测试与调用方不受影响。
 */
export function rangeForPreset(preset: DatePreset, today = shanghaiToday(), days = 0) {
  const anchor = days > 0 ? addCalendarDays(today, -days) : today;
  if (preset === "today") return { from: anchor, to: anchor };
  if (preset === "yesterday") {
    const day = addCalendarDays(anchor, -1);
    return { from: day, to: day };
  }
  if (preset === "d7") return { from: addCalendarDays(anchor, -6), to: anchor };
  if (preset === "d14") return { from: addCalendarDays(anchor, -13), to: anchor };
  if (preset === "d30") return { from: addCalendarDays(anchor, -29), to: anchor };
  // 近2/近3个月：按自然月回溯（与"上月"同口径），到 anchor 为止；覆盖月度复盘习惯。
  if (preset === "m2" || preset === "m3") {
    const months = preset === "m2" ? 2 : 3;
    const [year, month] = anchor.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - months, 1));
    return { from: start.toISOString().slice(0, 10), to: anchor };
  }
  if (preset === "d90") return { from: addCalendarDays(anchor, -89), to: anchor };
  if (preset === "thisMonth") return { from: `${anchor.slice(0, 8)}01`, to: anchor };
  if (preset === "lastMonth") {
    const [year, month] = anchor.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - 2, 1));
    const end = new Date(Date.UTC(year, month - 1, 0));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }
  return { from: "", to: "" };
}

export const datePresets: { id: DatePreset; label: string }[] = [
  { id: "today", label: "今天" },
  { id: "yesterday", label: "昨天" },
  { id: "d7", label: "近7天" },
  { id: "d14", label: "近14天" },
  { id: "d30", label: "近30天" },
  { id: "m2", label: "近2个月" },
  { id: "m3", label: "近3个月" },
  { id: "d90", label: "近90天" },
  { id: "thisMonth", label: "本月" },
  { id: "lastMonth", label: "上月" },
  { id: "custom", label: "自定义" },
];
