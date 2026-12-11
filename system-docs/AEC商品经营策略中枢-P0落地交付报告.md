# AEC 商品经营策略中枢 — P0 落地交付报告

> 依据：《AEC 商品经营策略中枢规划》+《AEC商品经营策略中枢-P0落地计划.md》
> 用户指令：**"全量落地，我只验收"**（2026-12-11）
> 基线：`48a1fd9c`

---

## 一、本轮交付了什么

按 P0 底座六个批次全部落地（代码层面），新增 5 张表 + 4 个纯计算内核 + 6 组 API + 6 个前端页面入口。

| 批次 | 内容 | 关键文件 |
|---|---|---|
| A 数据模型+标签 | 5 张 additive 表 + 标签服务（来源/锁定/有效期/历史/批量打标签） | `prisma/schema.prisma`、migration `20270103000000_aec_product_strategy_p0`、`src/lib/aec/{contracts,tag-service}.ts` |
| B 季节权重+预测 | 12 月权重（10–100）+ 两模式（基准月/全年标准化）+ 三场景 + 低基数保护 | `src/lib/aec/{forecast,seasonality-service}.ts` |
| C 库存健康 | 2.5/3.5/5 月分档 + 风险优先 + 在途ETA归集 + 90天逐日模拟 | `src/lib/aec/{inventory-health,inventory-service}.ts` |
| D 决策编排 | P0–P4 优先级 + 冲突检测 + 三态（草稿/待审/阻断）+ 影子记录 | `src/lib/aec/{decision,decision-service}.ts` |
| E 前端 | 一级导航「AEC 策略中枢」+ 驾驶舱/商品策略/季节预测/库存补货/决策任务/经营详情 | `src/components/aec/*`、`src/app/(erp)/aec/*`、`src/app/api/aec/*` |
| F 闭环 | 全量门禁 + 部署 + 真实验收（进行中） | 本报告 |

## 二、严格沿用的口径（不造数铁律）

1. **成本**：仅取商品管理 `ProductRecord.purchasePrice`，缺失留空标 NEEDS_DATA（沿用亚马逊利润页已确认口径）。
2. **低基数**：断货/广告关闭/新品期样本剔除，全被约束时标 LOW_CONFIDENCE，拒绝按权重放大（文档 2.1/2.4）。
3. **在途**：无 ETA 不计入确定供给；晚于断货日到达的不提前抵扣（文档 3.x）。
4. **风险优先**：马上断货 > 库存不足 > 冗余 > 合适，严重积压独立；父 ASIN 汇总按子体最高风险（文档 3.3/10.2）。
5. **库存约束广告**：直接复用现成确定性引擎 `ads-inventory/constraint.ts`，AEC 不自造竞价/预算数字。
6. **影子模式**：决策只写 `aec_decision_record`，不写 Ads、不下采购单、不动真实草稿执行。
7. **权重突变**：只重算预测与风险，进审批，不自动放大预算/采购（文档红线）。

## 三、现成底座复用（不重复造轮子）

- 预测置信度/工具函数：`src/lib/forecast/types.ts`（`ForecastConfidence`/`addDays`/中位数）
- 广告×库存约束：`src/lib/ads-inventory/constraint.ts` + `from-replenishment.ts`
- 补货逐日模拟思路：`src/lib/operations/replenishment.ts`
- UI：`StandardDataTable` / `ListPageTemplate` / AppShell，与现有页面同构
- 权限/租户：`requireApiPermission("products")` + `scoped()` + workspace scope

## 四、门禁证据

- typecheck：`npx tsc --noEmit` 通过
- lint：AEC 新增文件 0 error 0 warning
- 单测：AEC 新增 33 项全绿（契约10 + 预测8 + 库存7 + 决策8）
- 全量单测：3394/3395（唯一失败为既有环境题 `.github/workflows/ci-cd.yml` ENOENT，非本轮引入）
- build：通过，AEC 6 页面 + 6 API 路由均进入最新 `.next-build`（BUILD_ID `2PFraAQOVWZW5_Y8SwYal`）

## 五、部署与真实验收结果（已完成）

**PCPD 执行两轮**（第二轮修一个前台权限 bug）：

| 轮次 | commit | release | 迁移 | 结果 |
|---|---|---|---|---|
| 1 | `5fc23a24` | `20261211-053554-main-5fc23a24` | `20270103000000_aec_product_strategy_p0` 已应用 | 5张表建成、6服务active、health通过 |
| 2 | `f508ecee` | `20261211-055452-main-f508ecee` | skipped（无schema变更） | 修复前台 Access Denied |

**第二轮 bug 修复**：首轮 Playwright 前台验收发现 `/aec/*` 页面显示"Access Denied"——页面级权限映射 `permissionModules` 未注册 `/aec` 路径（API 用 products 权限能通，但 AppShell 页面门禁不认识）。修复：products 模块 paths 增加 `/aec`，重新走完整 PCPD 闭环，前台验收从 8/15 → **15/15**。

**真实验收证据**：
- **端到端 API 20/20**（`aec-e2e-verify.sh`，生产登录真实写入后清理）：建主档→四维打标签→综合标签组合→历史留痕6条→12月权重→影子决策（缺成本如实 BLOCKED 不造数）→幂等去重→5页面200。
- **Playwright 前台 15/15**（`scripts/acceptance/aec-p0-verify.mjs`）：导航一级组+5二级、5页面标题与HTTP200、维度/候选下拉+批量打标签按钮+计数徽标、pageerror=0。截图 `/workspace/aec-前台验收截图/`。
- **生产库**：5 张 Aec 表确认存在；E2E 临时数据已清理（决策1/历史6/权重1/标签4/主档1）。
- **三端对齐**：本地 = GitHub main = 服务器 = `f508ecee716b01293359e0cd2e146bb0a238bb99`，工作树干净。
- **服务**：health 200、6 服务全 active、DB 未回滚、NRestarts=0、web 内存 ~402MB（无 OOM）。

## 六、用户验收清单（请在前台逐项确认）

1. 左侧导航出现一级组「AEC 策略中枢」，含 5 个二级入口
2. 商品策略中心：候选批量打标签可用、人工锁定防覆盖
3. 季节预测中心：12 月权重配置、版本历史
4. 库存补货中心：真实 FBA 快照 + 带ETA在途，缺数据标 NEEDS_DATA
5. AI 决策任务：影子决策带规则版本与证据、缺成本时 BLOCKED
6. **注意数据现实**：AEC 主档当前为空（E2E 数据已清理），需运营先建 ASIN/SKU 经营档案才会出数据；这是"宁缺勿编"的正确表现，不是缺陷。

## 七、剩余边界（未做，属后续期）

- 广告自动执行 / 每日定时 Agent loop / 效果学习校准（文档 P1–P3，本轮明确后推）
- 经营详情 C/D 区目前是说明性占位（真实广告指标见 PPC 工作台、决策见任务中心），未做跨页深度嵌入
- 12 月权重前端目前通过 API 配置，页面展示的是档案列表入口，未做独立可视化图表
