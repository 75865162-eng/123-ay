# Lili MCP 写回工具接入说明（2026-12-04）

> 面向 Codex / Claude / ChatGPT / WorkBuddy 等 MCP 客户端。
> 目标：对齐多宝鱼"读开放、写需确认"的安全模型；**写工具默认关闭，且诚实 fail-closed**。

## 1. 连接（与既有 Lili MCP 相同）

- 端点：`/api/lili/mcp`（在 ERP 设置 → AI 与 MCP → Lili MCP 生成连接地址与配对码）。
- 支持匿名 Skill 发现 + Bearer/OAuth S256 PKCE 认证的数据访问。
- 完整步骤见设置页 `lili-devices-panel.tsx` 的"Codex 配置与连接步骤"。

## 2. 能力发现（无需写授权）

调用 `write_capabilities` 列出本连接的真实写能力及状态：

| 域 | 工具 | 状态 | 真实执行器 |
|---|---|---|---|
| 广告竞价方案 | `ads_proposal_generate` / `ads_proposal_review` / `ads_proposal_execute` | `protocol_ready_transport_not_implemented` | 否 |
| 数据中心同步 | `workflow_sync_review` / `workflow_sync_confirm` | `ready` | 是 |
| Listing 修改 | — | `not_implemented` | 否（不提供工具） |
| FBA 货件创建 | — | `not_implemented` | 否（不提供工具） |
| 促销/优惠券 | — | `not_implemented` | 否（不提供工具） |

`initialize` 的 `_meta.writeEnabled` 表示本连接是否授予了写工具；`_meta.writeTransport: "not_implemented"` 明示底层写通道状态。

## 3. 开启写工具（默认关闭）

在 ERP 同步中心 → Amazon MCP 凭证 → 创建/轮换凭证时，在"允许工具"中显式勾选需要的 `ads_proposal_*` 工具。未勾选的凭证调用写工具返回 403，绝不触达执行闸门。写工具**不会**随只读工具或匿名连接继承。

## 4. 广告写回两段式（多宝鱼式预览→确认）

1. `ads_proposal_generate`（需 sellfox edit 权限）生成可审计 PENDING 方案。
2. 业务审批后方案状态为 APPROVED（现有 ERP 流程）。
3. `ads_proposal_review` 预览执行计划：返回 `digest`、`revision`、逐条 READY/SKIPPED，以及**诚实的写能力**（当前 `NOT_IMPLEMENTED`）。此步无副作用。
4. 在对话中向用户展示计划与能力，取得**明确回复**后，调用 `ads_proposal_execute` 并原样引用该回复到 `userConfirmation`，同时带上 `expectedDigest` / `expectedRevision`。

校验规则（任一不满足即拒绝，绝不执行）：
- 人类确认为空 → `HUMAN_CONFIRMATION_REQUIRED`
- digest / revision 漂移 → `STALE_ADS_PLAN`
- 方案不在本凭证 scope 或状态非 APPROVED → `ADS_PROPOSAL_NOT_FOUND_OR_NOT_APPROVED`
- 凭证未显式授予写工具 → 403
- sellfox approve 权限不足 → 拒绝

## 5. 诚实边界（必须如实转述给用户）

当前版本**没有 Amazon Ads 真实写回 transport**（`ads-client.ts` 明确 `NOT_IMPLEMENTED`）。因此 `ads_proposal_execute` 会调用与 ERP 完全相同的 fail-closed 闸门，逐条返回 `NOT_ENABLED` / `NOT_IMPLEMENTED`，`applied: 0`，**不会修改任何 Amazon 店铺数据，也不会调用外部接口**。

这与多宝鱼的差别仅在底层写通道：多宝鱼接入了 Amazon SP-API/Ads API 官方写授权；本系统尚未接入。要真实写回需后续实现 transport + 官方授权 + 小额契约验证。在此之前，任何"已改竞价/已加否定词"的说法都是不真实的——工具本身返回的就是未执行。

## 6.安全模型对照

| 原则 | 多宝鱼 | 本系统 |
|---|---|---|
| 读开放 | ✓ | ✓（认证范围内） |
| 写默认关闭 | ✓ | ✓（凭证显式授权 + writeEnabled 声明） |
| 写前预览 | ✓ | ✓（review 返回精确计划 + digest/revision） |
| 人类确认 | ✓ | ✓（userConfirmation 原样引用，拒绝模型自造同意） |
| 多店铺隔离 | ✓ | ✓（凭证 scopes 交集，不扩权） |
| 审计 | ✓ | ✓（复用 MCP audit + 现有变更审计） |
| 未实现能力 | — | 诚实标注 NOT_IMPLEMENTED，不伪造 |
