import test from "node:test";
import assert from "node:assert/strict";
import { isRetryableNetworkError, isRetryableGatewayStatus, withFetchRetry } from "@/lib/server/ai-fetch-retry";

const noSleep = () => Promise.resolve();

test("fetch failed 属于可重试网络错误，HTTP 业务错误不可重试", () => {
  assert.equal(isRetryableNetworkError(new Error("fetch failed")), true);
  assert.equal(isRetryableNetworkError(new Error("connect ETIMEDOUT")), true);
  assert.equal(isRetryableNetworkError(new Error("undici UND_ERR_SOCKET")), true);
  assert.equal(isRetryableNetworkError(new Error("AI_HTTP_429")), false);
  assert.equal(isRetryableNetworkError(new Error("UNSAFE_OR_EMPTY_AI_RESPONSE")), false);
  assert.equal(isRetryableNetworkError("plain string"), false);
});

test("首次成功则不重试，只调用一次", async () => {
  let calls = 0;
  const result = await withFetchRetry(async () => { calls++; return "ok"; }, { sleep: noSleep });
  assert.equal(result, "ok");
  assert.equal(calls, 1);
});

test("网络错误重试后成功，返回成功结果", async () => {
  let calls = 0;
  const result = await withFetchRetry(async () => {
    calls++;
    if (calls < 3) throw new Error("fetch failed");
    return "recovered";
  }, { sleep: noSleep, attempts: 3 });
  assert.equal(result, "recovered");
  assert.equal(calls, 3);
});

test("连续网络错误达到上限后抛出最后一次错误", async () => {
  let calls = 0;
  await assert.rejects(
    withFetchRetry(async () => { calls++; throw new Error(`fetch failed #${calls}`); }, { sleep: noSleep, attempts: 3 }),
    /fetch failed #3/,
  );
  assert.equal(calls, 3);
});

test("不可重试错误立即抛出，不浪费重试次数", async () => {
  let calls = 0;
  await assert.rejects(
    withFetchRetry(async () => { calls++; throw new Error("AI_HTTP_400"); }, { sleep: noSleep, attempts: 3 }),
    /AI_HTTP_400/,
  );
  assert.equal(calls, 1);
});

test("已取消的信号不再重试", async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(
    withFetchRetry(async () => {
      calls++;
      controller.abort();
      throw new Error("fetch failed");
    }, { sleep: noSleep, attempts: 3, signal: controller.signal }),
    /fetch failed/,
  );
  assert.equal(calls, 1);
});

test("退避按 attempt 递增", async () => {
  const waits: number[] = [];
  let calls = 0;
  await withFetchRetry(async () => {
    calls++;
    if (calls < 4) throw new Error("fetch failed");
    return 1;
  }, { attempts: 4, delayMs: 100, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [100, 200, 300]);
});

test("网关级瞬时状态码可重试，业务4xx/500不可重试", () => {
  for (const s of [502, 503, 504, 524]) assert.equal(isRetryableGatewayStatus(s), true);
  for (const s of [200, 400, 401, 403, 404, 408, 409, 429, 500, 501]) assert.equal(isRetryableGatewayStatus(s), false);
});

test("融合网关524瞬时错误重试后成功，业务4xx立即失败", async () => {
  const gatewayRetry = (e: unknown) => e instanceof Error && e.message.startsWith("AI_GATEWAY_TRANSIENT_");
  let calls = 0;
  const recovered = await withFetchRetry(async () => {
    calls++;
    if (calls === 1) throw new Error("AI_GATEWAY_TRANSIENT_524");
    return { ok: true, status: 200 };
  }, { attempts: 3, sleep: noSleep, shouldRetry: gatewayRetry });
  assert.deepEqual(recovered, { ok: true, status: 200 });
  assert.equal(calls, 2);

  // 429 限流不是网关级错误：真实分支不会为它抛 AI_GATEWAY_TRANSIENT_，
  // 这里验证网关判定函数确实不认 429（不会把确定性限流误当瞬时故障重试）。
  assert.equal(isRetryableGatewayStatus(429), false);
});
