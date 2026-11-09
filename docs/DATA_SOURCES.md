# Travel Copilot — 数据源清单与可信度分级

> 调研时间：项目启动当天（Phase 6 调研批次）
> 分级标准见 §0。**本文件只记录经实际核实的信息；未经请求验证的能力一律标为"未验证"。**
>
> **相关文档**
> - 地图服务商核验原始记录：[`map-api-vendor-verification.md`](map-api-vendor-verification.md)
> - 开放底图与渲染库核验原始记录：[`MAP_DATA_SOURCES_VERIFICATION.md`](MAP_DATA_SOURCES_VERIFICATION.md)
> - 地图架构、Provider 替换方法与条款风险：[`MAP_PROVIDERS.md`](MAP_PROVIDERS.md)

## 0. 分级定义

| 级别 | 含义 |
|---|---|
| **A** | 已通过实际请求验证可用 |
| **B** | 官方文档明确支持，但尚未实际验证 |
| **C** | 需要申请权限、资质或商业合作 |
| **D** | 不稳定、限制较多，或仅适合研究用途 |
| **X** | 已确认不可用 / 不可商用 / 不适合接入 |

---

## 1. 已接入数据源

### 1.1 高德开放平台 — Web 服务 API（必选，核心）

| 项 | 内容 |
|---|---|
| 官方文档 | [Web服务 API 概述](https://developer.amap.com/api/webservice/summary) · [搜索POI 2.0](https://developer.amap.com/api/webservice/guide/api-advanced/newpoisearch) · [路径规划 2.0](https://developer.amap.com/api/webservice/guide/api/newroute) |
| 本项目使用的接口 | `GET /v5/place/text`（关键字搜索）、`GET /v5/place/around`（周边搜索）、`GET /v5/place/detail`（POI 详情）、`GET /v3/geocode/geo`（地理编码）、`GET /v3/geocode/regeo`（逆地理编码）、`GET /v5/direction/{walking,driving,transit,bicycling}`（路径规划 2.0）、静态地图 |
| 鉴权 | `key` 作为查询参数，Key 为 **Web服务** 类型 |
| 申请条件 | 注册高德开放平台开发者 → 控制台创建应用 → 添加 Key 并勾选「Web服务」 |
| 免费配额 | 个人开发者有免费日配额（具体数值以[控制台-配额管理](https://console.amap.com/dev/flow/manage)为准，官方文档未在公开页面给出固定数值） |
| QPS 限制 | 见控制台「流量分析-配额管理」，不同接口与认证等级不同 |
| 坐标系统 | **GCJ-02（火星坐标）**。前端 JS API 同样是 GCJ-02，因此前后端坐标可直接互通；若未来接入 WGS-84 数据源必须做坐标转换 |
| 已知限制 | ① 路径规划单请求经纬度小数位不超过 6 位；② POI 搜索翻页最多取 200 条；③ **POI 通常不返回结构化营业时间**；④ 步行路线不直接返回步数 |
| 成本 | 免费额度内 0 元；超出需购买配额包 |
| 可信度 | **高** — 地图数据的权威来源，本项目所有地点坐标/地址/POI ID 以此为准 |
| 分级 | **A**（关键字搜索 / 路径规划已通过真实 HTTP 请求验证可达；完整业务验证需用户提供 Key） |

**关键设计约束（来自实际文档核对）**
- Web 服务 API 与 JS API 使用**不同类型的 Key**，不能混用。
- 路径规划已从旧版 `/v3/direction/*` 迁移到 **2.0 版 `/v5/direction/*`**，本项目使用 2.0。
- 高德对 Web 服务 API 提供**数字签名**能力（`AMAP_WEB_SERVICE_SECRET`）；本地开发可不签名，但生产环境必须启用。本项目预留 `AMAP_WEB_SERVICE_SECRET` 配置位并在服务端实现签名逻辑。

### 1.2 高德开放平台 — JS API 2.0（可选，前端原生底图）

| 项 | 内容 |
|---|---|
| 官方文档 | [准备（JS API v2.0）](https://developer.amap.com/api/jsapi-v2/guide/abc/prepare) · [JS API 安全密钥使用](https://lbs.amap.com/api/maps-javascript-api/guide/abc/jscode) |
| 用途 | 地图渲染、Marker、Polyline 路线可视化、InfoWindow |
| 鉴权 | `NEXT_PUBLIC_AMAP_JS_KEY`（Web端 JS API 类型 Key）+ `securityJsCode`（安全密钥，2021-12-02 之后申请的 Key 必需） |
| 申请条件 | 控制台创建 Key 时选择「Web端(JS API)」，并**必须配置域名白名单** |
| 安全要求 | 官方明确要求：`securityJsCode` 不得以明文出现在前端源码中，建议通过**后端代理**方式注入；域名白名单必须配置，否则 Key 可被任意站点盗用 |
| 本项目做法 | 安全密钥通过后端下发的配置接口返回给同源前端（`GET /api/config/map`），并在 `.env` 中标注**生产环境建议改为服务端代理转发 JS API 请求**；文档明示该风险的取舍 |
| 成本 | 地图 JS API 加载本身免费；配套的路径规划等服务若走 JS API 会消耗 Web 服务配额 |
| 分级 | **B**（文档明确支持；实际渲染需用户提供 Key 后验证） |

### 1.2.1 前端底图现状

**默认不使用高德 JS API**。前端底图走 MapLibre GL JS + OpenFreeMap 矢量瓦片：
无 Key 即可显示真实底图，且与 POI 检索（服务端 Web 服务 API）解耦。
只有显式设置 `MAP_RENDERER=amap` 并配置 `NEXT_PUBLIC_AMAP_JS_KEY` 时才启用高德原生底图。

### 1.3 DeepSeek API（必选，AI）

| 项 | 内容 |
|---|---|
| 官方文档 | [JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode/) · [Tool Calls](https://api-docs.deepseek.com/zh-cn/guides/tool_calls) |
| Base URL | `https://api.deepseek.com`（OpenAI 兼容） |
| 本项目使用的能力 | Chat Completions + `response_format={"type":"json_object"}` |
| 官方明确要求 | ① 必须设置 `response_format` 为 `json_object`；② prompt 中**必须含 "json" 字样**并提供格式样例；③ 须合理设置 `max_tokens` 防截断；④ **官方承认有概率返回空 content** |
| 模型 | 由 `DEEPSEEK_MODEL` 配置，**不硬编码**。官方文档示例使用 `deepseek-flash`（成本敏感场景） |
| 成本 | 按 token 计费，官方有缓存命中折扣（[上下文硬盘缓存](https://api-docs.deepseek.com/zh-cn/guides/kv_cache)）。**价格会变动，实施前需核对官方定价页** |
| 可信度 | 模型输出**不可信**，一律经 Pydantic 校验；仅用于「选择与解释」，不用于生成事实 |
| 分级 | **A**（端点可达性已验证：无 Key 请求返回 401，符合预期） |

---

### 1.4 地点图片（两条来源，按优先级）

| 优先级 | 来源 | 说明 |
|---|---|---|
| 1 | **高德 POI 自带图片** | `show_fields=photos` 返回。图片属于该 POI 本身，匹配度最高，不消耗额外配额。实测抽样 50 个 POI **全部带图**，每个通常 3 张 |
| 2 | Unsplash 关键词检索 | 通用图库，返回**与关键词相关**的照片，**不保证是该地点实拍**。仅作兜底 |
| 3 | 本地占位 | 类型色渐变 + 类型图标，无破图 |

细节见 [IMAGE_SOURCES.md](IMAGE_SOURCES.md)。

注意：高德会混着返回 `http://` 与 `https://` 两种图片地址。
https 页面加载 http 图片会被浏览器当作混合内容拦截（且不报错，看起来像"没有图"），
因此代码里按域名白名单做协议升级（只对已验证 https 可用的域名）。

## 2. 游客经验数据源调研结论

### 2.1 小红书官方开放平台

| 项 | 内容 |
|---|---|
| 结论 | **对本项目不可用（X）** |
| 原因 | 小红书开放平台面向**商家/服务商/品牌**经营场景（商品、订单、店铺、客服等），**未开放面向第三方的笔记搜索/内容读取 API**。不存在公开的「关键词搜索笔记」官方接口 |
| 申请条件 | 需企业资质与场景审核，且开放类目与旅行内容检索无关 |
| 风险 | 即使申请，也无法满足 `search_notes(keyword)` 这一核心需求 |

### 2.2 小红书非官方项目（2026-10-25 更新核查）

工程上已有可评估的成熟候选。代码许可、平台内容许可和稳定性需分别判断，不能以非官方为由直接判定所有项目不可接入。

| 项目 | 本次 Star 快照 | 方式与适用方向 | 已读取许可 |
|---|---|---|---|
| [xpzouying/xiaohongshu-mcp](https://github.com/xpzouying/xiaohongshu-mcp) | 16,555 | 浏览器服务，MCP＋REST；首选用于按需搜索与详情试接 | Apache-2.0 |
| [NanmiCoder/MediaCrawler](https://github.com/NanmiCoder/MediaCrawler) | 68,471 | 多平台采集、评论、存储及任务 API，偏离线研究 | 非商业学习使用许可证 1.1 |
| [JoeanAmier/XHS-Downloader](https://github.com/JoeanAmier/XHS-Downloader) | 13,110 | 分享链接详情/下载 API，搜索列表提取另依赖浏览器脚本 | GPL-3.0，另见 README 声明 |
| [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach) | 102,164 | 多平台 CLI；当前小红书使用 OpenCLI＋Chrome，不是独立数据源 | MIT，底层依赖另查 |

本轮核查了 GitHub 元数据、许可证、README 和关键代码，未登录或采集真实笔记。
首选服务有登录状态、扫码、搜索与详情 REST 接口，已适配现有 TravelNoteProvider，无须引入 MCP 框架。
详情需要 feed_id＋xsec_token；搜索结果不等于正文。登录过期与页面变化仍需在实际环境验证。
完整对比、代码依据和接入方案见 [XHS_SOURCE_OPTIONS.md](XHS_SOURCE_OPTIONS.md)。

### 2.3 第三方商业数据 API

| 类型 | 说明 | 判定 |
|---|---|---|
| 聚合数据类平台的社媒数据接口 | 通常按调用量付费，需实名/企业认证，价格为询价制 | **C**（需商业合作，本项目不擅自采购） |
| 专业舆情/数据服务商（如红狐数据等聚合 SDK） | 覆盖小红书/抖音等，按套餐计费 | **C** |
| 说明 | 本项目**未**购买或试用任何付费数据服务。价格与配额需用户自行询价确认 | — |

### 2.4 其他可替代的公开数据源

| 数据源 | 能力 | 鉴权 | 许可 | 可信度 | 分级 |
|---|---|---|---|---|---|
| **Wikidata / Wikipedia API** | 景点**事实性**信息：简介、建立年代、类型、坐标、多语言名称 | 免费、无 Key（Wikimedia REST） | CC0 / CC BY-SA | 高（有编辑审核与引用） | **B** ← 推荐的第一个真实数据源 |
| 高德 POI 自带字段 | 名称、类型、地址、电话、评分（部分）、营业时间（少数） | 同 §1.1 | 高德服务条款 | 高 | **A** |
| 高德天气查询 API | 实时/预报天气（`/v3/weather/weatherInfo`） | 同上 | 同上 | 高 | **B** |
| OpenStreetMap / Overpass | 全球 POI 与开放数据 | 免费 | ODbL（需署名、衍生同许可） | 中高 | **B** |
| 马蜂窝/携程/穷游 | 游记与点评 | **无公开开放 API** | — | — | **X** |
| 大众点评 | 餐饮点评 | 仅面向合作方，无公开 API | — | — | **X** |

---

## 3. 游客经验接入的推荐路径（供决策）

按「风险从低到高」排列，**建议按顺序推进**：

1. **Wikidata/Wikipedia 可作事实补充（B）**
   为每个地点补充客观事实：简介、类型、建立年代、官方链接。这部分能明确标注"来源：Wikidata，CC0"，是**真正可追溯的真实数据**。
2. **再用高德 POI 结构化字段（A，已在手）**
   评分、地址、电话、部分 POI 的营业时间、图片。可标注"来源：高德地图"。
3. **最后考虑 UGC 经验数据（需用户决策）**
   - 若接受付费：走第三方商业 API（C），需用户询价并授权采购。
   - 若选择非官方技术方案：优先评估 `xiaohongshu-mcp` 独立服务＋REST 适配，先验证登录、少量搜索与详情。代码许可与内容使用授权分别确认；失败时明确降级。
   - 若两者都不接受：保持 fixture 模式（当前实现），UI 明确标注"示例数据"。

**本项目当前状态**：游客经验层已实现 `TravelNoteProvider` 抽象、fixture 与活动证据保存/展示链路，已实现小红书浏览器服务 REST 适配器；服务连接与真实二维码已验证，真实笔记结果仍待用户扫码后验收。**fixture 数据在 API 响应与 UI 上均带 `is_sample_data: true` 标记**，不会被伪装成真实小红书数据。

---

## 4. 数据可信度标记规范（代码实现约定）

所有外部数据在传递时必须携带来源标记：

| 字段 | 取值 |
|---|---|
| `source` | `amap` / `baidu` / `huawei` / `wikidata` / `wikipedia` / `llm` / `rule` / `user` / `fixture` / `travel_note` |
| `confidence` | `verified`（外部权威源直接返回）/ `estimated`（由可靠数据推算）/ `unknown`（缺失） |
| `fetched_at` | 获取时间（ISO 8601） |
| `is_sample_data` | 仅 fixture 数据为 `true` |

- 费用字段额外要求 `cost_source` ∈ {`amap_poi`, `llm_estimate`, `rule`, `unknown`}。
- 缺失即 `unknown`，**不允许用模型生成的数字填充后标为 verified**。

## 用户自有资料（2026-10-26）

支持文本与 UTF-8 txt/md/markdown 导入，不自动访问链接。保留原文、城市/地点、标题、出处、导入时间和原文件名。
每次规划只读同城最近 200 条、每候选最多引用 2 条，不做模糊地点认定，不创建地图地点。
来源标记 user_import/user，独立核实来源数量保持 0；不把用户所述价格或营业时间写成 verified 地图事实。
本功能不依赖小红书登录；真实小红书查询仍未新增验收。

## 地图报价的预算使用边界（2026-10-26）

当前 POI cost/ticket 字段未明确统一每人、儿童、套餐或整组口径。选点请求显示报价币种/provider，并显式标 basis=unknown。
按费用规划只把同币种低报价作为候选排序和模型参考；不得把报价按人数扩展后视作核实的团体总价。
整趟费用分配来自用户分类填报，仍标为 user_estimate。无新增付费价格数据源、自动抓取或汇率服务。

## 报价读取与用户核对（2026-10-26）

高德接口请求 show_fields=business,photos，费用现在优先从 business.cost/price 读取，并兼容旧 biz_ext。
仅接受明确且合法的正数报价，过滤 NaN/Infinity/超过契约上限/区间等不可直接使用的数据，零不据此推断免费。
百度 detail_info.price 使用 baidu_poi 来源，避免混作高德；上下游仍未对出行日期、售价及计价单位作独立核实。

预算支持用户提供出处名称/链接/核对日期/备注，保存元数据和当时金额到选点快照。所有记录均 user_reported。
不自动抓取引用网页、不把出处字符串当作模型指令，不新增真实票务/住宿/餐饮价格服务。

## 用户计价口径与日期（2026-10-27）

用户出处支持明确单位单价/数量与价格适用范围，仍统一 user_reported；计算正确不等于价格已核实。
字段只描述该类填报金额，不反写地图 POI ticket，不认定地图 cost 等于成人门票，也不从用户备注自动提取儿童折扣/房型/政策。
适用性按整趟旅行比较；未填、单侧或日期未定保留待核对状态，已知不覆盖时阻止显式预算选点。核对日期不能代替有效期。
不引入价格源、网页抓取、外汇或自动核价；真实来源授权与厂商数据验收仍待完成。

## 人工费用明细来源（2026-10-27）

分类支持逐笔来源、单价/数量及使用期；来源均继承 user_reported、未独立核价，不接受每笔伪造 verification。
明细同币种，禁止跨币种直接相加；每笔使用期由用户明确填写，用于避免单日门票/分段住宿误套整趟有效期，但不证明票务或酒店政策已核验。
一笔未知不等于免费；报告保留已知小计、分类总额未知。预算选点预留固定明细的已知部分，同时保留未报价费用提醒。
所有引用只保存、不抓取；细项名称/链接/备注不额外发送模型，不写入地图 POI 事实。无新增外部数据源或真实厂商验收。


## 用户实付与人工复盘（2026-10-28）

新增独立账本 source=user_reported：整笔实付、已收退款、可空发生日期、用户备注与复盘内容，均为用户自报，不来自支付平台/票据 OCR/地图报价，不标 verified，不自动作为到访或预约证据。退款不会自动关联原支付，各币种分开汇总，不做汇率和最小货币单位判断。未录金额不补零；报价/分类估算不会自动转成实付。这些内容只有明确选择时进入只读 HTML，默认不附；记账备注和整趟复盘可能含个人信息，不自动匿名化。仍不调用外部网页或模型分析。
