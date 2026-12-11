-- AEC 商品经营策略中枢 P0 底座表（全部 additive、租户隔离、唯一键防重）
-- 生命周期/策略/季节/目标标签不写死进 ProductRecord，独立主档 + 标签 + 历史 + 权重 + 决策记录。

CREATE TABLE "AecProductProfile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT 'default',
    "accountId" TEXT NOT NULL DEFAULT '',
    "marketplace" TEXT NOT NULL DEFAULT '',
    "asin" TEXT NOT NULL DEFAULT '',
    "sku" TEXT NOT NULL DEFAULT '',
    "productRecordId" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "AecProductProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AecProductTag" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT 'default',
    "profileId" TEXT NOT NULL,
    "dimension" VARCHAR(32) NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'SYSTEM',
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" TIMESTAMP(3) WITH TIME ZONE,
    "effectiveTo" TIMESTAMP(3) WITH TIME ZONE,
    "ruleVersion" VARCHAR(64) NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "AecProductTag_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AecTagHistory" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT 'default',
    "profileId" TEXT NOT NULL,
    "dimension" VARCHAR(32) NOT NULL,
    "fromCode" VARCHAR(64),
    "toCode" VARCHAR(64) NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "source" VARCHAR(20) NOT NULL DEFAULT 'SYSTEM',
    "ruleVersion" VARCHAR(64) NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AecTagHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AecSeasonalityWeight" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT 'default',
    "profileId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "weights" JSONB NOT NULL,
    "inheritFromId" TEXT NOT NULL DEFAULT '',
    "mode" VARCHAR(32) NOT NULL DEFAULT 'STANDARDIZED',
    "note" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "AecSeasonalityWeight_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AecDecisionRecord" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT 'default',
    "profileId" TEXT NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "kind" VARCHAR(48) NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "ruleVersion" VARCHAR(64) NOT NULL DEFAULT '',
    "evidence" JSONB,
    "result" JSONB,
    "idempotencyKey" VARCHAR(128),
    "executedAt" TIMESTAMP(3) WITH TIME ZONE,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AecDecisionRecord_pkey" PRIMARY KEY ("id")
);

-- 唯一键
CREATE UNIQUE INDEX "AecProductProfile_business_key" ON "AecProductProfile"("organizationId", "workspaceId", "accountId", "marketplace", "asin", "sku");
CREATE UNIQUE INDEX "AecProductTag_profile_dimension_key" ON "AecProductTag"("organizationId", "workspaceId", "profileId", "dimension");
CREATE UNIQUE INDEX "AecSeasonalityWeight_profile_version_key" ON "AecSeasonalityWeight"("organizationId", "workspaceId", "profileId", "version");
CREATE UNIQUE INDEX "AecDecisionRecord_idem_key" ON "AecDecisionRecord"("organizationId", "workspaceId", "idempotencyKey");

-- 索引
CREATE INDEX "AecProductProfile_asin_idx" ON "AecProductProfile"("organizationId", "workspaceId", "asin");
CREATE INDEX "AecProductProfile_updated_idx" ON "AecProductProfile"("organizationId", "workspaceId", "updatedAt");
CREATE INDEX "AecProductTag_dim_code_idx" ON "AecProductTag"("organizationId", "workspaceId", "dimension", "code");
CREATE INDEX "AecProductTag_profile_idx" ON "AecProductTag"("organizationId", "workspaceId", "profileId");
CREATE INDEX "AecTagHistory_profile_time_idx" ON "AecTagHistory"("organizationId", "workspaceId", "profileId", "createdAt");
CREATE INDEX "AecSeasonalityWeight_profile_idx" ON "AecSeasonalityWeight"("organizationId", "workspaceId", "profileId");
CREATE INDEX "AecDecisionRecord_profile_time_idx" ON "AecDecisionRecord"("organizationId", "workspaceId", "profileId", "createdAt");
CREATE INDEX "AecDecisionRecord_status_idx" ON "AecDecisionRecord"("organizationId", "workspaceId", "status", "createdAt");

-- 外键：标签归属主档，主档删除时级联清理标签（租户内数据，additive）
ALTER TABLE "AecProductTag" ADD CONSTRAINT "AecProductTag_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AecProductProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
