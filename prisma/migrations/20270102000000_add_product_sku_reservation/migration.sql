-- Server-authoritative SKU allocation: a reserved SKU slot prevents two editors
-- opening "new product" concurrently from receiving the same number.
CREATE TABLE "ProductSkuReservation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL DEFAULT 'default',
  "sku" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProductSkuReservation_pkey" PRIMARY KEY ("id")
);

-- One active slot per SKU per scope. Unsubmitted reservations are deleted on
-- expiry so their SKU becomes allocatable again.
CREATE UNIQUE INDEX "ProductSkuReservation_scope_sku_key"
  ON "ProductSkuReservation"("organizationId", "workspaceId", "sku");

CREATE INDEX "ProductSkuReservation_scope_expiry_idx"
  ON "ProductSkuReservation"("organizationId", "workspaceId", "expiresAt");
