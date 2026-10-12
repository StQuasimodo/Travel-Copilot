# Travel Copilot — 地图架构与 Provider 说明

> 本文档回答三个问题：**为什么这样设计**、**无 Key / 有 Key 分别能用什么**、
> **换一家地图服务商需要改什么**。所有关于厂商能力的结论都标注了核验状态与来源。

## 1. 设计目标

| 目标 | 落地方式 |
|---|---|
| 地图**不是空白占位**，也不拿静态图片冒充 | 默认渲染器用 MapLibre GL JS + OpenFreeMap 矢量瓦片，真实可交互、可缩放 |
| 国内景点搜索、定位、路线优先用国内厂商 | 高德适配器完整实现；百度适配器作为独立第二实现 |
| 底层**可替换**，不绑死一家 | `MapProviderRegistry` + 四个职责接口；业务代码只依赖中立接口 |
| 开源、他人自部署时不得使用开发者个人 Key | 仓库不含任何凭证；`.env.example` 只有占位符；无 Key 时功能降级但如实说明 |
| 不得把模拟数据伪装成真实数据 | 无真实路线时只画**明确标注的示意连线**；路况不可用就显示不可用 |

## 2. 分层结构

```
前端
  components/map/index.tsx        ← 渲染入口，按后端配置选渲染器
      ├── maplibre-view.tsx       ← 无 Key 渲染器（MapLibre + 开放瓦片）
      └── amap-view.tsx           ← 有 Key 渲染器（高德 JS API 2.0）
  lib/geo/coords.ts               ← 坐标系转换（WGS-84 / GCJ-02 / BD-09）

后端
  api/routes/map.py               ← /api/map/{config,capabilities,diagnose,route,traffic,...}
  services/map/registry.py        ← Provider 选择 + 能力检测 + 中立数据服务
      ├── providers/amap_provider.py
      ├── providers/baidu_provider.py
      └── no_key.py               ← 无 Key 占位 Provider（显式声明"没有能力"）
  services/map/coordinates.py     ← 与前端同一套坐标转换（Python 侧）
  services/map/tiles.py           ← 底图瓦片来源与使用约束
  services/map/provider.py        ← 中立协议：PlaceSearcher / GeocodingProvider / RouteProvider / TrafficProvider
```

**渲染与数据解耦**：底图来自哪家，与行程数据来自哪家互不影响。
换底图不会改变行程内容，反之亦然。

`PlaceSearcher` 协议刻意只声明 `search_places` 一个方法：规划流水线只需要"按关键词搜地点"。
依赖收窄到这一步后，厂商客户端、适配器、注册表、测试替身都能直接传入。

## 3. 官方文档核验结果

> 详细引用见 [`map-api-vendor-verification.md`](map-api-vendor-verification.md) 与
> [`MAP_DATA_SOURCES_VERIFICATION.md`](MAP_DATA_SOURCES_VERIFICATION.md)。下表只列结论。

### 3.1 高德（Amap）

| 项 | 结论 | 核验状态 |
|---|---|---|
| JS SDK | 地图 JS API **2.0**；loader `webapi.amap.com/loader.js`，**必须显式传 `version:"2.0"`**（缺省是 1.4.15） | 已核验 |
| 安全密钥 | 2021-12-02 之后申请的 Key **必须**配合 `securityJsCode`；官方推荐服务端代理注入 | 已核验 |
| 地点检索 | `/v5/place/text`、`/v5/place/around`（搜索 POI 2.0）；翻页上限 200 条 | 已核验 |
| 地理编码 | `/v3/geocode/geo` | 已核验 |
| 路线规划 | 路径规划 2.0 `/v5/direction/{driving,walking,transit,bicycling}` | 已核验 |
| **实时路况** | 交通态势查询属**高级服务接口**，官方原文「如需申请，可进行**商务咨询**」；**仅覆盖 40 个城市** | 已核验 |
| 坐标系 | 高德坐标（官方术语，即 GCJ-02）；另提供坐标转换接口 | 已核验 |
| 配额口径 | **月配额**，且**跨平台共享**（API / JS / Android / iOS / 小程序）；个人认证基础搜索 **5,000/月**；**免费月配额仅 1 年** | 已核验 |
| 域名白名单 | **未能找到可读的官方说明页** | **待验证** |
| 数字签名 `sig` 算法 | 参数表确认存在，算法细节页为前端渲染无法读取 | **待验证** |
| **缓存/存储限制** | 协议 3.5 原文禁止「直接存储、缓存或技术手段抓取、使用本服务内部数据」；3.4 禁止用于**模型训练或数据集构建** | 已核验（**对本项目有直接影响，见 §7**） |
| 开源/自托管 | 协议 3.6「原则上仅限于您自己使用本服务」；为第三方开发须双方均购买许可 | 已核验 |

### 3.2 百度（Baidu）

| 项 | 结论 | 核验状态 |
|---|---|---|
| JS SDK | **JSAPI 4.0** 为当前稳定版（3.0 / GL 维护中，2.0 已废弃）；命名空间 v4=`BMap`、GL=`BMapGL` | 已核验 |
| loader URL / 浏览器兼容 | 文档站为前端渲染 SPA，无法读取正文 | **待验证** |
| 地点检索 / 地理编码 / 路线规划 **端点路径** | 同上 | **待验证** |
| AK 类型与 referer 白名单、`sn` 签名 | 同上 | **待验证** |
| 坐标系 | 默认 **BD-09**；`BMap.Convertor` 支持互转 | 已核验 |
| 配额口径 | **日配额 + 并发**；个人认证**地点检索仅 100/日**、逆地理编码 300/日、地理编码 5,000/日；并发 3/s | 已核验 |
| 商业授权 | 「仅限公司申请技术服务授权，**个人暂不支持**」；5 万/年（基础版） | 已核验 |
| 实时路况开放 API | 有独立文档但准入条件未核验；JSAPI 有 `BMap.TrafficLayer` 图层，但**图层 ≠ 可编程路况数据接口** | **待验证** |

**因此百度适配器的现状**：代码实现完成、可被选中、有 mock 测试覆盖，
但**未经真实 AK 验证**。`capabilities().notes` 中会向用户明确标注这一点，
不会假装已验证。

### 3.3 华为（Map Kit / Petal Maps）—— 已核验：**不适合 Web 应用，故未接入**

**核验方式**：官方文档站是前端渲染 SPA，普通抓取只能拿到占位符。
本次改用无头浏览器执行 JS 后读取正文（工具：`frontend/scripts/fetch-rendered.mjs`），
成功读到 Map Kit 全部章节的真实内容。核验日期见文末。

**核验结论（依据官方页面原文）**：

| 问题 | 官方原文 / 事实 | 出处 |
|---|---|---|
| 产品定位 | 「您可以轻松地在 **HarmonyOS 应用/元服务**中集成地图相关的功能」 | Map Kit简介 |
| 支持的平台 | 所有能力的"支持的设备"一栏均为 **Phone、Tablet、PC/2in1、Wearable**；**全程未出现浏览器/Web/JavaScript** | Map Kit简介 |
| 接口形式 | 全部为 **ArkTS 客户端 API**，形如 `import { petalMaps } from '@kit.MapKit'`，参数依赖 `common.Context` | 通过地图应用实现导航等能力 / 静态图 |
| 开发准备 | 需在 **DevEco Studio** 中为 HarmonyOS 应用开通地图服务 | 开发准备 |
| 能力清单 | 创建地图、地图交互、绘制、位置搜索（含正/逆地理编码）、路径规划（驾车/步行/骑行）、静态图、地图Picker、离线地图、坐标转换 | Map Kit简介 |
| 坐标系 | 中国大陆 **GCJ-02**，中国台湾与海外 **WGS-84** | Map Kit简介 |
| Web SDK | **不存在** | 全站无 JS/Web SDK 条目 |
| 服务端 REST API | **不存在**（逐个关键词检索确认：无 REST / 服务端API / HTTP接口 / Web SDK / JavaScript API / OpenAPI 条目） | 全站检索 |

**结论**：华为 Map Kit 是**面向 HarmonyOS 原生应用的客户端 SDK**，
既没有浏览器端 JavaScript SDK，也没有服务端 REST 接口，
因此**无法接入本项目的 Web 架构**（Next.js + FastAPI）。
这不是"待验证"，而是**已核验的不适用**。

**这对项目意味着什么**：
- 不实现华为适配器 —— 不是遗漏，而是核验后的结论；
- 如果未来要做 HarmonyOS 原生客户端，Map Kit 是合适选择（能力齐全、坐标系与我们一致）；
- 届时它应作为一个**独立的客户端 Provider**，与本服务的 Web 地图 Provider 并列，
  而不是替换现有的服务端适配器。

> 与早先版本的差异：上一版文档把华为标记为"整体待验证（SPA 读不到正文）"。
> 本次借助浏览器渲染补齐了核验，结论从"未知"变为"已核验为不适用"。
> 原先"不能据此断言华为没有 Web SDK"的谨慎表述已被**实际证据**取代。

### 3.4 开源渲染组件

| 组件 | 版本 | 许可 | 性质 |
|---|---|---|---|
| **MapLibre GL JS**（采用） | 5.24.0 | **BSD-3-Clause** | 纯渲染库，不含地图数据，需自备瓦片源 |
| Leaflet | 1.9.4 | BSD-2-Clause | 纯渲染库 |
| OpenLayers | 10.11.0 | 2-clause BSD | 纯渲染库 |

## 4. 坐标系处理（最容易被忽略的正确性问题）

高德返回 **GCJ-02**、百度返回 **BD-09**，而 OpenStreetMap / MapLibre 使用 **WGS-84**。
把 GCJ-02 坐标画在 WGS-84 底图上，在中国大陆会偏移约 **50–500 米** ——
地图"看起来能用"，但每个点都是错的。

处理方式：
1. 每个 `Place` 与 `RouteLeg` 都带 `coordinate_system` 字段，适配器必须如实申报；
2. `MapCapabilities.coordinate_system` 声明当前 Provider 的坐标系；
3. 前端 `MapLibreView` 在绘制前把坐标一律转换为 WGS-84（`lib/geo/coords.ts`）；
4. 后端 `services/map/coordinates.py` 提供同一套算法，供服务端组合使用时调用；
5. 境外坐标不做 GCJ-02 偏移（转换函数对境外返回恒等）。

`gcj02_to_wgs84` 是**迭代近似反解**（GCJ-02 是加密算法，无官方逆运算），
迭代 2 次后误差在 1e-6 度量级（约 0.1 米），并有往返精度测试覆盖。

## 5. 无 Key / 有 Key 的能力对照

| 能力 | 无任何 Key | 仅配高德服务端 Key | 仅配百度服务端 Key |
|---|---|---|---|
| 底图显示 | ✅ OpenFreeMap 矢量瓦片 | ✅ 同上 | ✅ 同上 |
| 已有坐标的地点标记 | ✅ | ✅ | ✅ |
| 时间轴 / 地点卡片 / 约束校验 | ✅ | ✅ | ✅ |
| 地点关键字 / 周边检索 | ❌ 明确报错并给配置指引 | ✅ | ⚠ 未实测 |
| 地理编码 / 逆地理编码 | ❌ | ✅ | ⚠ 未实测 |
| 驾车 / 步行 / 公交 / 骑行路线 | ❌ 只画**示意连线** | ✅ | ⚠ 未实测 |
| 真实交通耗时计入行程 | ❌（标为未知） | ✅ | ⚠ 未实测 |
| 实时路况 | ❌ | ❌ 默认关闭（需商务申请） | ❌ 未实现 |
| 高德原生底图 | — | 需另配浏览器端 JS API Key + `MAP_RENDERER=amap` | — |

⚠ = 代码已实现且有 mock 测试，但未经真实凭证验证。
华为未列入本表：已核验其无 Web SDK 与服务端 REST API，不适用于本架构（见 §3.3）。

**无 Key 模式下的三个诚实性约束**（均有代码与测试保证）：
1. 不编造地点：`NoKeyMapProvider` 不实现 `PlaceSearcher`，调用直接返回可操作的错误；
2. 不编造耗时：`plan_route` 返回 `found=False` 且不带任何 distance / duration；
3. 不伪装道路路线：前端只画灰色点线并标注「示意连线（非真实道路路线）」。

## 6. 底图来源与使用约束

| 来源 | 是否需 Key | 许可/条款要点 | 本项目定位 |
|---|---|---|---|
| **OpenFreeMap**（默认） | 否 | 官方声明无请求数上限、无 Key、无 Cookie；官方 FAQ 明确**允许商业使用**；数据来自 OpenStreetMap（ODbL） | 默认底图 |
| OpenStreetMap 官方瓦片 | 否 | 官方瓦片使用政策**禁止批量下载**，并要求「大量使用」不得指向其服务器 —— 不能当作产品级后端 | 可选，仅极低流量自用；选择时 UI 会显示警告 |
| 自建瓦片 / 商业服务 | 视服务而定 | 用户自行确认；**必须填写署名** | 通过 `MAP_TILE_URL_TEMPLATE` 覆盖 |
| MapLibre GL JS | — | **BSD-3-Clause**，纯渲染库 | 渲染器 |

**为什么最终选 MapLibre 而不是 Leaflet**：本机实测 `tile.openstreetmap.org` 与
`unpkg.com`（Leaflet 的 CDN 来源）**均不可达**（超时），而 OpenFreeMap 可达（约 350ms）。
MapLibre 走 npm 依赖（不依赖 CDN）+ 矢量瓦片，因此没有任何单点外部依赖。

**署名**：底图署名由后端随配置下发（`tile_attribution`），前端渲染在图上。
使用自定义瓦片但未提供署名时，后端会给出明确提示而不是静默使用无署名底图。

## 7. ⚠ 已知的条款冲突（必须记录，尚未解决）

高德协议 **3.5** 禁止「直接存储、缓存或技术手段抓取、使用本服务内部数据」，
**3.4** 禁止将服务数据用于模型训练或数据集构建。
而本项目当前会把 POI 名称、地址、坐标**持久化进 SQLite**（`places` 表），
用于行程恢复与复用。**这两者存在条款冲突风险。**

已做的缓解：
- 内存缓存 TTL 可配置（POI 默认 24 小时、路线 30 分钟），不做长期缓存；
- 数据来源逐字段标注（`place_sources` 表），便于后续清理或替换；
- 本文档与 `DATA_SOURCES.md` 显式记录该风险。

**尚未做、需要用户决策的事**：
1. 若要公开部署或商业使用，需向高德提工单确认存储授权，或改为**不落库**（每次重新检索）；
2. 或改用允许存储的数据源（自有 POI + 开放数据）；
3. 个人认证配额**仅 1 年有效**且协议 3.1 限定**个人研究学习目的**，
   公开服务需按协议 3.2 购买技术服务许可。

## 8. 如何替换或新增 Provider

新增一家（例如华为或腾讯）只需三步，**不改动规划逻辑与前端**：

```python
# 1) 新建适配器，实现需要的协议（不必全部实现）
class TencentProvider:
    provider_id = MapProviderId.TENCENT      # 需先在枚举中登记
    display_name = "腾讯地图"

    def capabilities(self) -> MapCapabilities: ...      # 如实申报能力与坐标系
    async def search_places(self, *, keywords, ...) -> list[Place]: ...
    async def plan_route_result(self, *, origin, destination, mode, city) -> RouteResult: ...
    def to_route_leg(self, result, *, from_key, to_key) -> RouteLeg: ...

# 2) 在 MapProviderRegistry.__init__ 中实例化，并加入 provider_by_id / provider_infos
# 3) 在 Settings 中加凭证配置，并在 .env.example 中补占位符
```

约定：
- 适配器只负责**翻译**（厂商响应 → 中立模型），不做业务判断；
- 必须如实申报 `coordinate_system`，否则前端会把点画错位置；
- 失败时返回带 `error_code` 的结果，不要抛异常中断整天排程，更不要编造数据。

**切换方式**：
- 用百度：`MAP_PROVIDER=baidu` + `BAIDU_MAP_AK=...`
- 强制无 Key 模式：`MAP_PROVIDER=none`
- 用高德：`MAP_PROVIDER=amap`（或留 `auto`）+ `AMAP_WEB_SERVICE_KEY=...`

## 9. 能力诊断

`GET /api/map/diagnose` 会对当前 Provider 逐项做一次最小真实调用，用来区分
**「Key 无效」「服务未开通」「配额用尽」** 这三种官方文档不会直接告诉你的事。

```bash
curl http://127.0.0.1:8000/api/map/diagnose
```

返回每项能力的 `status`：`ok` / `empty` / `error`（带错误码）/ `disabled`。
该接口会消耗少量配额，因此由用户显式触发，不自动执行。

**注意**：返回 `ok` 只代表该能力在此刻可用，**不代表配额长期充足**。

## 10. 零凭证演示数据

为了在没有 DeepSeek / 地图 Key 的情况下也能验证界面与地图渲染：

```bash
cd backend && python seed_demo.py --days 3
```

生成一份**明确标注为演示数据**的行程（地点 `provider=none`、`confidence=unknown`、
`category="演示数据（非地图检索结果）"`，路线 `verified=false` 且不带耗时）。
这些标记会一路显示到界面上，不会被误认为真实检索结果。
