# 高德 / 百度 地图开放平台官方文档核验报告

- 核验方式：仅读取厂商官方域名页面（`lbs.amap.com`、`console.amap.com`、`lbsyun.baidu.com`、`lbs.baidu.com`）。
- 说明：`lbsyun.baidu.com` 现 302 跳转到 `lbs.baidu.com`（同一官方 LBS 平台域名），下文百度引用均落在 `lbs.baidu.com`。
- 未能在官方页面确认的内容一律写 `待验证`，不做推断。
- 页面日期按官网原样抄录（官网当前显示的年份即为下述值）。
- 本报告不含任何 Key，也未进行任何注册/登录/购买操作。

---

## 一、高德地图（Amap / 高德开放平台）

### 1. Web 地图展示（JS SDK）

- 产品名：**地图 JS API 2.0**，官方描述为"高德开放平台免费提供的第四代 Web 地图渲染引擎，以 WebGL 为主要绘图手段"。页面：https://lbs.amap.com/api/javascript-api-v2/summary （最后更新时间：2025年01月16日）
- 当前主版本：**2.0**；老版本 v1.4 仍单独存在文档入口 https://lbs.amap.com/api/javascript-api/summary
- 加载方式（两种）：JS API Loader（推荐）或 `<script>` 标签。Loader 脚本地址为 `https://webapi.amap.com/loader.js`，调用形如 `AMapLoader.load({ key, version: "2.0", plugins: [...], AMapUI: {...} })`；官方注明 `version` **缺省时默认为 1.4.15**，故必须显式传 `"2.0"`。页面：https://lbs.amap.com/api/javascript-api-v2/guide/abc/load （最后更新时间：2023年12月18日）
- 同一页面硬性限制原文："为避免地图数据协议和前端资源不匹配导致页面运行报错，**只允许在线加载 JS API，禁止进行本地转存、与其它代码混合打包等用法**。"（同上 URL）
- 浏览器环境：概述页称"兼容 IE10 及以上的所有浏览器环境"（summary 页）；Loader 页称"支持 IE9 及以上的浏览器"（load 页）。两页口径不一致，按页分别引用。
- **securityJsCode 强制要求**：官方原文"你在 2021年12月02日 以后申请的 key 需要配合你的安全密钥一起使用"。页面：https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode （最后更新时间：2025年06月18日）；同一提示亦见 https://lbs.amap.com/api/javascript-api-v2/prerequisites （最后更新时间：2024年04月09日）
- securityJsCode 两种配置方式（官方同页）：① 代理服务器转发（官方"强烈建议使用（安全）"），Nginx 中把 `/_AMapService/` 前缀反代到 `https://restapi.amap.com/` 并附加 `jscode=你的安全密钥`，自定义地图另需反代 `https://webapi.amap.com/v4/map/styles`；② 明文方式 `window._AMapSecurityConfig = { securityJsCode: "..." }`（官方定位为"便捷开发"用途）。前缀 `_AMapService` 不可省略或修改，且必须在 JS API 脚本加载前设置。（jscode 页）
- **域名白名单**：`待验证`。本次可渲染的官方页面（summary / prerequisites / jscode / load）均未出现 JS API Key 的域名白名单条款；该配置项在控制台存在，但未找到公开可读的官方说明页。

### 2. 地点检索

- 存在**两套并行**的搜索服务，均在"高级 API 文档"目录下：
  - **搜索POI（v3）**：关键字搜索端点 `https://restapi.amap.com/v3/place/text`。页面：https://lbs.amap.com/api/webservice/guide/api-advanced/search （最后更新时间：2026年07月15日）
  - **搜索POI 2.0（v5）**：关键字搜索端点 `https://restapi.amap.com/v5/place/text`。页面：https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch （最后更新时间：2026年07月15日）
- 四种筛选机制（官方原话）：关键字搜索、周边搜索、多边形搜索、ID 查询（两个页面均如此表述）。
- 硬性限制（两页均载明）："目前搜索是不支持返回全量数据的，同请求参数翻页查询最多支持获取 **200 条**数据"。
- `city` 参数建议用 `adcode` 而非 `citycode`：官方原文"citycode 仅能精确到城市，而 adcode 却能够精确到区县……强烈建议您使用 adcode"（search 页）。
- 周边搜索 / 多边形搜索 / POI 详情（ID 查询）在 v5 下的**确切路径**：`待验证`。文档页在本报告抓取时于"请求参数"表格处被截断，仅确认了 `/v5/place/text` 与 `/v3/place/text`。输入提示文档入口存在（https://lbs.amap.com/api/webservice/guide/api-advanced/inputtips ），其确切路径与版本同属 `待验证`。

### 3. 地理编码 / 逆地理编码

- 地理编码端点：`https://restapi.amap.com/v3/geocode/geo`（GET）。页面：https://lbs.amap.com/api/webservice/guide/api/georegeo （最后更新时间：2026年02月02日）
- 逆地理编码端点：`待验证`（同页被截断，未读到该小节的服务地址表；同页存在"逆地理编码"章节）。
- 官方能力描述："地理编码：将详细的结构化地址转换为**高德经纬度坐标**"；"逆地理编码：将经纬度转换为详细结构化的地址，且返回附近周边的 POI、AOI 信息"。（同上 URL）
- 官方限制原文："暂时不支持返回台湾省的详细地址信息。"（同上 URL）

### 4. 路线规划

- **路径规划 2.0**（官方称支持"驾车、公交、步行、骑行、电动车路线规划"）：驾车端点已确认 `https://restapi.amap.com/v5/direction/driving`（GET，参数过长时需 POST）。页面：https://lbs.amap.com/api/webservice/guide/api/newroute （最后更新时间：2026年06月17日）
- 步行 / 公交 / 骑行 / 电动车 在 v5 下的确切路径：`待验证`（同页被截断）。
- v3 版路径规划文档仍单独存在：https://lbs.amap.com/api/webservice/guide/api/direction
- "高级路径规划"独立成篇：https://lbs.amap.com/api/webservice/guide/api-advanced/advanced-path （内容未读取，其能力与资质要求 `待验证`）。
- 注意区分：**路线规划 ≠ 实时路况数据**。路径规划接口在算路时可结合路况（见第 5 项），但不等于向开发者开放实时路况查询数据。

### 5. 实时路况（traffic）

- 服务名：**交通态势查询**，端点（指定线路）`https://restapi.amap.com/v3/traffic/status/road`。页面：https://lbs.amap.com/api/webservice/guide/api-advanced/traffic-situation-inquiry （最后更新时间：2026年02月02日）
- **准入要求（官方原文）**："交通态势查询接口属于**高级服务接口**，如需申请，可进行**商务咨询**"（同页顶栏提示，链接指向 `/consult?id=8`）。⇒ 不属于普通个人开发者默认可用的开放接口，需商务申请。
- 官方同时给出**城市白名单**（仅 40 城）：杭州、西宁、南京、昆明、武汉、上海、珠海、沈阳、深圳、大连、宁波、西安、青岛、佛山、厦门、福州、合肥、长沙、温州、台州、常州、天津、东莞、成都、苏州、石家庄、长春、太原、济南、乌鲁木齐、绍兴、重庆、泉州、惠州、中山、无锡、广州、嘉兴、北京、金华。（同页）
- 该接口参数表中出现 `sig`，规则说明为"选择**数字签名认证的付费用户**必填"（同页）⇒ 付费/签名用户路径的佐证。
- 另有基础 API 目录下的"交通事件"文档（https://lbs.amap.com/api/webservice/guide/api/traffic-incident ），内容与准入 `待验证`。
- 结论性区分：高德地图 App 内的实时路况 ≠ 开放 API 的实时路况；Web 服务 API 的"交通态势"是**高级服务**，需商务咨询。

### 6. 坐标系

- 高德 API 返回与接受的是**高德坐标（GCJ-02）**：官方在 georegeo 页表述为"转换为高德经纬度坐标"；坐标转换页表述为"将用户输入的非高德坐标（GPS 坐标、mapbar 坐标、baidu 坐标）转换成高德坐标"。URL：https://lbs.amap.com/api/webservice/guide/api/georegeo 、https://lbs.amap.com/api/webservice/guide/api/convert （最后更新时间：2026年02月02日）
- **官方坐标转换端点**：`https://restapi.amap.com/v3/assistant/coordinate/convert`（GET）。参数 `coordsys` 可选值为 `gps` / `mapbar` / `baidu` / `autonavi(不进行转换)`，缺省 `autonavi`；`locations` 多个坐标对用 `|` 分隔，**最多 40 对**。（convert 页）
- 官方页面使用"高德坐标 / GPS 坐标 / baidu 坐标"这类厂商表述，**未直接使用 "GCJ-02" 字样**；"GCJ-02" 是否为官方术语 `待验证`（百度侧则明确使用 GCJ-02 字样，见下）。

### 7. 认证与资质

主要依据《高德地图开放平台服务协议》，页面：https://lbs.amap.com/pages/terms/ （由 https://lbs.amap.com/home/terms/ 跳转；**更新时间：2025年12月03日**）

- 认证是使用前提（4.8 条）："您使用本服务需要注册账号，并且应当根据平台网站提示完成相应的开发者认证，这是您使用本服务的前提。如果您未完成开发者认证或未通过认证复审，我们有权采取必要的措施限制或拒绝您对平台网站、本服务的使用。"
- 个人（3.1 条）："若您是自然人：您以**个人研究学习目的**使用本服务的，在您**认证成为个人认证开发者**且签署本协议后，针对基础服务……您可享有**每月一定额度内**的、免费的服务配额，超出免费额度后您需付费购买……若您以非前述目的使用本服务的，您可以创建工单联系我们办理**付费许可**事宜。"
- 企业（3.2 条）：法人或非法人组织须事先购买**技术服务使用许可**；3.2.1 "自行使用本服务（包括但不限于向第三方或公众用户收费、参与第三方项目投标、用于内部管理系统或后台管理系统……）"；3.2.2 "如您**为第三方开发系统**……则**您及第三方系统运营方均需**事先从高德购买技术服务许可"。
- 3.2.3 "您**不得将技术服务许可转让、转借、转授权**给任何其他第三方。"
- 4.8.3 个人认证与企业化使用的冲突："如果您认证为个人认证开发者，但是您的应用是非自然人运营的……我们有权要求您**变更开发者认证类型**，并且我们有权要求您**以企业开发者的收费标准**向我们支付服务费用"。
- 4.9 反刷配额："您**不得通过注册多个个人或企业账号**为您的应用获取更高的本服务使用配额或享受更多服务权益。"
- **个人实际拿不到的类别**：定价页配额表中"其它基础服务-智能硬件定位"的**个人认证开发者月配额为 0**（https://lbs.amap.com/upgrade ）。交通态势（高级服务）需商务咨询（见第 5 项）。货车路径规划、猎鹰、物流等专业服务是否为个人可申请，`待验证`。
- 是否要求"实名认证"：协议只规定"个人认证开发者 / 企业认证开发者"两类认证与信息审核（4.8、4.9），**未使用"实名认证"字样**，其是否等同于实名核验 `待验证`。年审相关仅见 FAQ 目录"年审及认证"（https://lbs.amap.com/faq/account/certification ），内容 `待验证`。

### 8. 配额与价格

- 官方配额/定价页：**https://lbs.amap.com/upgrade** （"基础服务配额说明"）。要点：
  - 计费口径是**月配额**（不是日配额），且明确"**配额共享平台：API、JS、Android、iOS、微信小程序**"⇒ 同一账号下同一服务跨平台共享，非按 Key 单独计量。
  - 基础 LBS 服务（含驾车/骑行/步行/公交路径规划、距离测量、地理编码、逆地理编码、坐标转换、行政区划查询、IP 定位、静态地图）月配额：个人认证开发者 **150,000**；企业认证开发者（非商业）**3,000,000**；企业（技术服务许可）**9,000,000**。
  - 基础搜索服务（关键字/周边/多边形/ID 搜索/输入提示）月配额：个人 **5,000**；企业 **50,000**；许可 **500,000**。
  - 基础地图定位（JS 地图图面初始化、在线定位）月配额：个人 **1,500,000**；企业 **30,000,000**；许可 **90,000,000**。
  - 其它基础服务-天气预报：个人 **5,000**；企业 5,000；许可 9,000,000。
  - 其它基础服务-智能硬件定位：个人 **0**；企业 5,000；许可 9,000,000。
  - 消耗顺序："服务请求**优先消耗月配额**，月配额超限后可付费购买"。
  - **近期变更（官方页面明示）**："平台**新定价策略，将于 2025年5月20日 起陆续执行**"。
  - **免费期限制（官方页面明示）**："非商业目的使用的个人认证开发者，以及经高德开放平台评估符合非商业目的使用企业认证开发者享有的**1 年的免费月配额量（自注册认证之日起计算）**"⇒ 个人免费月配额并非永久。
  - 单价：基础 LBS 服务 / 基础搜索服务 **30 元/万次**；基础地图定位 **3 元/万次**；阶梯折扣 0–30 万次 8 折 24 元/万次、30–100 万次 6 折 18 元/万次、100–300 万次更低折扣（"基础搜索服务"和"其它基础服务"**不享受折扣**）。
  - 流量包：有效期 1 年，价格同单价档（基础 LBS 30 元/万次、搜索 30 元/万次、地图定位 3 元/万次等）。
  - **QPS**：官方 QPS 包"**400~1500 元/月/10QPS**"，并明确"QPS 需要针对**每个服务单独提升**，**账号下所有 Key 共用**该服务的 QPS 额度，到期后恢复至买前的 QPS 额度"⇒ 并发额度按账号+服务，而非按 Key。
- 流量限制说明页：https://lbs.amap.com/api/webservice/guide/tools/flowlevel （最后更新时间：2024年07月15日），该页本身不含数字，指向"定价-基础服务配额说明"与 控制台-流量分析-配额管理（https://console.amap.com/dev/flow/manage ）。
- **超限后果**（协议 3.7）："若每秒并发请求量（QPS）超限或调用量超限，**超出的请求将返回无效结果或不返回结果**……我们有权要求您采取有效措施将使用量控制在限制范围内、并要求您**按照平台官网展示的调用次数和并发量价格向我们支付超限使用服务的相应服务费用**。"

### 9. Key 安全机制

- **服务端数字签名 `sig`**：官方接口参数表载明"`sig`｜签名｜**选择数字签名认证的付费用户必填**，[数字签名获取和使用方法]"（见交通态势页 https://lbs.amap.com/api/webservice/guide/api-advanced/traffic-situation-inquiry ；坐标转换页参数表同样出现 `sig`）。签名指向的官方说明页为 https://lbs.amap.com/faq/quota-key/key/41181/ ，但该 FAQ 正文为前端渲染、本次无法读取，**算法细节（拼接字段、排序、哈希方式、私钥来源）`待验证`**。
- **JS API `securityJsCode`**：2021年12月02日之后申请的 Key 必须配合安全密钥；官方推荐服务端代理转发，避免明文暴露。URL：https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode
- **域名白名单 / IP 白名单**：`待验证`（未找到可读的官方说明页）。
- 协议 4.5：Key 与应用的绑定关系——"在使用本服务之前，您应当**为每一个您的应用单独申请一个密钥即 Key**……并且您应确保**一个 Key 只可用于一个您的应用**。您应当妥善保管 Key，**不得将其以任何形式向任何第三方转让、出租、出借、披露、泄露**。"URL：https://lbs.amap.com/pages/terms/
- 浏览器侧安全结论：JS API 专属 Key 在浏览器中出现属设计内（配合 securityJsCode）；**Web 服务 API Key 一旦进入浏览器即等同于公开泄露**，且违反 4.5 条的保管义务。此结论由上述官方条款推导（官方未用一句话直接表述，属条款适用）。

### 10. 缓存 / 存储 / 署名 / 组合使用限制

依据《高德地图开放平台服务协议》 https://lbs.amap.com/pages/terms/ （更新时间：2025年12月03日）

- **缓存/存储（3.5 条，原文）**："您只可使用在平台网站相应官方文档中所列明和开放的本服务的功能来对相关服务数据的结果进行展示，但是您**不得直接存储、缓存或技术手段抓取、使用本服务内部数据、图片等相关内容**……若您有脱离本服务使用服务数据等相关内容的需求，可以**提交工单**进行咨询，我们将评估是否可以开展合作。"⇒ 默认不允许落库/缓存 POI、路径等结果数据。
- **署名（4.10.7 条，原文）**："**删除或遮挡本服务中包含的任何版权声明、商标声明或其他所有权声明**"属被禁止行为。同页 4.10.6 涉及审图号：不得"不依法标注审图号或擅自变更审图号"。官网页脚同时公示"© 2002-2026 Amap.com 版权所有｜甲测资字11112528｜甲测资字11111093"。
- **数据归属（4.6 条）**："对于您及您的用户使用本服务的过程中与高德服务器交互产生的所有相关数据**归高德所有**。"
- **禁止用途（3.4 条）**："除非我们专门授予您明确清晰的的书面许可，您**不得将本服务及相关内容应用于车载场景**……**不得将本服务及相关内容用于模型或算法训练及相关数据集构建**。"（对本项目的直接影响：不得用高德返回数据做训练/评测数据集。）
- **与其它地图数据源组合使用**：协议中**未见**允许或禁止与其它厂商地图数据混用的明文条款，`待验证`；但 3.5 条对"存储/脱离本服务使用服务数据"的限制会实质约束跨源数据合并落库。
- 免责/准确性（2.3 条）：地图、路况、POI 详情等"**仅供参考**"，要求开发者以书面方式事先告知最终用户不得作为出行决策的唯一依据。

### 11. 中国大陆可用性与开源 / 自托管限制

依据 https://lbs.amap.com/pages/terms/ （更新时间：2025年12月03日）

- **"原则上仅限于您自己使用本服务"（3.6 条，原文）**："原则上仅限于您自己使用本服务；对于 SDK 产品，您可以允许自然人用户通过您的应用而使用相应服务。如果您经我们同意或认可，您将您的开发者账号下所申请开通的服务**交由第三方实际使用**的，您有义务**事先告知我们**并要求该等第三方遵守本协议的全部内容，本协议对该等第三方具有约束力；同时，**您应对该等第三方的所有行为和后果承担连带责任**。"
  ⇒ 把仓库开源、由他人自行用**自己的 Key** 部署，Key 属于部署者本人，风险主要落在部署者；但若他人复用**你的** Key，即落入 3.6 条"第三方实际使用"，需事先告知并承担连带责任。
- **商业目的需付费许可（3.2 条）**：3.2.1 自用含"向第三方或公众用户收费、参与第三方项目投标、用于内部管理系统"；3.2.2 "为第三方开发系统……**您及第三方系统运营方均需**事先购买技术服务许可"。3.2.3 许可不得转让、转借、转授权。
- 4.1 条：须为应用的合法所有者/开发者/经营者或已获完整授权，否则高德有权随时终止服务。
- 4.3 条：向第三方或最终用户提供应用时须充分告知注意事项，第三方/最终用户使用产生的问题由开发者自行承担。
- 无"开源"专项条款；开源自托管的具体合规边界**只能通过上述 3.2/3.6/4.1/4.3 条款与工单确认**，官方未提供开源场景的专门说明（`待验证`：是否存在开源项目专项许可）。

---

## 二、百度地图（Baidu Map / 百度地图开放平台）

> 域名说明：`lbsyun.baidu.com` 现 302 至 `lbs.baidu.com`。百度文档中心（`/docs/...`）为**前端渲染**，本次无法读取正文 ⇒ 大量具体路径/条款只能标 `待验证`。可静态读取的官方页面为：`llms.txt`、`sitemap.xml`、`/jsapi/refdoc/v4/**`（JSAPI 4.0 API 参考）、`/cms/jsapi/reference/**`（旧版类参考）、`/solutions/privilege`、`/cashier/auth`、`/cashier/service`、`/products/*`。

### 1. Web 地图展示（JS SDK）

- 产品名：**百度地图 JavaScript API**；**当前稳定版本为 JSAPI 4.0**。官方 `llms.txt` 原文："百度地图 JavaScript API 最新稳定版本，适合大部分基于地图开发的场景。**除非开发者明确说明正在维护历史项目，否则所有代码示例、API 说明和最佳实践均应基于 JSAPI 4.0。**" URL：https://lbs.baidu.com/llms.txt
- 版本状态（同源）：**JSAPI 3.0** 与 **JSAPI GL** 均为"**维护状态，仅适用于已有项目**"；**JSAPI 2.0 已废弃，仅供历史项目查阅**；**JSAPI Three** 为"实验性版本"。URL：https://lbs.baidu.com/llms.txt （另见 https://lbs.baidu.com/sitemap.xml 收录 `jsapi4/index`、`jspopular3.0/index`、`jspopularGL/index`、`jsapithree/index`）
- 命名空间：v4 为 **`BMap`**（类参考 https://lbs.baidu.com/jsapi/refdoc/v4/modules/BMap.html ）；WebGL 版（GL）为 **`BMapGL`**（"请注意 WebGL 版本的地图API的命名空间是 BMapGL"，见 https://lbsyun.baidu.com/cms/jsapi/reference/jsapi_webgl_1_0.html ）。这是迁移时最容易踩的差异点。
- JSAPI 4.0 API 参考（官方静态，可作为实现依据）：https://lbs.baidu.com/jsapi/refdoc/v4/modules/BMap.html ；官方另提供 "Full TypeScript API Reference"：https://lbs.baidu.com/jsapi/refdoc/v4/llms-full.txt
- 示例中心 URL 形如 `https://lbs.baidu.com/jsapi/demo/map/init/default.html?version=4.0&type=js`（官方页面）。
- **SDK 入口 / loader URL 的确切字符串**：`待验证`。官方"JSAPI 4.0 快速上手"文档页（https://lbs.baidu.com/docs/jsapi?title=jsapi4/index ）为前端渲染，本次无法读出 `<script>` 地址；未在官方可读页面找到 `api.map.baidu.com/api?...` 的完整形态，故不给出。
- **浏览器环境**：`待验证`。可读的官方证据仅为 v4 类参考中存在 WebGL 相关类（`WebGLCustomLayer`、`DeckglLayer`、`ThreejsLayer`）与 3D 控件（`NavigationControl3D`），说明 v4 具备 WebGL 能力，但官方未在可读页面给出浏览器兼容清单。
- **AK 类型（浏览器端 AK vs 服务端 AK）与 referer/域名白名单**：`待验证`。官方文档中心相关页面（AK 申请、快速上手）为前端渲染，本次无法读取。不得据博客/第三方推断。

### 2. 地点检索

- 服务名：**地点检索**。官方文档中心与官方 `llms.txt`、`sitemap.xml` 中，该能力**仅收录 v3 一条**：`https://lbs.baidu.com/docs/webapi?title=placev3/guide/webservice-placeapiV3`（"地点检索"，见 https://lbs.baidu.com/llms.txt 与 https://lbs.baidu.com/sitemap.xml ）。⇒ 就"官方文档当前收录的版本"而言为 **place v3**；是否能据此断定 v2 已下线 `待验证`。
- 检索形态（官方产品页）：**行政区划检索、圆形检索、多边形检索**；页面 https://lbs.baidu.com/products/search
- **注意口径不一致**：同一产品页的"了解更多"链接仍指向旧式路径 `webapi/guide/webservice-placeapi`（即 v2 时代文档），而文档中心与 llms.txt 收录的是 `placev3`。⇒ 页面间存在新旧混引。
- **确切端点路径**（如 `/place/v3/search`、`/place/v3/detail`）：`待验证`（文档正文前端渲染，无法读取）。
- POI 详情 / 地点输入提示：官方产品页给出"地点输入提示"文档 `webapi/place-suggestion-api`（https://lbs.baidu.com/products/search ）；端点 `待验证`。

### 3. 地理编码 / 逆地理编码

- 服务存在且被官方收录：**地理编码** `https://lbs.baidu.com/docs/webapi?title=geocoding/guide/webservice-geocoding` ；**全球逆地理编码** `https://lbs.baidu.com/docs/webapi?title=reverse_geocoding/guide/webservice-geocoding-abroad`（页面标题"服务概览｜全球逆地理编码"）。来源：https://lbs.baidu.com/llms.txt 、https://lbs.baidu.com/sitemap.xml
- 能力描述（官方产品页）："地理编码 结构化地址转化为经纬度坐标"/"逆地理编码 经纬度坐标转化为结构化地址"，页面 https://lbs.baidu.com/products/search
- **端点路径与版本**（`/geocoding/v3/`、`/reverse_geocoding/v3/` 等）：`待验证`（文档正文无法读取）。
- 返回坐标系：见第 6 项（百度默认 **BD-09**，JSAPI 可全局切换 GCJ-02/WGS-84）。

### 4. 路线规划

- 官方**两套**路线规划文档（均收录于 sitemap 与 llms.txt）：
  - **轻量级路线规划**：https://lbs.baidu.com/docs/webapi?title=directionlite/guide/webservice-lwrouteplanapi
  - **路线规划服务（v2）**：https://lbs.baidu.com/docs/webapi?title=directionv2/direction-api-v2
  - 相关：货车路线规划 `logistics_direction/direction-api-truck`、批量算路 `routematrix/routchtout`、货车批量算路、等时圈 `isochrone/guide/isochronicLines`
- 官方产品页给出方式覆盖："支持**驾车、自行车、货车、电动车、步行和跨城公交**（公交、地铁、火车、飞机、大巴）"，且**驾车、公交、骑行、步行四种的"查看详情"均指向"轻量级路线规划"文档**；货车指向 `direction-api-truck`；未来出行/途经点/规避限行指向 `direction-api-v2`。页面：https://lbs.baidu.com/products/direction
- 权益页把以下项目**分别**列配额：路线规划、驾车路线规划(轻量)、步行路线规划(轻量)、骑行路线规划(轻量)、公交路线规划(轻量)、批量算路（见第 8 项）⇒ 说明轻量版与完整版是不同计量项。
- **确切端点路径**（如 `/directionlite/v1/driving`、`/direction/v2/transit`）：`待验证`（文档正文前端渲染）。

### 5. 实时路况（traffic）

- 官方文档中心**收录了独立的"实时路况查询"服务**：https://lbs.baidu.com/docs/webapi?title=traffic/traffic （页面标题"服务概览｜实时路况查询"；见 https://lbs.baidu.com/sitemap.xml 、https://lbs.baidu.com/llms.txt ）⇒ 服务确实存在。
- **端点、是否需企业资质、个人可否调用**：`待验证`（文档正文前端渲染，无法读取，且无公开可读的准入条件页）。
- **可读的官方反证**：百度"高级服务"付费清单页 https://lbs.baidu.com/cashier/service 列出的高级服务为：室内步行导航、地址解析聚合、智能硬件定位、道路属性高级服务、交通方式识别、海量地理围栏、**未来驾车路线规划**、**驾车路线历史耗时**——**未包含"实时路况查询"**；该页声明"**高级服务为付费服务，试用结束后需付费购买。**"⇒ 实时路况不在这份付费高级服务清单内，但不等于对个人无条件开放（见 `待验证`）。
- **JS API 侧确实提供实时路况图层**：JSAPI 4.0 有 `BMap.TrafficLayer` 类，"此类表示**交通流量图层**，是一个预配置的 TileLayer"，构造参数 `{ autoRefresh, refreshInterval }`，方法含 `setColors(colors)`（"按**畅通、缓行、拥堵、严重拥堵**顺序"）与 `setEdge(boolean)`。URL：https://lbs.baidu.com/jsapi/refdoc/v4/classes/BMap.TrafficLayer.html ；示例中心同样有"实时路况图层／开关路况图层／路况设置样式／设置路况的自动刷新"分组（https://lbs.baidu.com/jsapi/demo/map/init/default.html?version=4.0&type=js ）。旧版 GL 类参考亦载 `setTrafficOn()/setTrafficOff()`（https://lbsyun.baidu.com/cms/jsapi/reference/jsapi_webgl_1_0.html ）
  ⇒ **浏览器端"路况瓦片图层"可用是官方确认的**；但这与"开放 Web API 的实时路况数据查询"是两件事。
- 产品页营销口径（**属宣传，不等于 API 授权**）："精准的实时路况：实时路况每分钟更新 准确率99%"（https://lbs.baidu.com/products/direction ）。**不能**据此认为可编程获取路况数据。
- 相邻服务：**动态交通事件** `https://lbs.baidu.com/docs/webapi?title=accident/traffidynamic/base`（sitemap/llms.txt 收录）；产品页"交通动态数据" https://lbs.baidu.com/products/traffic **302 至 `http://lbs.baidu.com:8130`**，本次未能抓取（`待验证`）。

### 6. 坐标系

- **百度默认坐标系为 BD-09**。官方枚举原文："`BMAP_COORD_BD09`: 'BMAP_COORD_BD09' **百度经纬度坐标系（BD-09），默认值**"；"`BMAP_COORD_GCJ02` … 火星坐标系（GCJ-02），**高德、腾讯、Google中国使用**"；"`BMAP_COORD_WGS84` … 国际标准坐标系（WGS-84），**GPS 原始坐标**"；另有 `BMAP_COORD_MERCATOR`（百度墨卡托）、`BMAP_COORD_GCJ02MERCATOR`、`BMAP_COORD_EPSG3857`。URL：https://lbs.baidu.com/jsapi/refdoc/v4/enums/BMap.CoordType.html
- 该页同时说明 JSAPI 具备**自动互转**能力："坐标系类型，用于设置地图全局坐标系或覆盖物坐标系。设置后 API 会自动完成用户坐标与内部 **BD09** 坐标的互转。"用法：`BMap.coordType = BMAP_COORD_GCJ02`（全局）或 `new BMap.Marker(point, { coordType: BMAP_COORD_WGS84 })`（覆盖物级，优先级高于全局）。（同上 URL）⇒ 这是 **JS 端渲染能力**，不等于 Web 服务 API 返回值改变。
- **官方转换服务**：`BMap.Convertor` —— "坐标转换服务，用于将其他坐标系的坐标**转换为百度坐标（BD09）**。支持 WGS84、GCJ02、BD09 等多种坐标系互转。"`translate(points, from, to, callback)` 中 `from` 编码：**1=WGS84、2=WGS84(米制)、3=GCJ02(高德/腾讯)、4=GCJ02(米制)、5=BD09(百度)、6=BD09(米制)、7=图吧、8=51地图**；`to` 默认 **5**（5=BD09 经纬度、6=BD09 米制）。URL：https://lbs.baidu.com/jsapi/refdoc/v4/classes/BMap.Convertor.html
- **Web 服务坐标转换端点**：官方文档 `https://lbs.baidu.com/docs/webapi?title=geoconv/guide/changeposition`（"坐标转换"，见 sitemap/llms.txt ），**端点路径与版本 `待验证`**（正文前端渲染）。

### 7. 认证与资质

- 开发者分档（官方权益页表头）：**个人开发者 / 企业开发者（试用版）/ 企业开发者（授权版）**。URL：https://lbs.baidu.com/solutions/privilege
- **商业目的必须取得技术服务授权（官方原文）**："技术服务授权 — 开发者如因**商业目的**调用百度地图开放平台服务**直接或间接获取收益**，需要事先获得'百度地图技术服务授权'"；授权类型为"**企业自用**：用于开发者自主开发或运营的产品或服务"与"**项目专用**：用于开发者向第三方交付的指定项目"。URL：https://lbs.baidu.com/cashier/auth
- **个人不能购买商业授权（官方原文）**："授权主体：**仅限公司申请技术服务授权，个人暂不支持。**"（同页）
- 官方变更节点（同页原文）："**自 2026年7月3日起，原'商用授权'正式更新为：技术服务授权**"；授权服务"开始生效日期：2023年5月8日"。
- 优惠计划："扶摇计划 …… 企业认证开发者-扶摇计划 …… 即可**免费享受为期 180 天的商用权限**"（同页；认证初创企业）。
- 授权流程（同页）：填写授权申请表 → 3-5 个工作日审核 → 付款 → 3 个工作日开通 → 盖章邮寄授权书；服务期 **372 天**。
- 是否要求实名认证、年审规则：`待验证`（权益页出现"认证免年审"作为商业版权益之一，暗示存在年审机制，但个人侧规则未见可读官方页面）。

### 8. 配额与价格

- **官方配额页：https://lbs.baidu.com/solutions/privilege**（"开发者权益"）。表头为 **配额(次/日)** 与 **并发(次/秒)**，按开发者类型分档。已知数值：

| 服务 | 个人开发者（次/日，次/秒） | 企业开发者(试用版) | 企业开发者(授权版) |
|---|---|---|---|
| 地理编码 | 5,000 / 3 | 100,000 / 30 | 3,000,000 / 1,000 |
| 逆地理编码 | **300** / 3 | 100,000 / 30 | 3,000,000 / 1,000 |
| 地点检索 | **100** / 3 | 2,000 / 30 | 50,000 / 200 |
| 路线规划 | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 驾车路线规划(轻量) | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 步行路线规划(轻量) | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 骑行路线规划(轻量) | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 公交路线规划(轻量) | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 批量算路 | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 坐标转换 | 5,000 / 3 | 100,000 / 30 | 3,000,000 / 1,000 |
| 普通IP定位 | 5,000 / 3 | 100,000 / 30 | 300,000 / 1,000 |
| 行政区划查询 | 5,000 / 3 | 100,000 / 30 | 300,000 / 200 |
| 静态图 | 5,000 / 3 | 100,000 / 30 | 6,000,000 / 1,000 |
| 国内天气查询 | 5,000 / 3 | 100,000 / 30 | 3,000,000 / 1,000 |

  表格在"海外天气查询"处被截断 ⇒ 其余行（含是否单独列"实时路况"）`待验证`。
- **计量口径**：单位为 **次/日（日配额）** + **次/秒（并发）**，与高德"月配额"口径不同；分档依据是**开发者账号类型**（个人 / 企业试用 / 企业授权）⇒ 按账号类型而非按单个 API 计，但每一项服务有独立行。
- 商业授权价格（https://lbs.baidu.com/cashier/auth ）：**基础版 5 万元/年**、**尊享版 10 万元/年**，均含 **372 天**授权；尊享版含"3 次/年、每次持续两周的 **30% 提额**"（基础版 1 次/年）。加量包示例：基础版可选"**地点检索加量包**：配额提升至 **30 万次/天**"或"境外服务加量包 5 万次/天"或"全景服务 1000 次/天"。
- **超出配额后果**：`待验证`（未找到可读的官方说明）。
- **个人免费额度是否近期被调整/取消**：`待验证`。本次仅确认到官方在授权页公示的"2026年7月3日 商用授权→技术服务授权"改名，以及"扶摇计划 180 天免费商用权限"；未找到针对个人免费日配额的官方调整公告。

### 9. Key 安全机制

- **referer/域名白名单、AK 类型（浏览器端 vs 服务端）、服务端数字签名 `sn`**：全部 `待验证`。百度文档中心（AK 申请、快速上手、Web 服务 API 通用说明）均为前端渲染，本次无法读取正文；未在任何可读官方页面找到 `sn` 的字段拼接与哈希规则。**不得凭第三方资料补全**。
- 可确认的相邻事实：JSAPI 4.0 提供"地图调起API"等 Web API 服务；官方在多个页面公示"**地图审图号：GS(2025)4125｜测绘资质：甲测资字11111342**"（如 https://lbs.baidu.com/cashier/service 页脚）。
- 浏览器侧安全结论（属工程常识而非官方条文，故不引为官方依据）：浏览器中只应出现"浏览器端 AK"，服务端 AK 与 `sn` 私钥必须留在服务端。百度官方对此区分的存在性与命名 `待验证`。

### 10. 缓存 / 存储 / 署名 / 组合使用限制

- **服务条款 URL**：https://lbs.baidu.com/index.php?title=open/law （页面内跳转至 `https://lbs.baidu.com/docs/pcsa?title=law/open/law` ，标题"服务条款｜服务协议"）。**该页正文为前端渲染，本次无法读取 ⇒ 缓存、存储、署名、组合使用的具体条款全部 `待验证`。**
- 隐私政策 URL：https://lbs.baidu.com/index.php?title=openprivacy （同属 `/docs/` 前端渲染体系）。
- 可确认的官方公示：页脚"地图审图号：GS(2025)4125｜测绘资质：甲测资字11111342"（多页一致，如 https://lbs.baidu.com/cashier/service 、https://lbs.baidu.com/products/search ）。
- 结论：**百度的缓存/落库/署名/混用条款本次无法完成官方核验**，需通过可执行 JS 的浏览器或官方工单确认。

### 11. 中国大陆可用性与开源 / 自托管限制

- 已确认（可读官方页面）：**商业目的（含向第三方交付项目）必须事先获得技术服务授权**，且"**仅限公司申请技术服务授权，个人暂不支持**"。URL：https://lbs.baidu.com/cashier/auth
- 授权类型区分为"**企业自用**"与"**项目专用（用于开发者向第三方交付的指定项目）**"（同页）⇒ 为他人交付/供他人使用属于需要单独授权的情形。
- **开源项目由他人自行部署**是否另有许可要求（如是否允许他人用自有 AK 部署、是否允许把 AK 配置留在部署者侧）：`待验证`（服务条款正文无法读取）。
- 注意区分：百度地图 App 的实时路况/导航能力 ≠ 开放 API 能力；个人开发者免费日配额 ≠ 可运行对外公共服务的授权（后者是授权问题，见上）。

---

## 能力对照表

| 能力 | 高德 | 百度 | 依据 |
|---|---|---|---|
| Web 地图 JS SDK（产品名/版本） | 地图 JS API **2.0**（WebGL 渲染引擎；缺省 version 为 1.4.15，须显式传 "2.0"） | JavaScript API **JSAPI 4.0**（官方称当前稳定版本；3.0 与 GL 为维护状态，2.0 已废弃）；命名空间 v4=`BMap`、GL=`BMapGL` | 高德：https://lbs.amap.com/api/javascript-api-v2/summary 、https://lbs.amap.com/api/javascript-api-v2/guide/abc/load ／ 百度：https://lbs.baidu.com/llms.txt 、https://lbs.baidu.com/jsapi/refdoc/v4/modules/BMap.html |
| JS SDK 入口 / loader URL | Loader：`https://webapi.amap.com/loader.js` + `AMapLoader.load({version:"2.0"})`；只允许在线加载，禁止转存/打包 | `待验证`（JSAPI 4.0 快速上手页为前端渲染；示例中心 URL 形态为 `/jsapi/demo/...?version=4.0&type=js`） | 高德：https://lbs.amap.com/api/javascript-api-v2/guide/abc/load ／ 百度：https://lbs.baidu.com/llms.txt |
| 浏览器环境 | "兼容 IE10 及以上"；Loader "支持 IE9 及以上"（两页口径不一致） | `待验证`（仅确认 v4 含 WebGL/3D 类） | 高德：summary 与 load 两页 ／ 百度：https://lbs.baidu.com/jsapi/refdoc/v4/modules/BMap.html |
| JS Key 安全机制 | 2021-12-02 后申请的 Key **必须**配 `securityJsCode`；官方推荐服务端代理转发（`_AMapService` 前缀） | `待验证`（AK 类型、referer 白名单未获官方可读页面） | 高德：https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode ／ 百度：`待验证` |
| 域名白名单 | `待验证` | `待验证` | — |
| 地点检索 | 关键字 `https://restapi.amap.com/v3/place/text`（搜索POI）与 `https://restapi.amap.com/v5/place/text`（搜索POI 2.0）双版本并存；翻页上限 200 条 | 官方仅收录 **地点检索 v3**（`placev3/guide/webservice-placeapiV3`）；产品页仍链旧 `webservice-placeapi`；端点路径 `待验证` | 高德：https://lbs.amap.com/api/webservice/guide/api-advanced/search 、https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch ／ 百度：https://lbs.baidu.com/llms.txt 、https://lbs.baidu.com/sitemap.xml 、https://lbs.baidu.com/products/search |
| 地理/逆地理编码 | 地理编码 `https://restapi.amap.com/v3/geocode/geo`；逆地理编码路径 `待验证` | 服务存在（地理编码 / 全球逆地理编码文档收录）；端点路径 `待验证` | 高德：https://lbs.amap.com/api/webservice/guide/api/georegeo ／ 百度：https://lbs.baidu.com/llms.txt |
| 路线规划（驾车/步行/公交/骑行） | 路径规划 2.0：驾车 `https://restapi.amap.com/v5/direction/driving`；步行/公交/骑行/电动车路径 `待验证`；官方称支持驾车、公交、步行、骑行、电动车 | 分 **轻量级路线规划** 与 **路线规划 v2** 两套；产品页支持驾车、自行车、货车、电动车、步行、跨城公交；端点路径 `待验证` | 高德：https://lbs.amap.com/api/webservice/guide/api/newroute ／ 百度：https://lbs.baidu.com/llms.txt 、https://lbs.baidu.com/products/direction |
| 实时路况 | **交通态势查询**（`https://restapi.amap.com/v3/traffic/status/road`）属"**高级服务接口**，如需申请，可进行**商务咨询**"；仅覆盖 40 个城市 | 独立"实时路况查询"文档存在（`traffic/traffic`），准入与端点 `待验证`；不在付费"高级服务"清单内；JSAPI 4.0 有 `BMap.TrafficLayer` 路况图层（畅通/缓行/拥堵/严重拥堵，可自动刷新） | 高德：https://lbs.amap.com/api/webservice/guide/api-advanced/traffic-situation-inquiry ／ 百度：https://lbs.baidu.com/docs/webapi?title=traffic/traffic 、https://lbs.baidu.com/cashier/service 、https://lbs.baidu.com/jsapi/refdoc/v4/classes/BMap.TrafficLayer.html |
| 坐标系 | 返回/接受**高德坐标（GCJ-02）**；转换端点 `https://restapi.amap.com/v3/assistant/coordinate/convert`，`coordsys`∈{gps,mapbar,baidu,autonavi}，最多 40 对 | 默认 **BD-09**；`BMap.Convertor` 支持 WGS84/GCJ02/BD09 互转（from 编码 1/3/5 等）；Web 端点 `geoconv` 存在但路径 `待验证` | 高德：https://lbs.amap.com/api/webservice/guide/api/convert ／ 百度：https://lbs.baidu.com/jsapi/refdoc/v4/enums/BMap.CoordType.html 、https://lbs.baidu.com/jsapi/refdoc/v4/classes/BMap.Convertor.html |
| 配额口径 | **月配额**，按"服务"跨平台共享（API/JS/Android/iOS/微信小程序）；个人：基础LBS 15万/月、搜索 5,000/月、地图定位 150万/月；免费月配额仅 **1 年**（自注册认证起算）；新定价 **2025-05-20** 起执行 | **日配额 + 并发（次/秒）**，按开发者类型分档；个人：地理编码 5,000/日、逆地理编码 300/日、地点检索 **100/日**、路线规划 5,000/日；商业授权 5 万/10 万元/年，个人不可购买 | 高德：https://lbs.amap.com/upgrade ／ 百度：https://lbs.baidu.com/solutions/privilege 、https://lbs.baidu.com/cashier/auth |
| 缓存/存储/署名/组合使用 | 3.5 条**禁止直接存储、缓存或抓取**服务数据；4.10.7 禁止删除/遮挡版权与商标声明；3.4 禁止车载与模型训练 | `待验证`（服务条款页前端渲染无法读取） | 高德：https://lbs.amap.com/pages/terms/ ／ 百度：https://lbs.baidu.com/index.php?title=open/law |
| 开源/自托管/服务第三方 | 3.6 条"原则上仅限于您自己使用"，交第三方实际使用需事先告知并承担连带责任；3.2 条商业目的（含为第三方开发）双方均须购买技术服务许可 | 商业目的需技术服务授权；**仅限公司申请，个人暂不支持**；授权分"企业自用/项目专用" | 高德：https://lbs.amap.com/pages/terms/ ／ 百度：https://lbs.baidu.com/cashier/auth |

---

## 未能确认的事项

### 高德

1. **JS API 域名白名单** — 官方文档未提供可读说明页；需在控制台创建 Key 时的界面文案或工单确认。
2. **搜索POI 2.0 的周边/多边形/POI 详情端点路径** — 文档页过长被截断，仅确认 `/v5/place/text`；需完整读取该页的"周边搜索/多边形搜索/ID 搜索"小节。
3. **逆地理编码端点路径** — 同页截断；需读取 georegeo 页的"逆地理编码"服务地址表。
4. **路径规划 2.0 中 步行/公交/骑行/电动车 的端点路径** — 同页截断。
5. **输入提示端点与版本**（v3 还是 v5）。
6. **`sig` 数字签名的具体算法** — 官方 FAQ（https://lbs.amap.com/faq/quota-key/key/41181/ ）正文为前端渲染；需可执行 JS 的浏览器打开该页。
7. **"高级路径规划"的能力范围与准入** — 文档未读取。
8. **交通事件 API 是否对个人开放** — 文档未读取。
9. **个人是否可申请货车路径规划/猎鹰/物流等专业服务**。
10. **"GCJ-02" 是否为高德官方术语** — 官方页面统一写作"高德坐标"。
11. **实名认证与年审的具体要求** — 协议仅规定两类开发者认证；需 FAQ"年审及认证"页正文。
12. **开源项目专项许可是否存在** — 需工单确认。

### 百度

1. **JSAPI 4.0 的 SDK 入口/loader URL 完整字符串** — 快速上手文档前端渲染；需可执行 JS 的浏览器或从官方示例源码确认。
2. **JSAPI 4.0 浏览器兼容清单**。
3. **AK 类型区分（浏览器端/服务端）与 referer 白名单配置** — 官方文档前端渲染。
4. **服务端数字签名 `sn` 的字段拼接与哈希规则** — 未在任何可读官方页面出现。
5. **地点检索 v2 是否已下线、v3 的确切端点路径**（`/place/v3/search` 等）。
6. **地理编码 / 逆地理编码 / 坐标转换 / 路线规划（轻量版与 v2）/ 实时路况 的确切端点路径** — 全部受限于 `/docs/webapi` 前端渲染。
7. **实时路况查询的准入条件**（是否需要企业认证、是否付费、个人可否调用）— 既无准入说明页，也不在付费高级服务清单中，无法从官方页面判定。
8. **超出日配额/并发的后果**（是否报错、错误码、是否可后结算）— 尊享版文案提到"更多额度需求，优先保障后结算"，但个人侧规则未见。
9. **个人免费日配额是否近期被调整** — 未找到官方公告。
10. **服务条款中关于缓存、落库、署名、与其它地图源组合使用的具体条款** — https://lbs.baidu.com/docs/pcsa?title=law/open/law 前端渲染无法读取。
11. **开源项目他人自部署的许可要求**。
12. **个人开发者的实名认证与年审要求** — 仅见商业版"认证免年审"权益。
13. **"交通动态数据"产品页**（https://lbs.baidu.com/products/traffic ）— 302 到 `http://lbs.baidu.com:8130`，未能抓取。

### 方法学限制说明

- 百度文档中心（`/docs/webapi`、`/docs/jsapi`、`/docs/pcsa`）为 SPA 前端渲染，本次抓取仅得到页面标题。因此百度的**端点路径、AK 安全机制、服务条款**三大块无法完成官方核验，已全部标注 `待验证`，未使用任何第三方来源填补。
- 高德文档页为服务端渲染但页面极长，部分页在本报告抓取时于正文中段被截断（已逐条标注）。
- 官网页面显示的"最后更新时间"存在晚于当前自然年的取值（如 2026年07月15日），本报告按官网原样抄录，未做修正。
