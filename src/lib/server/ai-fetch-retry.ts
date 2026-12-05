/**
 * AI API 网络请求的重试策略（纯逻辑，无 undici / 网络依赖）。
 * 单独成文件便于隔离单测，避免 import undici 触发测试环境的 File polyfill 问题。
 *
 * 背景：生产服务器到 togoapi 的跨境链路间歇性抖动，undici 偶发 "fetch failed"；
 * 旧实现一次失败即放弃整个取数/报告生成。这里对网络层瞬时错误做有限重试，
 * 成功路径行为完全不变；非网络错误（如 HTTP 4xx/5xx、业务异常）不重试。
 */

/** 是否属于可安全重试的网络层瞬时错误。HTTP 状态错误不属于此类（响应已到达）。 */
export function isRetryableNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message;
  if (/^fetch failed\b/i.test(message)) return true;
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|UND_ERR|network|connect timeout/i.test(message);
}

/**
 * 网关级瞬时 HTTP 状态码是否可安全重试。
 * 502/503/504/524 是上游/网关瞬时故障（524=Cloudflare 源站超时），重试有机会成功；
 * 4xx（参数/鉴权/限流）与 500（源站业务异常）不重试，避免放大确定性错误。
 */
export function isRetryableGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504 || status === 524;
}

export type FetchRetryOptions = {
  /** 含首次在内的最大尝试次数，默认 3。 */
  attempts?: number;
  /** 退避基数毫秒，第 n 次重试等待 delayMs * n，默认 250。 */
  delayMs?: number;
  /** 外部取消信号，已取消时不再重试。 */
  signal?: AbortSignal;
  /** 自定义是否重试判定，默认 isRetryableNetworkError。 */
  shouldRetry?: (error: unknown) => boolean;
  /** 每次重试前的钩子（用于可观测日志）。 */
  onRetry?: (attempt: number, error: unknown) => void;
  /** 注入定时器便于测试，默认 globalThis.setTimeout。 */
  sleep?: (ms: number) => Promise<void>;
};

/**
 * 执行 doFetch，遇到可重试的网络错误时最多尝试 attempts 次。
 * 成功立即返回；不可重试错误或取消信号触发时立即抛出；全部失败抛出最后一次错误。
 */
export async function withFetchRetry<T>(doFetch: () => Promise<T>, options: FetchRetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const delayMs = options.delayMs ?? 250;
  const shouldRetry = options.shouldRetry ?? isRetryableNetworkError;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await doFetch();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || options.signal?.aborted || !shouldRetry(error)) throw error;
      options.onRetry?.(attempt, error);
      await sleep(delayMs * attempt);
    }
  }
  throw lastError;
}
