import assert from "node:assert/strict";
import test from "node:test";
import { parseLockOwner, decideLockAction } from "../scripts/runtime/worker-lock-lib.mjs";

test("parseLockOwner：合法 lock 解析出 pid 与 canonical", () => {
  const owner = parseLockOwner('{"pid":3843067}');
  assert.deepEqual(owner, { pid: 3843067, canonical: '{"pid":3843067}' });
});

test("parseLockOwner：0 字节空文件视为损坏（生产事故同款）", () => {
  assert.equal(parseLockOwner(""), null);
  assert.equal(parseLockOwner("   \n\t"), null);
});

test("parseLockOwner：半写/损坏 JSON 视为损坏", () => {
  assert.equal(parseLockOwner('{"pid":384'), null);
  assert.equal(parseLockOwner("not-json"), null);
});

test("parseLockOwner：非法 pid（0/负数/非整数/缺字段）视为损坏", () => {
  for (const raw of ['{"pid":0}', '{"pid":-1}', '{"pid":1.5}', '{}', '[]', 'null', '{"pid":"x"}']) {
    assert.equal(parseLockOwner(raw), null, `应判定损坏: ${raw}`);
  }
});

test("decideLockAction：损坏/空 lock 一律回收重建，不再永久卡死", () => {
  const d = decideLockAction({
    raw: "", pid: null, canonical: null,
    isPidAlive: () => { throw new Error("不应探测 pid"); },
    readCurrent: () => "",
  });
  assert.equal(d.action, "reclaim");
  assert.equal(d.reason, "CORRUPT_OR_EMPTY");
});

test("decideLockAction：owner 存活视为真实占用，拒绝启动", () => {
  const d = decideLockAction({
    raw: '{"pid":123}', pid: 123, canonical: '{"pid":123}',
    isPidAlive: pid => pid === 123,
    readCurrent: () => '{"pid":123}',
  });
  assert.equal(d.action, "owned");
  assert.equal(d.reason, "LOCK_HELD");
  assert.equal(d.pid, 123);
});

test("decideLockAction：owner 已死且内容未变 -> 回收", () => {
  const d = decideLockAction({
    raw: '{"pid":999}', pid: 999, canonical: '{"pid":999}',
    isPidAlive: () => false,
    readCurrent: () => '{"pid":999}',
  });
  assert.equal(d.action, "reclaim");
  assert.equal(d.reason, "STALE_OWNER");
});

test("decideLockAction：owner 已死但锁被并发替换 -> 重试，不删他人锁", () => {
  const d = decideLockAction({
    raw: '{"pid":999}', pid: 999, canonical: '{"pid":999}',
    isPidAlive: () => false,
    readCurrent: () => '{"pid":555}',
  });
  assert.equal(d.action, "retry");
  assert.equal(d.reason, "LOCK_REPLACED_CONCURRENTLY");
});

test("回归：生产 0 字节 amazon-sync.lock 能被判定为可回收", () => {
  // 复现 2026-11-29 生产事故：/tmp/erp-worker-locks-995/*-amazon-sync.lock 为 0 字节，
  // 旧实现 JSON.parse 抛错 -> "lock requires manual inspection" -> worker 永久无心跳。
  const raw = "";
  const owner = parseLockOwner(raw);
  const decision = decideLockAction({
    raw, pid: owner?.pid ?? null, canonical: owner?.canonical ?? null,
    isPidAlive: () => false, readCurrent: () => raw,
  });
  assert.equal(owner, null);
  assert.equal(decision.action, "reclaim");
});
