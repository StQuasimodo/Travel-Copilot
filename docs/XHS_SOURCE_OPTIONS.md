# 小红书数据源项目选型

核查日期：2026-10-25（香港时间）。核查范围：GitHub 仓库元数据、README、许可证及部分关键代码。
没有部署第三方服务、导入登录态、登录小红书或验证真实账号检索成功率；下文的接口可用性指代码中存在，不能等同线上成功率。

## 建议

Travel Copilot 的首选试接候选是 **xpzouying/xiaohongshu-mcp**，作为独立浏览器服务部署，
通过其 REST API 适配现有 `TravelNoteProvider`。不需要新增 MCP 客户端框架，也不需要让模型自主调用它。

若先做「用户粘贴分享链接→导入一篇攻略」，**XHS-Downloader** 更贴近该用途。
若目标是离线采集、评论研究，**MediaCrawler** 的工具链更完整，但本次读取的许可证明确限制非商业学习用途。
**Agent-Reach** 适合需要多平台访问的 Agent；当前小红书渠道是 OpenCLI/Chrome 封装，不能当作独立的小红书 API 来源。

## 当前核查结果

Star 是关注度指标，只用于辅助判断；以下数字是本次 GitHub API 快照，不承诺持续准确。

| 项目 | Star / 最近推送日期 | 已查到的能力 | 许可 | 对本项目的定位 |
|---|---|---|---|---|
| [xiaohongshu-mcp](https://github.com/xpzouying/xiaohongshu-mcp) | 16,555 / 2026-10-19 | 搜索、详情、评论；扫码登录；Docker；MCP 和 REST；有路由和详情相关测试 | Apache-2.0 | 首选：少量按需检索与详情读取 |
| [MediaCrawler](https://github.com/NanmiCoder/MediaCrawler) | 68,471 / 2026-10-15 | 关键词、指定笔记、作者、评论；多平台；存储、WebUI 和采集任务 API | NON-COMMERCIAL LEARNING LICENSE 1.1 | 更适合离线学习/采集研究，商业使用需另获许可 |
| [XHS-Downloader](https://github.com/JoeanAmier/XHS-Downloader) | 13,110 / 2026-10-23 | 分享链接解析、作品详情与下载；API/MCP；浏览器用户脚本提取列表链接 | GPL-3.0；另见 README 使用声明 | 适合手动选择笔记后的链接导入 |
| [Agent-Reach](https://github.com/Panniantong/Agent-Reach) | 102,164 / 2026-10-25 | 统一多平台 CLI；小红书 search/read/comments 经 OpenCLI 与专用 Chrome | MIT；底层依赖须另核查 | 已使用其多平台生态时再选，不为单一数据源额外引入 |

补充候选：[jackwener/xiaohongshu-cli](https://github.com/jackwener/xiaohongshu-cli)，2,704 Star。
`pyproject.toml` 声明 Apache-2.0、版本 0.6.4、Development Status 为 Alpha；本次仓库树未见根 LICENSE 文件，
GitHub license 元数据为空。虽有搜索、阅读、评论、JSON/CLI 使用方式与测试，不优先于上表首选；许可与实际账号兼容性需进一步确认。

## 首选项目的接口与接入点

已从 [routes.go](https://github.com/xpzouying/xiaohongshu-mcp/blob/main/routes.go) 和
[HTTP API 文档](https://github.com/xpzouying/xiaohongshu-mcp/blob/main/docs/API.md) 交叉核对：

| Travel Copilot 需要的能力 | 上游接口 |
|---|---|
| 服务健康 | `GET /health` |
| 登录状态 | `GET /api/v1/login/status` |
| 获取扫码入口 | `GET /api/v1/login/qrcode` |
| 关键词搜索 | `GET/POST /api/v1/feeds/search` |
| 正文、发布时间与评论 | `POST /api/v1/feeds/detail` |

默认服务端口 18060。主分支代码支持可选 Bearer 鉴权，默认关闭；正式配置应使用内网访问并设置 AUTH_TOKEN。
本次 release 列表首项为 v2.5.5；主分支的功能不一定全部包含在该版本，部署时应固定版本/提交并验证目标接口。
账号登录由使用者完成；Cookie 保存在小红书服务侧，不进入 Next.js 或行程响应。

建议结构：

```text
Travel Copilot / planner
  → XiaohongshuNoteProvider（实现现有 TravelNoteProvider）
    → 小红书服务 REST API
      → 已登录浏览器
  → ExperienceNote → Activity.evidence → 当前版本快照 → 工作台经验视图
```

需要注意的实际契约差异：

1. 搜索结果只有卡片标题等字段，不能当作完整攻略正文；详情接口才包含 desc、time、noteId 等字段。
2. 详情需要搜索结果中的 `feed_id` 和 `xsec_token`。现有 `get_note_detail(note_id)` 只有 ID，适配器必须保存短期 ID/token 对应关系或显式扩展内部引用，不能只传裸 ID。
3. 搜索里的 `location=同城/附近` 不是任意城市筛选。应构造「杭州 西湖 避坑」等查询，并保守判断正文与候选 POI 的关系；不能把查询词直接视为已核实地点。
4. 发布时间取详情原始字段，获取时间由后端记录；点赞/收藏/评论数不是独立来源数量。单条原文最多表示一个来源，不代表事实已验证。
5. 当前经验检索在规划中最多串行查询 12 个候选。上游搜索代码允许等待至 60 秒，直接照搬会显著拉长规划时间。试接应限制搜索/详情总预算、复用已有缓存，超时后明确降级；也可先做用户主动触发的经验获取。
6. 优先只接搜索/详情/登录状态，不接发布、点赞或评论写入能力；规划器不需要这些操作。

对应修改预计集中于：

- `backend/app/services/travel_notes/`：新增 HTTP 适配器，复用已有模型与接口。
- `backend/app/services/travel_notes/factory.py`、配置枚举与 `.env.example`：增加显式来源选项及服务地址。
- 经验获取策略：总超时、数量限制、空结果与登录过期的稳定错误分类；失效不影响核心行程可读性。
- 现有 `planner/evidence.py`、快照保存与 `DayExperiencePanel` 可复用；需处理保守地点匹配与来源状态提示。

该方案已于 2026-10-26 完成实现并启动独立服务，部署说明见 [deploy/xiaohongshu/README.md](../deploy/xiaohongshu/README.md)。已实测服务连接与真实二维码，账号登录和真实笔记结果仍待使用者扫码后验收。

## 其余项目的代码核查依据

- MediaCrawler 的 [LICENSE](https://github.com/NanmiCoder/MediaCrawler/blob/main/LICENSE) 是自定义非商业学习许可，不是通用 MIT/Apache。
  [采集任务 API](https://github.com/NanmiCoder/MediaCrawler/blob/main/api/routers/crawler.py) 提供 start/stop/status；
  [数据 API](https://github.com/NanmiCoder/MediaCrawler/blob/main/api/routers/data.py) 读取采集文件，属于任务＋结果读取模式，并非直接的低延迟搜索 API。
- XHS-Downloader 的 [README](https://github.com/JoeanAmier/XHS-Downloader#readme) 描述 `POST /xhs/detail` 按作品链接获取详情。
  搜索结果链接提取主要由浏览器用户脚本完成，不应把它等同于现成关键词搜索后端。
  README 还将「自动读取浏览器 Cookie」标为已失效，不能照旧教程假定该功能可用。
- Agent-Reach 的 [小红书渠道代码](https://github.com/Panniantong/Agent-Reach/blob/main/agent_reach/channels/xiaohongshu.py)
  当前调用 OpenCLI，读取已加载评论且明确不是完整导出；没有必要为了单一来源增加这一层统一 CLI。
- xiaohongshu-mcp 最近开放问题中存在 [无法登录 #880](https://github.com/xpzouying/xiaohongshu-mcp/issues/880)，
  说明维护活跃不等于账号链路已经对所有环境稳定；本次未复现或判定该问题的原因。

## 决策边界

这些项目是非官方技术实现。代码许可证、平台内容使用许可和运行稳定性是三个不同问题；
Apache/MIT/GPL 都不自动授予小红书内容的使用权，也不构成平台接口稳定性保证。
真实检索需要后续在使用者自己的登录环境中验证，此次没有执行登录、采集或付费调用。

原始 GitHub API、README、许可证及源码摘录保存在 `/workspace/xhs-source-review/`，便于复核。
