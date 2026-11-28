package com.wimoor.ai.api;

import com.wimoor.ai.chat.DataSources;
import com.wimoor.ai.lili.Catalog;
import com.wimoor.ai.lili.ClientConnection;
import com.wimoor.ai.report.AdsMetrics;
import com.wimoor.ai.skill.SkillManifest;
import javax.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/**
 * wimoor-ai 对外 HTTP 入口（对应条条 ERP 的 /api/lili、/api/skills、/api/selection-research、
 * /api/ai/chat/data-sources 的只读能力部分）。
 *
 * <p>全部端点为只读：返回真实移植后的技能目录 / 数据源配置 / 指标计算 / manifest 版本。
 * 需要 LLM 运行时、真实 DB 或付费 MCP 的写操作不在本层暴露（那些能力由领域类接口承接，
 * 待接入真实 transport 后启用），避免用假数据冒充业务结果。
 */
@RestController
@RequestMapping("/ai/api/v1")
public class AiApiController {

    /** 健康检查 + 模块版本（验收用：确认容器与迁移代码已加载）。 */
    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("module", "wimoor-ai");
        m.put("status", "UP");
        m.put("liliVersion", SkillManifest.LILI_VERSION);
        m.put("skills", Catalog.listSkills().size());
        m.put("tools", Catalog.listTools().size());
        m.put("workflows", Catalog.listWorkflows().size());
        return m;
    }

    /** 技能目录（← /api/lili catalog，GET）。 */
    @GetMapping("/skills")
    public List<?> skills(@RequestParam(required = false) String category) {
        List<Catalog.CatalogSkill> all = Catalog.listSkills();
        if (category == null || category.isEmpty()) return all;
        List<Catalog.CatalogSkill> out = new ArrayList<>();
        for (Catalog.CatalogSkill s : all) if (category.equals(s.category)) out.add(s);
        return out;
    }

    /** MCP 工具目录（← /api/lili tools，GET）。 */
    @GetMapping("/tools")
    public List<Catalog.CatalogTool> tools() {
        return Catalog.listTools();
    }

    /** 工作流目录（← /api/lili workflows，GET）。 */
    @GetMapping("/workflows")
    public List<Catalog.CatalogWorkflow> workflows() {
        return Catalog.listWorkflows();
    }

    /** AI 对话数据源清单（← /api/ai/chat/data-sources，GET）。 */
    @GetMapping("/data-sources")
    public List<String> dataSources() {
        return DataSources.CHAT_DATA_PROVIDERS;
    }

    /** 广告指标即时计算（← amazon-ads/metrics，GET）。纯计算，不查库。 */
    @GetMapping("/ads/metrics")
    public AdsMetrics.Derived adsMetrics(
            @RequestParam(required = false) String impressions,
            @RequestParam(required = false) String clicks,
            @RequestParam(required = false) String spend,
            @RequestParam(required = false) String orders,
            @RequestParam(required = false) String sales) {
        AdsMetrics.Input in = new AdsMetrics.Input();
        in.impressions = impressions;
        in.clicks = clicks;
        in.spend = spend;
        in.orders = orders;
        in.sales = sales;
        return AdsMetrics.derive(in);
    }

    /** 技能 manifest 版本信息（← skill-manifest.ts，GET）。
     *  只返回真实目录元数据与模块版本；SHA-256 由正文决定，需接入 SKILL.md 存储后计算，
     *  此处不虚构哈希。 */
    @GetMapping("/skills/{slug}/manifest")
    public Map<String, Object> manifest(@PathVariable String slug) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("skillId", slug);
        m.put("liliVersion", SkillManifest.LILI_VERSION);
        m.put("found", Catalog.listSkills().stream().anyMatch(s -> s.slug.equals(slug)));
        return m;
    }

    /** Lili MCP 客户端连接设置（← lili-devices-panel.tsx 的连接地址/Codex 配置部分，GET）。
     *  由当前请求 origin 生成 https 的 /api/lili/mcp 连接地址、Codex toml、登录命令与验收指令。
     *  只返回连接说明，不签发凭证、不读取设备；设备配对属于写操作，不在只读层暴露。 */
    @GetMapping("/mcp/lili/connection")
    public Map<String, Object> liliConnection(HttpServletRequest request) {
        String origin = publicOrigin(request);
        ClientConnection.Connection c = ClientConnection.liliClientConnection(origin);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("endpoint", c.endpoint);
        m.put("toml", c.toml);
        m.put("loginCommand", c.loginCommand);
        m.put("verifyPrompt", c.verifyPrompt);
        m.put("transport", "streamable-http");
        m.put("auth", "OAuth S256 PKCE / Bearer");
        return m;
    }

    /** Amazon MCP 设置概览（← mcp-settings-panel.tsx 的 Amazon 只读部分，GET）。
     *  返回 ERP 对外 Amazon MCP 端点、可用工具目录（按分类）与只读数据说明。
     *  按用户要求不返回赛狐 MCP 的任何信息；凭证签发/撤销为写操作，不在此只读层暴露。 */
    @GetMapping("/mcp/amazon/overview")
    public Map<String, Object> amazonMcpOverview(HttpServletRequest request) {
        String origin = publicOrigin(request);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("provider", "amazon");
        m.put("endpoint", origin + "/api/mcp/amazon");
        m.put("transport", "streamable-http");
        m.put("purpose", "读取 ERP 中已发布/同步的 Amazon 订单、广告、库存、财务等数据；写操作仅提交审批，不直接改数。");

        Map<String, Integer> byCategory = new TreeMap<>();
        List<Map<String, Object>> tools = new ArrayList<>();
        for (Catalog.CatalogTool t : Catalog.listTools()) {
            byCategory.merge(t.category, 1, Integer::sum);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", t.name);
            row.put("nameZh", t.nameZh);
            row.put("category", t.category);
            row.put("description", t.descriptionZh != null ? t.descriptionZh : t.description);
            row.put("readOnly", t.readOnly);
            tools.add(row);
        }
        m.put("toolCount", tools.size());
        m.put("toolsByCategory", byCategory);
        m.put("tools", tools);
        m.put("dataSources", DataSources.CHAT_DATA_PROVIDERS);
        m.put("credentialNote", "凭证由后端按用户/店铺/站点授权签发，前端不展示或签发密钥。");
        return m;
    }

    /** 构造对外可见的 origin：优先取 nginx 传来的 X-Forwarded-Proto / Host，回退到容器自身。 */
    private static String publicOrigin(HttpServletRequest request) {
        String proto = firstNonBlank(request.getHeader("X-Forwarded-Proto"), request.getScheme());
        String host = firstNonBlank(request.getHeader("X-Forwarded-Host"), request.getHeader("Host"));
        if (host == null || host.isEmpty()) {
            int port = request.getServerPort();
            host = request.getServerName() + ((port == 80 || port == 443) ? "" : ":" + port);
        }
        return proto + "://" + host;
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.trim().isEmpty()) return a.split(",")[0].trim();
        return b;
    }
}
