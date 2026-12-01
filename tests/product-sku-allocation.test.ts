import assert from "node:assert/strict";
import test from "node:test";
import {
  pickNextReservedSku,
  allocateSkuForNewProduct,
  DEFAULT_SKU_RESERVATION_TTL_MS,
} from "../src/lib/products/sku-allocation-service";

// ---- Pure decision layer -------------------------------------------------

test("全量计算：从所有已存 SKU 的最大值+1，而非只看某一页", () => {
  // 分页时第二页有 0050，若只看第一页 0001~0003 会错误地返回 0004。
  const firstPage = ["0001", "0002", "0003"];
  const all = ["0001", "0002", "0003", "0048", "0049", "0050"];
  assert.equal(pickNextReservedSku(firstPage, []), "0004");
  assert.equal(pickNextReservedSku(all, []), "0051");
});

test("跳过已预留 SKU：未保存的表单占用的号不会被再次分配", () => {
  assert.equal(pickNextReservedSku(["0001", "0002"], ["0003"]), "0004");
  assert.equal(pickNextReservedSku([], ["0001", "0002", "0003"]), "0004");
});

test("并发语义：重复调用相同入参得同号，但预留集合递增后得到不同号", () => {
  const persisted = ["0001", "0002", "0003"];
  // 两名同事同时新建，各自请求先后到达服务端；第二个请求带上第一个的预留。
  const first = pickNextReservedSku(persisted, []);
  const second = pickNextReservedSku(persisted, [first]);
  assert.equal(first, "0004");
  assert.equal(second, "0005");
  assert.notEqual(first, second);
});

test("字母段 SKU 也能正确递增（A001 -> A002）", () => {
  assert.equal(pickNextReservedSku(["9998", "9999", "A001"], []), "A002");
});

// ---- Transactional service (mocked prisma) -------------------------------

function mockPrisma(opts: {
  persisted?: string[];
  reserved?: string[];
  insertFailsOnce?: boolean;
} = {}) {
  const persisted = opts.persisted ?? ["0001", "0002"];
  const reservedNow = opts.reserved ?? [];
  const inserted: Array<{ sku: string; ownerUserId: string; expiresAt: Date }> = [];
  const deletedExpired: unknown[] = [];
  const lockKeys: string[] = [];
  let insertCalls = 0;

  const tx = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      lockKeys.push(String(values[0]));
      return Promise.resolve();
    },
    productSkuReservation: {
      deleteMany: (args: unknown) => { deletedExpired.push(args); return Promise.resolve({ count: 0 }); },
      findMany: () => Promise.resolve(reservedNow.map(sku => ({ sku }))),
      create: ({ data }: { data: { sku: string; ownerUserId: string; expiresAt: Date } }) => {
        insertCalls += 1;
        if (opts.insertFailsOnce && insertCalls === 1) {
          const err = Object.assign(new Error("unique violation"), { code: "P2002" });
          return Promise.reject(err);
        }
        inserted.push(data);
        // 模拟第一次插入后，下一次 findMany 能看到该预留。
        reservedNow.push(data.sku);
        return Promise.resolve(data);
      },
    },
    productRecord: {
      findMany: () => Promise.resolve(persisted.map(sku => ({ sku }))),
    },
  };
  const prisma = {
    $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return { prisma: prisma as never, inserted, deletedExpired, lockKeys, insertCalls: () => insertCalls, reservedNow };
}

test("分配服务：取 advisory lock、清理过期预留、基于全量分配并返回", async () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const m = mockPrisma({ persisted: ["0001", "0002", "0003", "0099"] });
  const result = await allocateSkuForNewProduct({
    prisma: m.prisma, organizationId: "org", workspaceId: "ws", ownerUserId: "alice", now,
  });
  assert.equal(result.sku, "0100");
  assert.equal(result.expiresAt.getTime(), now.getTime() + DEFAULT_SKU_RESERVATION_TTL_MS);
  assert.equal(m.lockKeys.length, 1);
  assert.match(m.lockKeys[0], /org:ws/);
  assert.equal(m.deletedExpired.length, 1);
  assert.equal(m.inserted.length, 1);
  assert.equal(m.inserted[0].sku, "0100");
  assert.equal(m.inserted[0].ownerUserId, "alice");
});

test("分配服务：跳过仍有效的预留，两个不同 owner 拿到不同 SKU", async () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const alice = mockPrisma({ persisted: ["0001"], reserved: ["0002"] });
  const r1 = await allocateSkuForNewProduct({ prisma: alice.prisma, organizationId: "org", workspaceId: "ws", ownerUserId: "alice", now });
  assert.equal(r1.sku, "0003");
  // Bob 的请求此时看到 Alice 刚插入的预留（mock create 会 push 到 reservedNow）。
  const bob = mockPrisma({ persisted: ["0001"], reserved: ["0002", "0003"] });
  const r2 = await allocateSkuForNewProduct({ prisma: bob.prisma, organizationId: "org", workspaceId: "ws", ownerUserId: "bob", now });
  assert.equal(r2.sku, "0004");
  assert.notEqual(r1.sku, r2.sku);
});

test("分配服务：唯一键冲突时重算并重试，不直接失败", async () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const m = mockPrisma({ persisted: ["0001", "0002"], insertFailsOnce: true });
  const result = await allocateSkuForNewProduct({ prisma: m.prisma, organizationId: "org", workspaceId: "ws", ownerUserId: "carol", now });
  assert.equal(m.insertCalls(), 2);
  assert.equal(result.sku, "0003");
});

test("分配服务：TTL 可配置，过期时间随之变化", async () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const m = mockPrisma();
  const result = await allocateSkuForNewProduct({ prisma: m.prisma, organizationId: "org", workspaceId: "ws", ownerUserId: "dave", now, ttlMs: 60_000 });
  assert.equal(result.expiresAt.getTime(), now.getTime() + 60_000);
});
