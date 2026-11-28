import axios from 'axios'
import request from "@/utils/request.js";
import { getToken } from "@/utils/auth";

/**
 * wimoor-ai 能力模块 API（对接 /ai/api/v1/*，服务端口 8110，经 nginx 代理）。
 *
 * 只读端点：wimoor-ai 后端是独立契约，直接返回裸数据（Map/List），不带 Wimoor 统一的
 * {code, data} 包装。因此只读端点使用独立 axios 实例，只做两件事：
 *   1) 带上 jsessionid 请求头（与全局 request.js 一致）；
 *   2) 直接返回 response.data，不套用 request.js 的 code==200 校验（否则会把裸数据
 *      误判为失败，页面报「加载失败：[object Object]」）。
 */
const aiRequest = axios.create({
  baseURL: '',
  timeout: 60000,
  headers: { 'Content-Type': 'application/json;charset=utf-8' },
  transformResponse: [(data) => {
    if (typeof data !== 'string' || data.trim() === '') return {}
    try { return JSON.parse(data) } catch { return data }
  }]
})

aiRequest.interceptors.request.use((config) => {
  const jsessionid = getToken()
  if (jsessionid) config.headers['jsessionid'] = jsessionid
  return config
})

aiRequest.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const status = error?.response?.status
    const msg = error?.response?.data?.msg || error?.message || '请求失败'
    return Promise.reject(new Error(status ? `${status}: ${msg}` : msg))
  }
)

export const aiApi = {
  // 只读：健康检查 / 技能目录 / 工具 / 工作流 / 数据源 / 指标
  health: () => aiRequest.get('/ai/api/v1/health'),
  skills: (category) => aiRequest.get('/ai/api/v1/skills', { params: category ? { category } : {} }),
  tools: () => aiRequest.get('/ai/api/v1/tools'),
  workflows: () => aiRequest.get('/ai/api/v1/workflows'),
  dataSources: () => aiRequest.get('/ai/api/v1/data-sources'),
  adsMetrics: (params) => aiRequest.get('/ai/api/v1/ads/metrics', { params }),
  manifest: (slug) => aiRequest.get(`/ai/api/v1/skills/${slug}/manifest`),

  // Lili MCP 连接设置（连接地址 / Codex 配置 / 配对授权引导）
  liliConnection: () => aiRequest.get('/ai/api/v1/mcp/lili/connection'),
  // Amazon MCP 设置（只读概览：端点 / 工具目录 / 说明）
  amazonMcpOverview: () => aiRequest.get('/ai/api/v1/mcp/amazon/overview'),

  // 写端点：对话（这些走全局 request，遵循 {code,data} 契约）
  listConversations: (scope) => request.get('/ai/api/v1/conversations', { params: scope }),
  createConversation: (scope, title) => request.post('/ai/api/v1/conversations', { title }, { params: scope }),
  getConversation: (scope, id) => request.get(`/ai/api/v1/conversations/${id}`, { params: scope }),
  renameConversation: (scope, id, title, expectedRevision) =>
    request.patch(`/ai/api/v1/conversations/${id}`, { title, expectedRevision }, { params: scope }),
  deleteConversation: (scope, id) => request.delete(`/ai/api/v1/conversations/${id}`, { params: scope }),
  prepareMessage: (scope, id, payload) =>
    request.post(`/ai/api/v1/conversations/${id}/messages`, payload, { params: scope }),
  createRun: (scope, payload) => request.post('/ai/api/v1/runs', payload, { params: scope }),
  runStatus: (scope, id) => request.get(`/ai/api/v1/runs/${id}`, { params: scope }),
  cancelRun: (scope, id) => request.post(`/ai/api/v1/runs/${id}/cancel`, {}, { params: scope }),

  // 积分
  points: (org, user) => request.get('/ai/api/v1/points', { params: { org, user } }),

  // 选品研究
  createResearch: (org, user, payload) => request.post('/ai/api/v1/research', payload, { params: { org, user } }),
  getResearch: (id) => request.get(`/ai/api/v1/research/${id}`),
};
