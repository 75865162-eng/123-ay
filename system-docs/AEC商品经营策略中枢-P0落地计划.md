# AEC 商品经营策略中枢 — P0 落地计划（基于现况审计）

> 依据：`审计完现况 给这个让chatgpt 写P0.txt`（AEC 六层能力 + 四期规划）
> 审计基线：仓库 `/workspace/123-ay-main` @ `48a1fd9c`
> 日期：2026-12-11

---

## 0. 一句话结论

文档定义的 P0 是「先建底座」：**商品经营标签 + 12 月季节权重 + SKU 级需求预测 + 库存健康分档 + 前端落地页**。
现况是：六层能力里已有 **6 个确定性底座**，但散落在不同模块、粒度不对、没有统一编排，且**前端几乎没有展示位**。
所以 P0 的本质不是"从零开发"，而是 **把已有底座收编成 AEC 数据模型 + 补 SKU 粒度 + 建 3~4 个落地页**。不重复造轮子是硬约束。

---

## 1. 现况审计（已查清，逐层对照）

| 层 | 文档要求 | 现况（证据） | P0 处理 |
|---|---|---|---|
| **商品属性** | 生命周期/策略/季节/目标标签，来源+锁定+历史 | `ProductRecord` 有 `sku/asin/purchasePrice/accountId/marketplace/payload`（schema:573）；`status` 是**工作流状态**非生命周期；标签仅 Sellfox 读模型 `productTags/productTagNames`，无来源/有效期/历史 | **新建** AEC 专属表；不污染 ProductRecord |
| **需求预测** | 30/60/90 天、12 月权重、置信度、SKU 粒度 | `src/lib/forecast/` 有确定性算法（Holt/robust、P50/P90）和 `ForecastConfidence`；`seasonality.ts` 有 `monthlyIndex`，但**全店日粒度**、`horizonDays` 由调用方传 | **改造复用**：下沉到 SKU/ASIN 粒度，接入 12 月权重 |
| **库存健康** | 2.5/3.5 月分档、风险优先、在途 ETA、预计断货日 | `replenishment.ts` 已有 `daysOfCover / estimatedStockoutDate / suggestedQuantity / suggestedOrderDate`；`inventory-health.ts` 有 `OUT_OF_STOCK_RISK` 信号；**但无 2.5/3.5 月分档、无风险优先级排序**；`AmazonInventorySnapshot` 在途**无 ETA** | **改造复用**：加月数分档 + 风险优先；ETA 取货件层 |
| **广告×库存联动** | 库存约束广告、扩量/控量、清库存 | `src/lib/ads-inventory/constraint.ts` **已是确定性约束引擎**：`BLOCK_BOOST`、盈亏平衡 ACOS、ETA、demand P50/P90、lead time、清仓窗口；`from-replenishment.ts` 桥接补货计划 | **直接复用**为计算内核，AEC 决策层调用，不重写 |
| **Agent 决策** | 每日识别异常、决策优先级 P0–P4、决策记录 | `AdjustmentDraft`（types.ts:281）、`buildBidRecommendations`、`AgentActionAudit/AgentExecution` 已有；**真实写入被闸门拦截**（`executionEnabled:false`，仅 preview）；无定时 loop、无 P0–P4 | **复用草稿机制**，新增规则优先级 + 决策记录；影子运行不下单 |
| **前端/导航** | 驾驶舱、商品策略中心、季节预测、补货中心 | 已有 `/product`、`/amazon/inventory-health`、`/amazon/replenishment-signals`、`/sellfox/restock`、`/tasks`；预测嵌在 `sales-traffic-workbench`，**无独立页**；导航源 `src/components/app-shell/business-navigation.ts`（一级组唯一来源） | **新建 3~4 个落地页 + 一级导航组** |

**审计铁证**：`constraint.ts` 文件头明确写着"Deterministic only…LLM may rank but MUST NOT create numbers"——这与用户"禁止 Mock/猜测数据"铁律完全同向，是 P0 最该复用的一块。

---

## 2. P0 范围界定

**做（P0）**
1. 商品经营标签（生命周期 / 经营策略 / 季节属性 / 经营目标，含来源、有效期、人工锁定、变更历史）
2. 12 月季节权重配置（每 ASIN 独立 10–100，父级继承 + 子级覆盖）
3. SKU/子 ASIN 粒度需求预测（30/60/90 天 + 置信度 + 三场景）
4. 库存健康度引擎（FBA 可售/在途 ETA/覆盖月数/2.5-3.5 分档/风险优先/预计断货日）
5. 统一决策编排（P0–P4 优先级 + 决策记录 + 数据质量门禁）
6. 前端落地页 + 导航（驾驶舱 / 商品策略中心 / 季节预测中心 / 补货中心）
7. 影子运行验收（只算不改广告、不下采购单）

**不做（P1–P3，文档分期）**：广告自动执行、每日定时 Agent loop、调价效果学习/权重校准。
**边界**：P0 全程影子模式——产出建议与草稿供人看，不写回 Ads、不生成采购。

---

## 3. 需要拍板的技术决策（我给出建议 + 优劣）

| 决策点 | 建议 | 理由 / 反面 |
|---|---|---|
| **数据落位** | 新建 AEC 专属表，不塞进 `ProductRecord.payload` | 标签要历史/锁定/版本/来源，payload 无事务与索引；反面=多一组表要维护 |
| **粒度** | 预测与库存到 SKU/子 ASIN；父 ASIN 仅总览 | 文档 10.2 明确"中号断货不能被父体库存掩盖"；反面=数据量与聚合成本上升 |
| **关联键** | `sellerAccountId + marketplace + ASIN(+SKU)` | 同 ASIN 跨站点策略/库存/利润不同；反面=关联条件更复杂 |
| **成本来源** | 仅取 `ProductRecord.purchasePrice`，缺失留空标 `NEEDS_DATA` | 沿用亚马逊利润页已确认口径；反面=成本覆盖率低时利润列大面积空 |
| **约束内核** | 直接调用 `evaluateAdsInventoryConstraint`，AEC 只做标签/编排/展示 | 已有确定性实现且带 fail-closed；反面=AEC 决策需适配其输入契约 |
| **季节权重变更** | 只重算预测与风险 → 进审批，不自动放大预算/采购 | 文档红线"权重 10→100 不得十倍加预算"；反面=运营要多点一次确认 |

---

## 4. P0 实施批次（每批均可独立走"开发→部署→真实验收"闭环）

### 批次 A — 数据模型 + 标签服务
- 新增 Prisma 表（对齐文档第十一章 13 实体，P0 先建核心 5 张）：
  `aec_product_profile`（主档，关联键 account+marketplace+asin+sku）、`aec_product_tag`（标签+来源 MANUAL/SYSTEM/AGENT_PROPOSAL+有效期+锁定）、`aec_tag_history`（变更历史）、`aec_seasonality_weight`（12 月 + 版本）、`aec_decision_record`（规则版本+结果+触发原因+证据指针）。
- 标签服务：候选模式 + **表格批量上传匹配**（文档明确要求，见批次 E 落地页）。
- 复用：`ProductRecord` 关联、`product-record-repository.ts`。
- 门禁：新表单测 + CRUD 单测；无迁移风险（新增表，不改动旧表）。

### 批次 B — 季节权重 + SKU 级预测
- 改造 `forecast.ts`：输入增 SKU/ASIN 维度；`seasonality.ts` 的 `monthlyIndex` 升级为读取 `aec_seasonality_weight`（继承/覆盖）；支持文档两种模式（基准月对比 / 全年标准化）。
- 三场景（保守/基准/增长）+ 低基数保护（断货/广告关闭期不作为基准，标 `LOW_CONFIDENCE`）。
- 复用：`forecastDemand`、`resolveConfidence`、`replenishment-forecast.ts` 桥接。
- 门禁：异常场景单测（权重 10→100、零销量不除零、断货 15 天不照搬销量）。

### 批次 C — 库存健康度引擎
- 基于 `replenishment.ts` 增加：2.5/3.5/5 月分档、`coverageMonths`、**风险优先排序**（马上断货 > 不足 > 冗余 > 合适，严重积压独立标记）。
- 在途 ETA：从 `FbaLocalForwarderOrder.arrivalEta` / `WmsOverseasTransport.expectedArrivalAt` 取；无 ETA 的在途**不计入确定性供给**。
- 90 天逐日库存模拟（文档 3.5），输出预计断货日 + 最晚发货日。
- 门禁：ff^3 真数据回测——在途晚于断货日不得提前抵扣。

### 批次 D — 统一决策编排
- 新增 AEC 编排层：读标签 → 取预测 → 核库存 → 判风险 → 检查 P0–P4 → 调 `constraint.ts` → 产出 `EXECUTABLE_DRAFT / NEEDS_REVIEW / BLOCKED`。
- 复用 `AdjustmentDraft` + `buildAdjustmentDrafts` + `AgentActionAudit`（影子：只 preview 不写库）。
- 数据质量门禁：过期快照/缺失成本/广告报表未更新 → 阻断相关自动动作。
- 决策记录写 `aec_decision_record`（规则版本+证据+触发原因）。

### 批次 E — 前端落地页 + 导航
- 新增一级导航组「AEC 策略中枢」到 `business-navigation.ts`（参照 WIMOOR 10 组模式）。
- 页面（均可复用 `ReplicaWorkbench` / 现有表格组件，不重造 UI 框架）：
  - `/aec/overview` 驾驶舱：AI 今日经营提醒 + 三张概览卡（断货风险/扩量机会/旺季备货）
  - `/aec/products` 商品策略中心：列表（生命周期/库存状态/预测月销/覆盖月数/经营策略/Agent建议）+ 多维筛选 + **批量打标签**
  - `/aec/products/[id]` 经营详情四区（属性 / 预测库存 / 广告分析 / AI 决策）
  - `/aec/seasonality` 季节预测中心：12 月权重配置 + 历史/预测/置信区间图
  - `/aec/inventory` 库存补货中心：在途 ETA/30-60-90 预测/断货日/补货量/最晚发货日
- 落地页必须显示真实数据；无数据字段标 `NEEDS_DATA`，**不造数**。

### 批次 F — 验收（影子运行）
- 挑 30–50 个真实 ASIN 回测，只算不执行。
- 用文档第十四章 12 个异常场景做测试用例（权重突变、零销量、断货期、在途晚到、人工锁定、跨站点…）。
- Playwright 前台验收：每个落地页真实数据可见、筛选/批量操作/页面跳转正常、pageerror=0。
- 服务端：内存稳定 NRestarts=0、health 200、三端 SHA 对齐（走 PCPD）。

---

## 5. 落地页与文档章节映射

| 文档入口 | P0 页面 | 数据来源 |
|---|---|---|
| 8.1 首页经营概览 | `/aec/overview` | `aec_decision_record` 统计 |
| 9.1 商品策略中心 | `/aec/products` + 详情 | `aec_product_profile/tag` + 预测 + 库存 |
| 9.2 季节性预测中心 | `/aec/seasonality` | `aec_seasonality_weight` + `forecast` |
| 9.3 库存补货中心 | `/aec/inventory` | `replenishment.ts` + 在途 ETA |
| 9.5 AI 决策任务中心 | 复用/扩展 `/tasks` | `aec_decision_record` + `AgentTask` |

---

## 6. 验收标准（对齐用户铁律）

- **真实数据**：所有页面字段来自真实库/API，禁止 Mock；缺数据标 `NEEDS_DATA`。
- **闭环**：每批次走"开发→部署→真实业务执行→等待→服务端验收"，未闭环不宣布完成。
- **异常场景**：文档 14 章 12 个场景全部落成自动化用例，作为上线阻断项。
- **可追溯**：每次库存健康/决策计算保存规则版本、数据范围、权重版本、快照、在途批次、公式版本。
- **零回归**：复用赛狐/亚马逊利润页路径不动；AEC 独立命名空间，不影响现有页面。
- **性能**：避免赛狐页曾出现的 OOM——列表页用 groupBy 数据库侧聚合、预取关闭、逐日数据弹窗按需加载。

---

## 7. 主要风险

1. **成本覆盖率低**：商品管理成本仅 2 条、与 ASIN 匹配 0 → 利润/盈亏平衡 ACOS 大面积空，盈亏平衡决策会频繁 `BLOCKED`。这是数据现实，不是 bug；P0 应把"成本录入引导"做进落地页。
2. **在途 ETA 分散**：ETA 在货件/货运层，未直接挂在 `AmazonInventorySnapshot`，需要做按 SKU 的 ETA 归集，可能是 P0 最脏的一段。
3. **粒度成本**：下沉到 SKU 后数据量与聚合压力上升，需沿用 groupBy + 按需加载，防止重演 OOM。
4. **范围蔓延**：文档信息量极大，P0 必须锁死在"底座 + 展示"，广告自动执行与学习严格后推，否则又做出"功能多但不准"的系统。

---

## 8. 建议的下一步

确认本报告第 3 节的 6 个决策点后，即可从**批次 A** 开工。每个批次独立 PCPD，逐批验收，不做大爆炸式一次性上线。
若你同意，我将按批次 A 先落地数据模型与标签服务。
