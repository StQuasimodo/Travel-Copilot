# 地图能力与开放数据源：官方文档核验报告

> **⚠ 后续核验更新（阅读本文件前请先看这段）**
>
> 本报告撰写时，华为文档站（前端渲染 SPA）与一批官方域名在本机网络下无法读取正文，
> 因此 Part A（华为 Map Kit）与 Part B 的 OSM / Wikimedia 部分被整体标为 `待验证`。
>
> **Part A 已用无头浏览器执行 JS 后补齐核验**，结论是：
> 华为 Map Kit 为**面向 HarmonyOS 原生应用的客户端 SDK**（全部能力为 `@kit.MapKit`
> 的 ArkTS 接口，支持设备为 Phone / Tablet / PC/2in1 / Wearable），
> **不存在 Web SDK，也不存在服务端 REST API**，因此不适用于本项目的 Web 架构。
> 完整证据链见 [`MAP_PROVIDERS.md`](MAP_PROVIDERS.md) §3.3。
> 用于本次核验的工具是 [`../frontend/scripts/fetch-rendered.mjs`](../frontend/scripts/fetch-rendered.mjs)
> —— 任何"SPA 文档站读不到正文"的场景都可以用它复核。
>
> Part B 中 OSM 瓦片使用政策与最终底图选型结果，见 [`MAP_PROVIDERS.md`](MAP_PROVIDERS.md) §6。
> **本文件其余内容保留为当时的核验原始记录，未作改写。**

> 核验方式：仅使用官方/一手站点，通过 HTTP 抓取官方页面正文。
> 规则：**每一条结论必须给出 URL**；无法从官方页面确认的，一律写 `待验证`，不使用博客或第三方转述。
>
> **重要前置说明（影响 Part A 全部结论）**：`developer.huawei.com`、`developer.harmonyos.com`、`device.harmonyos.com`、`agconnect.cn` 的文档页均为**前端渲染的单页应用（SPA）**。抓取工具返回 HTTP 200，但正文只有占位符（`Document` / `文档中心` / `Документы`），**无法读到任何正文**。
> 同时本会话网络出口对 `operations.osmfoundation.org`、`openstreetmap.org`、`wiki.openstreetmap.org`、`osmfoundation.org`、`leafletjs.com`、`registry.npmjs.org`、`foundation.wikimedia.org`、`mediawiki.org`、`wikidata.org`、`thunderforest.com`、`www.stadiamaps.com` 全部返回 `fetch failed`（域名不可达）。
> 因此 **Part A 的全部条目、以及 Part B 中 OSM / Wikimedia / Wikidata 相关条目，均无法完成核验**，逐条标注为 `待验证`，并在最后一节列出「用什么可以确认」。凡是能从可访问的官方页面确认的，均已给出 URL 与事实。

---

## Part A — 华为 Map Kit / Petal Maps 开发者平台

**总体结论：`待验证`。** 以下 8 条均无法从官方页面正文确认。已确认的只有「这些官方文档页面存在」这一事实（URL 由官方站点搜索索引返回），不构成对内容的核验。

### A.1 产品名称与开发者平台入口

- `待验证`。已确认为官方一级入口的 URL：
  - Map Kit（地图服务）简介页：[developer.huawei.com/consumer/cn/doc/doccenter-capabilities/map-introduction](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/map-introduction?docScope=all)（CN）与 [developer.huawei.com/consumer/en/doc/HMSCore-Guides/android-sdk-introduction-0000001061991291](https://developer.huawei.com/consumer/en/doc/HMSCore-Guides/android-sdk-introduction-0000001061991291)（EN，标题 *About the Service – Map Kit*）
  - 「通过地图应用实现导航等能力」（Petal Maps 相关官方页面）：[developer.huawei.com/consumer/cn/doc/doccenter-capabilities/map-petalmaps](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/map-petalmaps?docScope=all)，镜像 [device.harmonyos.com/cn/docs/apiref/harmonyos-guides/map-petalmaps](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/map-petalmaps)
  - Petal Maps 开发者入口（返回 HTTP 200，正文为空壳）：[developer.petalmaps.com](https://developer.petalmaps.com/)
- **「Map Kit 与 Petal Maps 开发者平台是否同一产品」：`待验证`**（无法读到正文，不做推断）。

### A.2 地图 SDK 支持的平台（关键问题：是否存在 Web / JavaScript 地图 SDK）

- `待验证`。
- 官方站点搜索索引确实返回了 Map Kit **JavaScript** 系列文档页（URL 存在，但正文不可读）：
  - [Service Introduction – JavaScript – Map Kit](https://developer.huawei.com/consumer/pt/doc/HMSCore-Guides/javascript-api-introduction-0000001050164063)
  - [Getting Started – JavaScript – Map Kit](https://developer.huawei.com/consumer/pt/doc/HMSCore-Guides/javascript-getting-started-0000001080092813)
  - [Map Creation – Basic Map – JavaScript – Map Kit](https://developer.huawei.com/consumer/es/doc/HMSCore-Guides/javascript-api-basic-map-0000001064621312)
  - [Reverse Geocoding – Geocoding – JavaScript – Map Kit](https://developer.huawei.com/consumer/ru/doc/HMSCore-Guides/javascript-api-reverse-geocoding-0000001064784484)
  - [HWMap – JavaScript – Map Kit（API 参考）](https://developer.huawei.com/consumer/ru/doc/HMSCore-References/js-hwmap-0000001050990165)
  - [HWSiteService – JavaScript – Map Kit（API 参考）](https://developer.huawei.com/consumer/ru/doc/HMSCore-References/js-hwsiteservice-0000001050750153)
- **注意**：这些页面的存在**不能**证明该 JS SDK 当前可用/未废弃。**是否可用于浏览器 React/Next.js：`待验证`。**
- HarmonyOS / Android / iOS / Flutter / React Native 的支持矩阵：`待验证`（未能在本会话读到任何官方平台列表页正文，也未找到任何官方 Flutter / React Native SDK 页面）。

### A.3 服务端 REST API（关键字搜索 / 周边搜索 / 地理编码 / 路径规划）

- `待验证`。官方站点搜索索引返回了以下 REST 相关页面（URL 存在，正文不可读）：
  - [Request Parameters – Data Models – REST – Map Kit](https://developer.huawei.com/consumer/en/doc/HMSCore-References/input-params-0000001050163383)
  - [Maps Static API – REST – Map Kit](https://developer.huawei.com/consumer/ru/doc/HMSCore-References/maps-static-api-0000001059461203)
  - [Adding Tile Data – Data Management APIs – Tile Service API – REST – Map Kit](https://developer.huawei.com/consumer/ru/doc/HMSCore-References/tile-service-api-dataset-add-0000001214608634)
  - [Place Search – Web API – Site Kit](https://developer.huawei.com/consumer/en/doc/HMS-References/hms-site-placesearch)（注意：属 **Site Kit**，非 Map Kit）
  - [Service Introduction – Web API – Site Kit](https://developer.huawei.com/consumer/en/doc/HMS-Guides/hms-site-siteserviceoverview)
  - [Place Search – REST – Site Kit](https://developer.huawei.com/consumer/jp/doc/HMSCore-Guides/web-api-place-search-0000001077969370)
  - [Direction API – References](https://developer.huawei.com/consumer/en/doc/HMSCore-References/direction-api-0000001050155308)
- **无法确认**：是否存在名为 Place Search / Nearby Search / Geocoding / Route Planning 的 Map Kit REST 服务及其确切接口名、是否覆盖驾车/步行/公交路径规划。`待验证`。

### A.4 中国大陆以外 / 非华为设备可用性；AGC 项目与 App 注册是否强制

- `待验证`（无任何官方正文可读）。

### A.5 鉴权模型（API Key / OAuth / Client ID）、签名或包名绑定、能否服务端调用

- `待验证`。

### A.6 配额、计费、是否免费

- `待验证`。未能访问任何华为官方定价/配额页面正文。

### A.7 个人开发者能否获取访问权限、审核流程

- `待验证`。

### A.8 与开源自托管部署相关的许可限制

- `待验证`。未能在本会话读到 HMS Core / Map Kit 的官方服务条款或许可条款正文。

---

## Part B — 开源渲染组件与开放数据底图

### B.1 渲染库

#### B.1.1 MapLibre GL JS

1. **当前稳定版本：6.13.0**。依据：npm 包元数据 `version` 字段 —— [cdn.jsdelivr.net/npm/maplibre-gl/package.json](https://cdn.jsdelivr.net/npm/maplibre-gl/package.json)、[unpkg.com/maplibre-gl@6.13.0/package.json](https://unpkg.com/maplibre-gl@6.13.0/package.json)。**发布具体日期：`待验证`**（本会话无法访问 GitHub Releases 与 `registry.npmjs.org` 的 `time` 字段）。
2. **许可：BSD-3-Clause**（精确 SPDX 名，来自官方包元数据 `"license": "BSD-3-Clause"`）：[unpkg.com/maplibre-gl@6.13.0/package.json](https://unpkg.com/maplibre-gl@6.13.0/package.json)；库定位描述为 “BSD licensed community fork of mapbox-gl”，见同文件 `description`。官方项目页：[maplibre.org](https://maplibre.org/)。
3. **仅渲染器（不含任何地图数据）——可以确认**。官方将其定义为「在网站上发布地图的开源 TypeScript 库……依靠 GPU 加速的矢量瓦片渲染」，地图数据在官方首页示例中注明来自 Natural Earth（即由使用方提供）：[maplibre.org](https://maplibre.org/)。使用方必须自行提供 style/瓦片源，官方示例见 [Add a vector tile source](https://maplibre.org/maplibre-gl-js/docs/examples/add-a-vector-tile-source/) 与 [Style Specifications](https://maplibre.org/maplibre-gl-js/docs/style-spec/)；样式定义在官方规范中：「A MapLibre style is a document that defines the visual appearance of a map: what data to draw, the order to draw it in, and how to style the data」，[maplibre.org](https://maplibre.org/)。
4. **维护方**：MapLibre Organization（官方组织页）：[maplibre.org/about](https://maplibre.org/about/)——“The MapLibre Organization develops free and open-source libraries and tools for mapping”。**是否隶属 Linux Foundation：`待验证`**（`/about` 页未出现该表述，仅指向 Charter 文档）。**最近发布日期：`待验证`**。
5. **官方 React / Next.js（SSR）指引：`待验证`**（官方 docs 下无 `/guides/getting-started/` 页面，返回 404）。
6. **归属信息**：官方提供 `AttributionControl` 类，用于展示版权/许可声明（[AttributionControl API](https://maplibre.org/maplibre-gl-js/docs/API/classes/AttributionControl/)）；具体归属文本由数据/style 提供方决定（见 B.4）。

#### B.1.2 Leaflet

1. **当前稳定版本：1.9.4**。依据：官方发布的 npm 包元数据 `"version": "1.9.4"`，[cdn.jsdelivr.net/npm/leaflet/package.json](https://cdn.jsdelivr.net/npm/leaflet/package.json) 与 [unpkg.com/leaflet@1.9.4/package.json](https://unpkg.com/leaflet@1.9.4/package.json)；包内 `homepage` 指向 [leafletjs.com](https://leafletjs.com/)。**发布日期与「最近发布日期」：`待验证`**（`leafletjs.com` 在本会话不可达）。
2. **许可：BSD-2-Clause**（官方包元数据 `"license": "BSD-2-Clause"`）：[unpkg.com/leaflet@1.9.4/package.json](https://unpkg.com/leaflet@1.9.4/package.json)。
3. **仅渲染器：`待验证`**（无法读取 leafletjs.com 的 TileLayer 文档）。可佐证的间接官方证据：第三方官方文档明确把 Leaflet 归为「image-based map renderers」，需要外部瓦片源 —— [Stadia Maps 官方文档](https://docs.stadiamaps.com/attribution/) 与 [MapTiler 官方文档（Leaflet 章节）](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md) 均按「需要自行提供数据源」描述 Leaflet。
4. **维护方**：`待验证`（无法访问 leafletjs.com；未在本会话确认官方表述）。
5. **官方 React / SSR 指引：`待验证`**。

#### B.1.3 OpenLayers

1. **当前稳定版本：10.11.0**，发布日 `待验证`。依据（官方站）：[openlayers.org](https://openlayers.org/) 首页 “**OpenLayers v10.11.0 is here!**”，API 链接标注 `v10.11.0 (latest)`。
2. **许可：2-clause BSD（BSD-2-Clause）**。官方原文：「It is completely free, Open Source JavaScript, released under the 2-clause BSD License (also known as the FreeBSD)」，[openlayers.org](https://openlayers.org/)；页脚「Code licensed under the 2-Clause BSD. All documentation CC BY 3.0.」——[openlayers.org](https://openlayers.org/)。包元数据一致：`"license": "BSD-2-Clause"`，[unpkg.com/ol/package.json](https://unpkg.com/ol/package.json)（同名包 `ol` 当前 `10.11.0`，与官方首页一致）。
3. **仅渲染器——可以确认**。官方原文：「It can display map tiles, vector data and markers **loaded from any source**」；「Pull tiles from OSM, Bing, MapBox, Stadia Maps, and any other XYZ source you can find」，[openlayers.org](https://openlayers.org/)。即数据/瓦片必须由使用方提供。
4. **维护方 / 最近发布日期：`待验证`**（官方首页未表述治理主体；赞助方为 Pozi / Yeymaps / Chunkbase）。
5. **官方 React / SSR 指引：`待验证`**。

### B.2 OpenStreetMap Foundation 瓦片服务（`tile.openstreetmap.org`）

- **Tile Usage Policy 全文：`待验证`。** 官方页面 [operations.osmfoundation.org/policies/tiles/](https://operations.osmfoundation.org/policies/tiles/) 在本会话**网络不可达**（`fetch failed`），因此**无法引用其原文**：禁止事项（批量下载 / 重度使用 / 在产品或 App 中使用）、归属文本的准确措辞、以及「应当改用自建瓦片服务或第三方供应商」的官方要求，全部 `待验证`。
- 归属要求与确切措辞：`待验证`。
- 政策中的技术要求（有效 User-Agent / Referer、缓存规则、最大缩放层级等）：`待验证`。

### B.3 OpenStreetMap 数据许可（ODbL）

- **归属（Attribution Guidelines）原文：`待验证`。** 官方页面 [osmfoundation.org/wiki/Licence/Attribution_Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) 与 [osmfoundation.org/wiki/Attribution_Policy](https://osmfoundation.org/wiki/Attribution_Policy)、[openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) 在本会话**均不可达**。
- **「Derivative Database vs Produced Work」的官方定义与 share-alike 义务范围：`待验证`。**
- 可确认的**间接**官方证据（来自可访问的第三方官方文档，非 OSMF 一手表述，不作为 OSMF 政策依据）：
  - Protomaps 官方称其底图是「distributed as an Open Database License **Produced Work** (OpenStreetMap attribution required)」——[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。
  - MapTiler 官方要求的归属文本为 `© MapTiler` + `© OpenStreetMap contributors`，链接指向 [openstreetmap.org/copyright](https://openstreetmap.org/copyright)——[docs.maptiler.com 归属指南](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md)。
  - Stadia Maps 官方要求的归属中含 `© OpenStreetMap`，链接 [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)——[docs.stadiamaps.com/attribution](https://docs.stadiamaps.com/attribution/)。
- **结论：ODbL 的 share-alike 具体义务文本，本报告不给出，标记 `待验证`。**

### B.4 Wikimedia maps（`maps.wikimedia.org`）第三方使用政策

- **`待验证`。** 官方政策页 [foundation.wikimedia.org/wiki/Policy:Maps_Terms_of_Use](https://foundation.wikimedia.org/wiki/Policy:Maps_Terms_of_Use) 在本会话**不可达**（`foundation.wikimedia.org`、`mediawiki.org`、`wikitech.wikimedia.org` 均 `fetch failed`）；`wikimediafoundation.org` 主站可访问，但其 `/wiki/Terms_of_Use` 会跨域重定向到不可达的 `foundation.wikimedia.org`，无法落地。
- 因此：**是否允许外部 App 使用、官方原文表述、Referer/速率限制等，全部 `待验证`**，不做推断。

### B.5 可合法用于 App 的托管 / 可自托管替代方案

#### B.5.1 OpenFreeMap（官方：[openfreemap.org](https://openfreemap.org/)）

1. 定价 / 条款页：[openfreemap.org](https://openfreemap.org/)（无独立 pricing 页，免费声明写在首页）、[Terms of Service](https://openfreemap.org/tos/)、[Privacy Policy](https://openfreemap.org/privacy/)。
2. **免费额度**：公共实例「completely free: there are no limits on the number of map views or requests」；**商业使用明确允许**：「Is commercial usage allowed? Yes.」——[openfreemap.org](https://openfreemap.org/)。无 SLA / 无个性化支持（官方原文：不提供 SLA 保证）。
3. **是否需 Key**：「There's no registration, no user database, no API keys, and no cookies.」——[openfreemap.org](https://openfreemap.org/)。自托管路径：提供每周全星球下载（Btrfs / MBTiles）与自托管部署说明——[openfreemap.org/quick_start](https://openfreemap.org/quick_start/)。
4. **归属要求（精确）**：`OpenFreeMap © OpenMapTiles Data from OpenStreetMap`（带链接：`https://openfreemap.org`、`https://www.openmaptiles.org/`、`https://www.openstreetmap.org/copyright`）。官方原文：「Attribution is required. If you are using MapLibre, they are automatically added, you have nothing to do.」并注明「You do not need to display the OpenFreeMap part, but it is nice if you do.」——[openfreemap.org](https://openfreemap.org/)。
5. **数据许可**：项目许可 MIT；地图数据来自 OpenStreetMap；官方页脚「[OpenFreeMap](https://openfreemap.org) [© OpenMapTiles](https://www.openmaptiles.org/) Data from [OpenStreetMap](https://www.openstreetmap.org/copyright)」；地图 schema 为未修改的 OpenMapTiles——[openfreemap.org](https://openfreemap.org/)。**OpenMapTiles schema 自身的许可：`待验证`**（未从官方页确认）。
6. **中国大陆可用性：`待验证`**（官方页未提及）。
7. **官方接入方式（精确）**：style JSON `https://tiles.openfreemap.org/styles/liberty`（另有 bright / positron / dark / fiord / 3D），MapLibre 初始化代码见 [openfreemap.org/quick_start](https://openfreemap.org/quick_start/)；同页给出 Leaflet（经 maplibre-gl-leaflet）与 OpenLayers（经 ol-mapbox-style）的官方接入示例。

#### B.5.2 Protomaps（官方：[protomaps.com](https://protomaps.com/)、[docs.protomaps.com](https://docs.protomaps.com/)）

1. 定价/托管 API 说明：[protomaps.com/api](https://protomaps.com/api)（首页亦说明）；下载说明：[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。
2. **免费额度**：两种路径。(a) **自托管**——整颗星球 PMTiles 文件**免费下载**（v4 daily build，约 120 GB，zoom 0–15），「Download the planet for free, or extract any part using the CLI」——[protomaps.com](https://protomaps.com/)、[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。(b) **托管 API**——「Noncommercial use is free; for commercial use, become a GitHub Sponsor」——[protomaps.com](https://protomaps.com/)。
3. **是否需 Key**：自托管**不需要**账号/Key（就是一个静态文件 + HTTP Range 请求，官方：「it's just a file, no server setup required」）——[protomaps.com](https://protomaps.com/)；托管 API 需遵循其非商业/赞助条款（具体鉴权形式 `待验证`）。
4. **归属要求（精确）**：官方表述为底图「distributed as an Open Database License **Produced Work** (**OpenStreetMap attribution required**)」——[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。**逐字归属字符串：`待验证`**。
5. **数据许可**：官方页脚「An open source mapping system released under the **BSD and ODbL** licenses.」——[docs.protomaps.com/guide/getting-started](https://docs.protomaps.com/guide/getting-started)；底图为 ODbL Produced Work，数据源 OpenStreetMap——[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。
6. **中国大陆可用性：`待验证`**。另注：官方明确「URLs may change and hotlinking to these downloads are discouraged. Instead, you should copy the tileset to your own Cloud Storage」——[docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)。
7. **官方接入方式**：PMTiles + MapLibre 插件（[docs.protomaps.com/pmtiles/maplibre](https://docs.protomaps.com/pmtiles/maplibre)）；官方亦提供 Leaflet / OpenLayers 集成页（[pmtiles/leaflet](https://docs.protomaps.com/pmtiles/leaflet)、[pmtiles/openlayers](https://docs.protomaps.com/pmtiles/openlayers)）。CLI：`pmtiles extract <planet> <out> --bbox=...`，见 [docs.protomaps.com/guide/getting-started](https://docs.protomaps.com/guide/getting-started)。

#### B.5.3 Stadia Maps（官方：[stadiamaps.com/pricing](https://stadiamaps.com/pricing/)、[docs.stadiamaps.com](https://docs.stadiamaps.com/)）

1. 定价页：[stadiamaps.com/pricing](https://stadiamaps.com/pricing/)；归属页：[docs.stadiamaps.com/attribution](https://docs.stadiamaps.com/attribution/)；限额页：[docs.stadiamaps.com/limits](https://docs.stadiamaps.com/limits/)；鉴权页：[docs.stadiamaps.com/authentication](https://docs.stadiamaps.com/authentication/)。
2. **免费额度**：Free 计划 `$0/月，200,000 credits/月`，**不允许商业使用**（官方定价卡原文 “Commercial use not allowed”），仅含 standard basemaps 与 basic APIs；付费档 Starter `$20/月，1,000,000 credits`、Standard `$80/月，7,500,000 credits`、Professional `$250/月，25,000,000 credits`，均标注 “Commercial use allowed” —— [stadiamaps.com/pricing](https://stadiamaps.com/pricing/)。免费档适用范围官方原文：「Our free tier is available for development, evaluation, and non-commercial use (including academic use). Other uses require a paid subscription.」——[docs.stadiamaps.com/limits](https://docs.stadiamaps.com/limits)。新账号附 14 天 Professional 试用、无需信用卡——[stadiamaps.com/pricing](https://stadiamaps.com/pricing/)。
3. **是否需 Key**：**分场景**（官方鉴权表）：本地 `localhost` 开发**无需**鉴权；生产网站推荐 **domain-based authentication**（校验浏览器自动发送的 `Origin` / `Referer`，无需 Key）；移动端 / **服务端应用** / 桌面端 / 内网网站需 **API key**——[docs.stadiamaps.com/authentication](https://docs.stadiamaps.com/authentication/)。Key 可放 query string（`api_key=...`）或 `Authorization: Stadia-Auth <KEY>` 头——同页。
4. **归属要求（精确）**：地图（多数样式）必须显示 `© Stadia Maps © OpenMapTiles © OpenStreetMap`，并尽可能保留链接：
   `&copy; <a href="https://stadiamaps.com/attribution/">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>`；
   Stamen 样式需追加 `© Stamen Design`（Stamen Watercolor 不需要 OpenMapTiles）；卫星影像需追加 `© CNES, Distribution Airbus DS, © Airbus DS, © PlanetObserver (Contains Copernicus Data)`；含路况数据的产品需使用其规定的 TomTom 声明原文——[docs.stadiamaps.com/attribution](https://docs.stadiamaps.com/attribution/)。
5. **数据许可**：官方要求保留自动生成的归属或替换为「conveys the same information」的等价展示，依据其 [Terms of Service](https://stadiamaps.com/terms-of-service/)——[docs.stadiamaps.com/attribution](https://docs.stadiamaps.com/attribution/)。底层数据许可逐项声明为 OpenStreetMap / OpenMapTiles 等（同上）。
6. **中国大陆可用性：`待验证`**（官方页未提及）。
7. **官方接入方式**：MapLibre GL JS、Leaflet、OpenLayers 的官方快速开始均有专页（[tutorials 索引](https://docs.stadiamaps.com/themes/) 列出 “Quickstart: MapLibre GL JS / Leaflet JS / OpenLayers / React Leaflet”）。**注意（官方明确禁止项）**：「proxying and bulk downloading/caching (with few exceptions) are prohibited by our general terms of service」——[docs.stadiamaps.com/limits](https://docs.stadiamaps.com/limits)。

#### B.5.4 MapTiler（官方：[maptiler.com](https://www.maptiler.com/)、[docs.maptiler.com](https://docs.maptiler.com/)）

1. 定价页：[maptiler.com/cloud/pricing](https://www.maptiler.com/cloud/pricing/)；归属指南（含 `.md` 纯文本版）：[docs.maptiler.com/guides/map-design/attribution/add-attribution.md](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md)；条款：[maptiler.com/terms](https://www.maptiler.com/terms/)。
2. **免费额度**：Free `$0`，官方原文「Suitable for testing, PoC, prototyping, personal, or non-commercial use. No credit card needed」，含 Vector & XYZ raster tiles，但地图上必须有 **MapTiler logo**；付费档 Flex `$30/月`，Custom 为预付费合约——[maptiler.com/cloud/pricing](https://www.maptiler.com/cloud/pricing/)。
3. **是否需 Key**：**是**（Cloud 账号 + API key；`START FOR FREE` 指向 [cloud.maptiler.com](https://cloud.maptiler.com/)）——[maptiler.com/cloud/pricing](https://www.maptiler.com/cloud/pricing/)。自托管另有 on-prem 产品线（[maptiler.com/server](https://www.maptiler.com/server/)）。
4. **归属要求（精确）**：文字归属（必须出现在每张地图上）：`© MapTiler` + `© OpenStreetMap contributors`，链接分别指向 `https://maptiler.com/copyright` 与 `https://openstreetmap.org/copyright`；**Free 档额外必须**显示 MapTiler logo（链接 `https://www.maptiler.com`，logo 资源 `https://api.maptiler.com/resources/logo.svg`）——[docs.maptiler.com 归属指南](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md)。官方 SDK / MapLibre / Leaflet / OpenLayers 默认自动生成归属；OpenLayers 需配置为展开显示（`collapsible: false`）——同页。
5. **数据许可**：归属义务来源指向 [MapTiler Terms and Conditions #MapDataAttribution](https://www.maptiler.com/terms/#MapDataAttribution)；底层数据源为 OpenStreetMap——[docs.maptiler.com 归属指南](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md)。
6. **中国大陆可用性：`待验证`**（官方页未提及）。
7. **官方接入方式**：Cloud API 文档 [docs.maptiler.com/cloud/api](https://docs.maptiler.com/cloud/api/)；官方 JS SDK [docs.maptiler.com/sdk-js](https://docs.maptiler.com/sdk-js/)；另提供 Cesium / Leaflet / OpenLayers / MapLibre 的 attribution 示例（同上归属指南）。

#### B.5.5 Thunderforest

- **`待验证`（整体）**：`www.thunderforest.com` 在本会话网络不可达，无法核验其定价页（[thunderforest.com/pricing/](https://www.thunderforest.com/pricing/)）、免费额度、Key 要求与归属文本。不做任何推断。

#### B.5.6 MapLibre 官方示例对免费 style 提供方的列举

- `待验证`。官方示例总览页 [maplibre.org/maplibre-gl-js/docs/examples/](https://maplibre.org/maplibre-gl-js/docs/examples/) 可访问，但只列示例标题，**未给出「免费样式提供方」清单**；本会话无法确认存在此类官方列表页。

### B.6 Wikidata / Wikipedia API 与许可

- **全部 `待验证`。** `www.wikidata.org`、`www.mediawiki.org`、`api.wikimedia.org`、`en.wikipedia.org`、`foundation.wikimedia.org` 在本会话**均不可达**（`fetch failed`）。
- 因此以下均无法从官方页面确认：Wikidata REST API 基址与文档 URL、Wikidata 数据许可是否为 CC0、Wikipedia 正文许可（CC BY-SA 版本）与归属要求、官方 API 速率限制与 User-Agent 政策（[foundation.wikimedia.org/wiki/Policy:User-Agent_policy](https://foundation.wikimedia.org/wiki/Policy:User-Agent_policy)、[mediawiki.org/wiki/API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette)）。
- 可确认的只有 **wikimediafoundation.org 主站可访问**这一事实（[wikimediafoundation.org](https://wikimediafoundation.org/)），不构成对上述任何许可/API 事实的核验。

---

## 汇总表

| 选项 | 类型(渲染/数据/服务) | 许可 | 是否需Key | 免费额度 | 可否用于公开部署 | 依据URL |
|---|---|---|---|---|---|---|
| MapLibre GL JS | 渲染 | BSD-3-Clause | 否（库本身） | 库免费 | 可以（但须自备瓦片源） | [unpkg package.json](https://unpkg.com/maplibre-gl@6.13.0/package.json)、[maplibre.org](https://maplibre.org/) |
| Leaflet | 渲染 | BSD-2-Clause | 否（库本身） | 库免费 | `待验证`（瓦片源许可另计） | [unpkg package.json](https://unpkg.com/leaflet@1.9.4/package.json) |
| OpenLayers | 渲染 | BSD-2-Clause（文档 CC BY 3.0） | 否（库本身） | 库免费 | 可以（须自备 XYZ/瓦片源） | [openlayers.org](https://openlayers.org/) |
| OSMF 官方瓦片 `tile.openstreetmap.org` | 数据/服务 | 数据 ODbL（政策文本 `待验证`） | 否 | `待验证` | `待验证`（Tile Usage Policy 不可读，不得据本报告判断） | [operations.osmfoundation.org/policies/tiles/](https://operations.osmfoundation.org/policies/tiles/) |
| OSM 数据（ODbL） | 数据 | ODbL 1.0（归属/ share-alike 细节 `待验证`） | 否 | 数据免费 | `待验证`（衍生库义务未核验） | [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) |
| `maps.wikimedia.org` | 数据/服务 | `待验证` | `待验证` | `待验证` | `待验证`（第三方使用政策不可读） | [foundation.wikimedia.org/wiki/Policy:Maps_Terms_of_Use](https://foundation.wikimedia.org/wiki/Policy:Maps_Terms_of_Use) |
| OpenFreeMap | 数据/服务（可自托管） | 项目 MIT；数据 OSM / OpenMapTiles schema（schema 许可 `待验证`） | 否（明确无 API key） | 公共实例无请求/浏览上限，商业可用 | 可以 | [openfreemap.org](https://openfreemap.org/)、[quick_start](https://openfreemap.org/quick_start/) |
| Protomaps | 数据（文件，可自托管）+ 托管服务 | BSD + ODbL（底图为 ODbL Produced Work） | 自托管否；托管 API 商业用途需赞助 | 全星球 PMTiles 免费下载；托管 API 非商业免费 | 可以（官方鼓励自建存储） | [docs.protomaps.com/basemaps/downloads](https://docs.protomaps.com/basemaps/downloads)、[protomaps.com](https://protomaps.com/) |
| Stadia Maps | 服务（瓦片/地理编码/路径） | 依其 ToS；数据含 OSM/OpenMapTiles | 浏览器可用域名鉴权；服务端/移动端需 API key | Free $0 / 200,000 credits/月，**禁止商业使用**；付费档起 $20/月 | 免费档仅限开发/评估/非商业；商业需付费 | [stadiamaps.com/pricing](https://stadiamaps.com/pricing/)、[docs/limits](https://docs.stadiamaps.com/limits/)、[docs/attribution](https://docs.stadiamaps.com/attribution/) |
| MapTiler | 服务（瓦片/静态图/搜索） | 依其 Terms #MapDataAttribution；数据含 OSM | 是（Cloud 账号 + API key） | Free $0，测试/PoC/个人/非商业，须显示 MapTiler logo | 非商业可以；商业需付费档 | [maptiler.com/cloud/pricing](https://www.maptiler.com/cloud/pricing/)、[归属指南](https://docs.maptiler.com/guides/map-design/attribution/add-attribution.md) |
| Thunderforest | 服务 | `待验证` | `待验证` | `待验证` | `待验证` | [thunderforest.com/pricing/](https://www.thunderforest.com/pricing/)（不可达） |
| 华为 Map Kit / Petal Maps | 服务（移动 SDK / REST） | `待验证` | `待验证` | `待验证` | `待验证` | [Map Kit 简介](https://developer.huawei.com/consumer/en/doc/HMSCore-Guides/android-sdk-introduction-0000001061991291)（正文不可读） |
| Wikidata / Wikipedia API | 数据/服务 | `待验证` | `待验证` | `待验证` | `待验证` | [wikidata.org/wiki/Wikidata:REST_API](https://www.wikidata.org/wiki/Wikidata:REST_API)（不可达） |

---

## 未能确认的事项

以下每一项均为 `待验证`，并列出「用什么可以确认」。**注意区分两类原因**：(甲) 官方页面存在但为 SPA 无正文；(乙) 域名在本会话网络层不可达。

| # | 未能确认的事项 | 原因 | 用什么可以确认 |
|---|---|---|---|
| 1 | 华为 Map Kit 的官方产品名与平台入口、Map Kit 与 Petal Maps 开发者平台是否同一产品 | 甲（developer.huawei.com 全站 SPA） | 用可执行 JS 的浏览器打开 [Map Kit 简介（EN）](https://developer.huawei.com/consumer/en/doc/HMSCore-Guides/android-sdk-introduction-0000001061991291) 与 [map-petalmaps](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/map-petalmaps?docScope=all) |
| 2 | Map Kit SDK 支持平台矩阵（HarmonyOS / Android / iOS / Web / Flutter / React Native） | 甲 | 打开 Map Kit 文档中心「SDK 支持平台」或各语言 Getting Started 索引页（如 [Android](https://developer.huawei.com/consumer/en/doc/HMSCore-Guides/android-sdk-introduction-0000001061991291)、[JavaScript](https://developer.huawei.com/consumer/pt/doc/HMSCore-Guides/javascript-getting-started-0000001080092813)），确认是否存在且未废弃 |
| 3 | 是否存在可用于浏览器 React/Next.js 的 Web/JS 地图 SDK（以及 JS SDK 是否已废弃） | 甲 | 打开 [JavaScript Service Introduction](https://developer.huawei.com/consumer/pt/doc/HMSCore-Guides/javascript-api-introduction-0000001050164063)，核对其状态标注与脚本引用方式（`HWMapJsSDK`）；并查 Map Kit 文档中心的版本变更/废弃清单 |
| 4 | 服务端 REST API：关键字搜索 / 周边搜索 / 地理编码 / 路径规划（驾车、步行、公交）是否存在于 Map Kit（还是仅 Site Kit 有） | 甲 | 打开 [REST Data Models](https://developer.huawei.com/consumer/en/doc/HMSCore-References/input-params-0000001050163383)、[Direction API](https://developer.huawei.com/consumer/en/doc/HMSCore-References/direction-api-0000001050155308)、[Site Kit Place Search](https://developer.huawei.com/consumer/en/doc/HMS-References/hms-site-placesearch) |
| 5 | API 在中国大陆以外 / 非华为设备是否可用；AGC 项目与应用注册是否强制 | 甲 | 打开 Map Kit「Getting Started / Configuring AppGallery Connect」页与 FAQ 页（[FAQ](https://developer.huawei.com/consumer/en/doc/HMSCore-Guides/faq-0000001050166999)） |
| 6 | 鉴权模型（API key / OAuth / Client ID）、包名或签名绑定、可否服务端调用 | 甲 | 打开 Map Kit 鉴权/申请流程页与 Site Kit Web API 鉴权页 |
| 7 | 配额、计费、是否免费 | 甲 | 打开华为开发者联盟 Map Kit 的「配额/计费」官方页（`developer.huawei.com` 价格或配额表） |
| 8 | 个人开发者能否获取权限、审核流程 | 甲 | 打开华为开发者联盟账号类型与资质要求官方页 |
| 9 | 华为相关许可对开源自托管部署的限制 | 甲 | 打开 HMS Core / Map Kit 官方服务条款（Terms of Service）页 |
| 10 | OSMF Tile Usage Policy 全文：禁止事项、精确归属措辞、「应改用自建/第三方」的要求、技术要求 | 乙（operations.osmfoundation.org 不可达） | 从可达网络打开 [operations.osmfoundation.org/policies/tiles/](https://operations.osmfoundation.org/policies/tiles/) 并逐条摘录 |
| 11 | ODbL 归属精确文本、Derivative Database vs Produced Work 定义与 share-alike 义务 | 乙 | 打开 [osmfoundation.org/wiki/Licence/Attribution_Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) 与 [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) |
| 12 | Wikimedia maps 是否允许第三方外部 App 使用及其官方原文 | 乙（foundation.wikimedia.org / mediawiki.org 不可达） | 打开 [Policy:Maps_Terms_of_Use](https://foundation.wikimedia.org/wiki/Policy:Maps_Terms_of_Use)、[mediawiki.org/wiki/Maps](https://www.mediawiki.org/wiki/Maps)、[wikitech.wikimedia.org/wiki/Maps](https://wikitech.wikimedia.org/wiki/Maps) |
| 13 | Wikidata REST API 基址/文档、CC0 许可、Wikipedia 正文许可与归属、官方 User-Agent 政策 | 乙（wikidata.org / mediawiki.org / wikipedia.org 不可达） | 打开 [Wikidata:REST_API](https://www.wikidata.org/wiki/Wikidata:REST_API)、[Wikidata:Data access](https://www.wikidata.org/wiki/Wikidata:Data_access)、[Policy:User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:User-Agent_policy)、[API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette) |
| 14 | Thunderforest 定价、免费额度、Key 要求、归属文本 | 乙（thunderforest.com 不可达） | 打开 [thunderforest.com/pricing/](https://www.thunderforest.com/pricing/) 与其官方 API/attribution 文档 |
| 15 | MapLibre / Leaflet / OpenLayers 的**发布具体日期**与「最近发布日期」 | 甲/乙（GitHub Releases 与 registry.npmjs.org 不可达） | 打开各项目 GitHub Releases 页或 `npm view <pkg> time` |
| 16 | Leaflet 的维护方治理表述、Leaflet/MapLibre/OpenLayers 的官方 React/SSR 指引 | 乙（leafletjs.com 不可达）/ 官方无对应页 | 打开 [leafletjs.com](https://leafletjs.com/) 与其下载/治理页；查各库官方文档的框架集成章节 |
| 17 | MapLibre Organization 是否隶属 Linux Foundation | 甲（`/about` 未表述） | 打开 [MapLibre Charter](https://github.com/maplibre/maplibre/blob/main/CHARTER.md) 与 Linux Foundation 官方项目列表页 |
| 18 | OpenMapTiles schema 自身许可（影响 OpenFreeMap 归属中 `© OpenMapTiles` 的义务来源） | 甲 | 打开 [openmaptiles.org](https://www.openmaptiles.org/) 官方许可页 |
| 19 | Protomaps 托管 API 的鉴权形式与逐字归属字符串 | 甲（`docs.protomaps.com/api` 404） | 打开 [protomaps.com/api](https://protomaps.com/api) |
| 20 | 各托管服务（OpenFreeMap / Protomaps / Stadia / MapTiler / Thunderforest）在中国大陆的可用性 | 官方页均未提及 | 只能实测或从服务商官方公告确认；官方未声明前保持 `待验证` |

### 另需记录的方法学限制（供父 Agent 决策）

1. **本会话无法访问以下官方域名**（网络层 `fetch failed`）：`operations.osmfoundation.org`、`www.openstreetmap.org`、`openstreetmap.org`、`wiki.openstreetmap.org`、`osmfoundation.org`、`leafletjs.com`、`registry.npmjs.org`、`data.jsdelivr.com`、`foundation.wikimedia.org`、`www.mediawiki.org`、`www.wikidata.org`、`api.wikimedia.org`、`en.wikipedia.org`、`www.thunderforest.com`、`www.agconnect.cn`（DNS 解析失败）。这直接导致 Part B 的 2、3、6、7 项与 Part A 全项无法核验。
2. **本会话无法执行 shell 命令**（DSH `workspace-write` 沙箱在本机 ACL 授权被系统拒绝：`SetNamedSecurityInfoW failed (Win32 5): grantWrite`），因此不能通过 `curl` / `Invoke-WebRequest` / `npm view` 绕过抓取工具的限制。
3. 本会话为受限子代理（depth 1，`maxDepth 1`），**无法再派生下级研究子代理**并行核验；所有核验均由单一上下文顺序完成，故对 SPA 站点只能确认「页面存在」而无法读取正文。
4. 华为文档站（`developer.huawei.com` / `developer.harmonyos.com` / `device.harmonyos.com`）返回的 HTTP 200 页面正文仅为占位符（`Document` / `文档中心` / `Документы` / `document`），属前端渲染 SPA；对本报告而言等同于不可核验。
