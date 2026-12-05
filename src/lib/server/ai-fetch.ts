import { execFileSync } from "node:child_process";
import { fetch as undiciFetch, ProxyAgent, type BodyInit, type HeadersInit } from "undici";
import { withFetchRetry } from "./ai-fetch-retry";

let cachedProxyUrl: string | null | undefined;
let cachedDispatcher: ProxyAgent | undefined;

export interface AiFetchResponse {
  ok: boolean;
  status: number;
  headers: {
    get(name: string): string | null;
  };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface AiFetchInit {
  method: string;
  signal?: AbortSignal;
  headers?: HeadersInit;
  body?: BodyInit;
}

function getSystemProxyUrl() {
  if (cachedProxyUrl !== undefined) return cachedProxyUrl;

  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (envProxy) {
    cachedProxyUrl = envProxy;
    return cachedProxyUrl;
  }

  try {
    const output = execFileSync("scutil", ["--proxy"], { encoding: "utf8", timeout: 1000 });
    const httpsEnabled = /HTTPSEnable\s*:\s*1/.test(output);
    const host = output.match(/HTTPSProxy\s*:\s*([^\n]+)/)?.[1]?.trim();
    const port = output.match(/HTTPSPort\s*:\s*(\d+)/)?.[1]?.trim();

    cachedProxyUrl = httpsEnabled && host && port ? `http://${host}:${port}` : null;
  } catch {
    cachedProxyUrl = null;
  }

  return cachedProxyUrl;
}

function getDispatcher() {
  const proxyUrl = getSystemProxyUrl();
  if (!proxyUrl) return undefined;

  cachedDispatcher ??= new ProxyAgent(proxyUrl);
  return cachedDispatcher;
}

/**
 * togoapi 的 Responses API 校验怪癖：当 text.format=json_object 时，要求 input messages
 * 中出现 "json" 字样，否则返回 400
 * "Response input messages must contain the word 'json' ... to use 'text.format' of type 'json_object'"。
 * 短的 instructions 会被上游当作豁免，但真实对话/技能的长 instructions（数十 KB）会触发该校验。
 * 这里只在该 provider 的 /responses 且确实使用 json_object、input 缺 "json" 时，追加一句中性的格式提示，
 * 不改变任何业务语义，也不影响其他 provider。
 */
function normalizeJsonFormatBody(url: string, body: BodyInit | undefined): BodyInit | undefined {
  if (typeof body !== "string" || !url.includes("api.togoapi.com") || !url.includes("/responses")) return body;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const textFormat = (parsed.text as Record<string, unknown> | undefined)?.format as Record<string, unknown> | undefined;
    if (textFormat?.type !== "json_object" || typeof parsed.input !== "string") return body;
    if (/\bjson\b/i.test(parsed.input)) return body;
    parsed.input = `${parsed.input}\n\n请严格用 JSON 格式输出结果。`;
    return JSON.stringify(parsed);
  } catch {
    return body;
  }
}

export async function fetchAiApi(url: string, init: AiFetchInit): Promise<AiFetchResponse> {
  try {
    // 跨境链路到 AI 供应商偶发瞬时网络抖动（undici "fetch failed"），一次失败即放弃
    // 会让取数/报告生成凭空失败。这里对网络层错误做有限重试，成功路径行为不变。
    return await withFetchRetry(
      () => undiciFetch(url, {
        ...init,
        body: normalizeJsonFormatBody(url, init.body),
        dispatcher: getDispatcher(),
      }),
      {
        attempts: 3,
        delayMs: 300,
        signal: init.signal,
        onRetry: (attempt, error) => {
          console.warn(`[ai-fetch] 网络错误，第 ${attempt} 次重试: ${error instanceof Error ? error.message.slice(0, 80) : "unknown"}`);
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "fetch failed") {
      const proxyUrl = getSystemProxyUrl();
      const proxyHint = proxyUrl ? `当前检测到系统代理 ${proxyUrl}，但仍无法连接。` : "当前服务端未检测到可用代理。";
      throw new Error(`无法连接 AI API。${proxyHint}请检查代理是否允许 Node/本地服务访问外网，或更换可访问的 Base URL。`);
    }
    throw error;
  }
}
