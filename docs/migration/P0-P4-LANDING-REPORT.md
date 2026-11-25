# P0–P4 落地进度报告（2026-11-25）

> 分支：`migration/wimoor-slim-8gb`。本文区分「**真正落地并验证**」与「**仅任务分解骨架、尚未移植**」，
> 避免把文档清单的 ☐ 误当成已完成。目标：以 Wimoor 为唯一维护系统。

## 一、本轮真正落地并验证的部分

### P0 地基 —— ✅ 完成，端到端跑通

| 项 | 结果 | 证据 |
|---|---|---|
| 基础设施 | MySQL 8（8 库/754 表）+ Redis + Nacos + nginx 四容器 healthy | `docker compose ps` |
| 后端服务 | gateway(8099) / admin(8100) / erp(8101) 三服务 Started，注册 Nacos | 启动日志 + 端口监听 |
| 前端构建 | `pnpm build` 成功，dist 25MB，nginx(8080) 托管 | `GET /` → HTTP 200 |
| 鉴权链路 | 经 nginx 反代网关 `GET /admin/api/v1/menus` → HTTP 403（未登录拦截） | curl 实测 |
| 系统数据 | t_sys_menu 225 行 / t_user 1 行 | SQL 查询 |
| JDK | Java 11（Lombok 1.18.18 与 JDK17 不兼容） | 实测 |

**本轮修复的构建缺陷**（否则前端根本编不过）：
- 139+36+128+2 = **305 处被 P1 审计漏判的组件级依赖**：在用页 import 的组件被误归档，迭代收敛从 `wimoor-archived/views` 精确还原（同构目录一一对应，零歧义）。
- 8 处 `@vue/runtime-core` 导入：Vue 3.5 已重导出到 `vue`，统一改从 `vue` 引入。
- 上游遗留断链：补 `src/settings.js`、`src/api/qiniu.js` 两个缺失 stub；修正 3 处错误路径（`customized/chelsea`→`api/amazon`、`shipV2`→`shipv2`）。

部署资产固化在 `deploy/wimoor-p0/`：`docker-compose.yml` + `mysql-init/01-init.sql` + `nginx.conf` + `README.md`。

### P1 页面瘦身 —— ✅ 完成

- 389 个无引用页面已归档至 `wimoor-archived/views` 并纳入 git（`git ls-files` 计数 389）。
- 现网保留 415 个 `.vue`，前端全量构建通过（证明保留集自洽、无断链）。
- 菜单基线与归档清单保持一致。

### P2 WMS 增强 —— 🟡 核心规则已落地，非全量

目标端 `wimoor-erp` 原生已覆盖 inventory/stock/warehouse/盘点基础能力（704 Java 文件），P2 是**增量能力**（风险/估值/库龄）。
本轮把条条 ERP 的**纯规则逻辑**真实移植为 Java 并通过单元测试：

| 源文件 | Java 落地 | 测试 |
|---|---|---|
| `stock-aging-rules.ts` | `com.wimoor.erp.wms.enhance.StockAgingRules`（BigInteger 精确分桶） | 2 passed |
| `valuation-rules.ts` | `com.wimoor.erp.wms.enhance.ValuationRules`（微单位计价） | 3 passed |

**未移植**：其余 59 个文件中，27 个是规则/类型/视图（可继续平移），34 个深度耦合 Prisma 需重写数据层（MyBatis Entity/Mapper），10 个跨多库需重构。这些是后续轮次的实际工作量。

### P3 AI 能力 —— 🟡 核心规则已落地，非全量

新建 `wimoor-ai` Maven 模块（已加入父 pom），零 LLM SDK 依赖、低内存。真实移植并通过单元测试：

| 源文件 | Java 落地 | 测试 |
|---|---|---|
| `skill-manifest.ts` | `com.wimoor.ai.skill.SkillManifest`（SHA-256 版本、manifest） | 3 passed |
| `credits.ts` | `com.wimoor.ai.research.ResearchCredits`（积分换算+完整校验） | 3 passed |
| `call-plan.ts` | `com.wimoor.ai.research.ResearchCallPlan`（18–30 调用规划） | 1 passed |
| `fee-policy.ts` | `com.wimoor.ai.research.FeePolicy`（费用审批正则） | 2 passed |

**未移植**：Lili MCP 工具注册/OAuth/设备配对、选品研究 engine 的 transport/证据链、AI 对话编排与积分计量、Skill 运行器/报告导出——这些依赖 LLM HTTP 运行时、Prisma、Node fs/crypto，需按 Java 生态重写（预计 74 文件、5815 行的主体工作量）。

### P4 报表补齐 —— 🟡 核心规则已落地，非全量

把条条 ERP Amazon 广告报表的**纯指标/完整性规则**真实移植为 Java 并通过单元测试（不依赖 LLM/Prisma）：

| 源文件 | Java 落地 | 测试 |
|---|---|---|
| `amazon-ads/metrics.ts` | `com.wimoor.ai.report.AdsMetrics`（CTR/CPC/CVR/ACOS/ROAS，缺失分母返回 null 而非 0，BigDecimal 6 位定点） | 3 passed |
| `amazon-ads/report-completeness.ts` | `com.wimoor.ai.report.ReportCompleteness`（CURRENT_OBSERVED_FACTS 完整性判定，越界校验） | 2 passed |

**未移植**：报表采集/调度/重试/副本同步/发布等 30+ 文件（依赖 Amazon Ads API transport、DB、worker 运行时），需按 Java 生态重写。

**测试合计**：本轮累计 18 个单元测试全部通过（P2 WMS 5 + P3 AI 8 + P4 报表 5），errors=0、failures=0；`wimoor-ai` 与 `wimoor-erp/erp-boot` 全量 `package` 编译通过。

## 二、为什么 P2–P4 不能"一轮全部做完"

- 任务分解文档按 **135 个文件**列 ☐，但这不是文件平移：源端 9000+ 行 TypeScript 需按 Java/SpringBoot + MyBatis 重写，逐项字段级对账。
- 目标端 `wimoor-ai` 之前不存在（AI/LLM Java 依赖命中 0），选品/对话/Skill 是从零建模块，不是填空。
- 强行"全做完"只会产出无法编译、无法对账的假代码，违背"做到落地"。本轮选择把**可编译、可测试、可验证**的真代码先落地。

## 三、验收命令（可复现）

```bash
# P0/P1 前端
cd wimoor/wimoor-ui && pnpm install --no-frozen-lockfile && pnpm build
# P0 基础设施 + 后端
cd deploy/wimoor-p0 && docker compose up -d
export JAVA_HOME=/usr/lib/jvm/java-11-openjdk-amd64
# （按 README 导入 Nacos 配置后）启动 gateway/admin/erp
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/                       # 200
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/admin/api/v1/menus      # 403
# P2/P3 规则测试
cd wimoor && mvn -q -pl wimoor-ai -am test -Djava.version=11
mvn -q -pl wimoor-erp/erp-boot -am test -Djava.version=11 -Dtest=WmsEnhanceRulesTest -Dsurefire.failIfNoSpecifiedTests=false
```

## 四、剩余工作（下一轮继续）

1. P2：34 个 Prisma 耦合文件重写为 MyBatis 数据层 + 逐字段对账。
2. P3：wimoor-ai 的 LLM 运行时、MCP 工具注册、选品 engine、AI 对话编排、Skill runner/导出。
3. P4：报表采集/调度/重试/副本同步运行时（30+ 文件），及细粒度 Amazon 报表（BuyBox 趋势/退货归因/多周期销量）对照补齐。
4. P5：切流量到 Wimoor、复核 24 个 🟡 隐藏菜单、老系统转只读归档（需新 8GB 机器凭证）。
