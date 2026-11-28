<template>
  <div class="ai-page">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <div>
            <span class="title">Lili 技能中心</span>
            <span class="subtitle">技能目录与 MCP 接入设置（来自 wimoor-ai）</span>
          </div>
          <el-button type="primary" :loading="loading" @click="load">刷新</el-button>
        </div>
      </template>

      <el-alert v-if="error" type="error" :closable="false" show-icon>{{ error }}</el-alert>

      <div class="stats" v-if="health">
        <el-statistic title="技能数" :value="health.skills" />
        <el-statistic title="工具数" :value="health.tools" />
        <el-statistic title="工作流数" :value="health.workflows" />
        <el-statistic title="版本" :value="health.liliVersion" />
      </div>

      <el-tabs v-model="tab" class="tabs">
        <el-tab-pane label="技能 Skills" name="skills">
          <el-input v-model="keyword" placeholder="搜索技能名称/slug" clearable class="search" />
          <el-table :data="filteredSkills" v-loading="loading" stripe size="small" max-height="520">
            <el-table-column prop="slug" label="Slug" min-width="180" />
            <el-table-column prop="nameZh" label="名称" min-width="160" />
            <el-table-column prop="category" label="分类" width="150" />
            <el-table-column prop="summaryZh" label="说明" min-width="300" show-overflow-tooltip />
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="viewManifest(row)">Manifest</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
        <el-tab-pane label="工具 Tools" name="tools">
          <el-table :data="tools" v-loading="loading" stripe size="small" max-height="520">
            <el-table-column prop="name" label="工具名" min-width="220" />
            <el-table-column prop="category" label="分类" width="140" />
            <el-table-column prop="description" label="说明" min-width="360" show-overflow-tooltip />
          </el-table>
        </el-tab-pane>
        <el-tab-pane label="工作流 Workflows" name="workflows">
          <el-table :data="workflows" v-loading="loading" stripe size="small" max-height="520">
            <el-table-column prop="titleZh" label="工作流" min-width="220" />
            <el-table-column prop="category" label="分类" width="140" />
            <el-table-column prop="summaryZh" label="说明" min-width="420" show-overflow-tooltip />
          </el-table>
        </el-tab-pane>

        <!-- Lili MCP 连接设置（原条条项目 lili-devices-panel 的连接引导部分） -->
        <el-tab-pane label="Lili MCP 连接" name="lili">
          <el-alert type="info" :closable="false" show-icon class="tip">
            Lili MCP 是 ERP 对外提供的接口：AI 客户端（如 Codex）通过它读取授权范围内的 Amazon 数据。
            网站服务可用、客户端已连接、当前聊天已加载工具是三个不同状态。
          </el-alert>
          <div v-if="liliConn" class="mcp-block">
            <div class="field">
              <div class="field-label">Lili MCP 连接地址</div>
              <el-input :model-value="liliConn.endpoint" readonly>
                <template #append>
                  <el-button @click="copy('连接地址', liliConn.endpoint)">复制</el-button>
                </template>
              </el-input>
            </div>
            <div class="field">
              <div class="field-label">传输 / 鉴权</div>
              <div class="field-value">{{ liliConn.transport }} · {{ liliConn.auth }}</div>
            </div>
            <el-collapse>
              <el-collapse-item title="Codex 配置与连接步骤" name="codex">
                <ol class="steps">
                  <li>在 Codex MCP 设置中添加名为 <code>lili</code> 的远程服务，使用上方地址；已有同名服务时核对地址。</li>
                  <li>将以下配置合并到 <code>~/.codex/config.toml</code>（保留其他服务，避免重复添加同名段）：</li>
                </ol>
                <pre class="code">{{ liliConn.toml }}</pre>
                <el-button size="small" @click="copy('Codex 配置', liliConn.toml)">复制 Codex 配置</el-button>
                <ol class="steps" start="3">
                  <li>终端运行登录命令完成一次授权（在授权页输入配对 ID 和密钥，不要把密钥发到聊天）：</li>
                </ol>
                <pre class="code">{{ liliConn.loginCommand }}</pre>
                <el-button size="small" @click="copy('登录命令', liliConn.loginCommand)">复制登录命令</el-button>
                <ol class="steps" start="4">
                  <li>重新加载 MCP 或重启客户端后新建聊天，发送下方验收指令：</li>
                </ol>
                <pre class="code">{{ liliConn.verifyPrompt }}</pre>
                <el-button size="small" @click="copy('验收指令', liliConn.verifyPrompt)">复制验收指令</el-button>
              </el-collapse-item>
              <el-collapse-item title="常见问题" name="faq">
                <ul class="steps">
                  <li>先确认上方地址对应的网站正在运行；本机服务停止后客户端无法连接。</li>
                  <li>在 Codex MCP 设置中核对 lili 已启用、地址一致；需要授权时运行 <code>codex mcp login lili</code>。</li>
                  <li>重新加载 MCP 或重启后新建聊天，用 <code>lili_ping</code> 检查 authenticated 状态。</li>
                  <li>其他 MCP 可用不代表 lili 已接通。不要把 Token、密钥或配对密钥发到聊天。</li>
                </ul>
              </el-collapse-item>
            </el-collapse>
          </div>
          <el-empty v-else-if="!loading" description="连接信息加载失败，请点右上角刷新" />
        </el-tab-pane>

        <!-- Amazon MCP 设置（原条条项目 mcp-settings-panel 的 Amazon 只读部分；不含赛狐） -->
        <el-tab-pane label="Amazon MCP 设置" name="amazon">
          <el-alert type="info" :closable="false" show-icon class="tip">
            {{ amazonMcp.purpose || '读取 ERP 中已发布/同步的 Amazon 数据；写操作仅提交审批，不直接改数。' }}
          </el-alert>
          <div v-if="amazonMcp.endpoint" class="mcp-block">
            <div class="field">
              <div class="field-label">服务端点</div>
              <el-input :model-value="amazonMcp.endpoint" readonly>
                <template #append>
                  <el-button @click="copy('端点', amazonMcp.endpoint)">复制</el-button>
                </template>
              </el-input>
            </div>
            <div class="field">
              <div class="field-label">传输</div>
              <div class="field-value">{{ amazonMcp.transport }}</div>
            </div>
            <div class="field">
              <div class="field-label">凭证</div>
              <div class="field-value">{{ amazonMcp.credentialNote }}</div>
            </div>
            <div class="field">
              <div class="field-label">可用工具（{{ amazonMcp.toolCount }}）</div>
              <div class="cat-list">
                <el-tag v-for="(n, cat) in amazonMcp.toolsByCategory" :key="cat" size="small" class="cat-tag">
                  {{ cat }} · {{ n }}
                </el-tag>
              </div>
            </div>
            <el-table :data="amazonMcp.tools" stripe size="small" max-height="420">
              <el-table-column prop="name" label="工具名" min-width="220" />
              <el-table-column prop="nameZh" label="名称" min-width="140" />
              <el-table-column prop="category" label="分类" width="120" />
              <el-table-column prop="description" label="说明" min-width="320" show-overflow-tooltip />
              <el-table-column prop="readOnly" label="只读" width="70">
                <template #default="{ row }">{{ row.readOnly ? '是' : '否' }}</template>
              </el-table-column>
            </el-table>
          </div>
          <el-empty v-else-if="!loading" description="Amazon MCP 设置加载失败，请点右上角刷新" />
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <el-dialog v-model="manifestVisible" :title="'Manifest · ' + currentSlug" width="520px">
      <pre class="manifest">{{ manifest }}</pre>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { aiApi } from '@/api/sys/tool/aiApi.js'

const loading = ref(false)
const error = ref('')
const health = ref(null)
const skills = ref([])
const tools = ref([])
const workflows = ref([])
const liliConn = ref(null)
const amazonMcp = ref({})
const tab = ref('skills')
const keyword = ref('')
const manifestVisible = ref(false)
const manifest = ref('')
const currentSlug = ref('')

const filteredSkills = computed(() => {
  if (!keyword.value) return skills.value
  const k = keyword.value.toLowerCase()
  return skills.value.filter(s =>
    (s.slug || '').toLowerCase().includes(k) || (s.nameZh || s.name || '').toLowerCase().includes(k))
})

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [h, s, t, w] = await Promise.all([
      aiApi.health(), aiApi.skills(), aiApi.tools(), aiApi.workflows()
    ])
    health.value = h
    skills.value = Array.isArray(s) ? s : []
    tools.value = Array.isArray(t) ? t : []
    workflows.value = Array.isArray(w) ? w : []
  } catch (e) {
    error.value = '技能目录加载失败：' + (e?.message || String(e))
  } finally {
    loading.value = false
  }
  // MCP 设置单独加载，失败不影响技能目录
  aiApi.liliConnection().then(r => { liliConn.value = r || null }).catch(() => { liliConn.value = null })
  aiApi.amazonMcpOverview().then(r => { amazonMcp.value = r || {} }).catch(() => { amazonMcp.value = {} })
}

async function viewManifest(row) {
  currentSlug.value = row.slug
  try {
    const m = await aiApi.manifest(row.slug)
    manifest.value = JSON.stringify(m, null, 2)
    manifestVisible.value = true
  } catch (e) {
    manifest.value = '加载失败：' + (e?.message || String(e))
    manifestVisible.value = true
  }
}

async function copy(label, value) {
  try {
    await navigator.clipboard.writeText(value)
    ElMessage.success(`已复制${label}`)
  } catch {
    ElMessage.warning('自动复制失败，请手动选择文本复制')
  }
}

onMounted(load)
</script>

<style scoped>
.ai-page { padding: 16px; }
.card-header { display: flex; align-items: center; justify-content: space-between; }
.title { font-size: 16px; font-weight: 600; margin-right: 12px; }
.subtitle { font-size: 12px; color: #909399; }
.stats { display: flex; gap: 40px; padding: 12px 0 20px; }
.tabs { margin-top: 8px; }
.search { width: 320px; margin-bottom: 12px; }
.manifest { font-size: 12px; max-height: 400px; overflow: auto; background: #f5f7fa; padding: 12px; border-radius: 4px; }
.tip { margin-bottom: 16px; }
.mcp-block { padding: 4px 0; }
.field { margin-bottom: 16px; }
.field-label { font-size: 13px; font-weight: 600; color: #303133; margin-bottom: 6px; }
.field-value { font-size: 13px; color: #606266; }
.steps { font-size: 13px; color: #606266; line-height: 1.9; padding-left: 20px; }
.code { font-size: 12px; background: #f5f7fa; padding: 10px 12px; border-radius: 4px; white-space: pre-wrap; word-break: break-all; margin: 8px 0; }
.cat-list { display: flex; flex-wrap: wrap; gap: 8px; }
.cat-tag { margin-bottom: 4px; }
code { background: #f5f7fa; padding: 1px 5px; border-radius: 3px; font-size: 12px; }
</style>
