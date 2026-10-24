# Travel Copilot

> AI 原生的旅行规划 Web 应用。根据你的旅行需求，结合**真实地图数据**与**实际交通时间**，
> 生成可执行、可修改的旅行计划 —— 以地图、时间轴和地点卡片呈现，而不是一大段攻略文本。

**它不是聊天机器人，也不是攻略生成器。** 地点必须来自高德地图 POI 检索，交通耗时必须来自
路径规划接口，行程合理性由确定性规则校验。模型只负责在真实候选里挑选并解释理由。

---

## 目录

- [它能做什么](#它能做什么)
- [与普通 AI 攻略的区别](#与普通-ai-攻略的区别)
- [环境要求](#环境要求)
- [安装与启动](#安装与启动)
- [API 配置](#api-配置)
- [使用流程](#使用流程)
- [项目结构](#项目结构)
- [开发指南](#开发指南)
- [常见问题](#常见问题)
- [已知限制](#已知限制)

---

## 它能做什么

1. **填写旅行需求（Trip Setup）** — 分四步：目的地与日期 → 人数与预算 → 兴趣与节奏 → 补充要求。
   除基础字段外还支持：出发地、预算口径三态（暂不确定 / 不限 / 具体金额）、
   交通方式、每日结束时间、**必去地点**与排除地点、旅行偏好、饮食忌口。
   必去地点是硬约束：规划会尝试纳入，纳入不了会明确告诉你原因（而不是悄悄去掉）。
2. **生成行程** — 检索真实 POI → 模型在候选集内选点并给出理由 → 按真实通勤耗时排程。
3. **约束校验** — 12 类确定性检查：地点真实性、坐标有效性、是否存在实际路线、交通耗时是否计入、
   营业时间冲突、时间重叠、节奏匹配、步行超量、预算超限、用餐安排、跨区折返、单日过长。
4. **交互式行程页** — 地图、时间轴、地点卡片三者以同一个 `activity.key` 关联：
   点击地图上的点会高亮时间轴上的卡片，反之亦然；切换日期时地图路线同步切换。
5. **修改与重新规划** — 删除地点、上/下移顺序、锁定地点、调整偏好后重规划，
   或用一句话描述修改要求。**任何修改都会重新计算时间轴并重跑约束校验。**
6. **地点实景图片** — 优先使用地图服务商 POI 自带图片（图片就属于这个地点），
   其次用关键词检索的参考图兜底，都没有时用类型色渐变占位。
   图片标注来源与摄影师，不把检索结果说成该地点的实拍。
7. **明暗双主题** — 浅色 / 深色 / 跟随系统三态，首屏无闪烁，偏好本地持久化。

## 与普通 AI 攻略的区别

| 常见做法 | 本项目做法 |
|---|---|
| 模型直接列景点 | 地点来自高德 POI 检索，模型只能在候选集内挑选；候选集外的地点被直接拒绝并如实告知 |
| 用直线距离估算耗时 | 耗时来自高德路径规划 2.0；取不到就标为「未知」，绝不估算后当事实 |
| 时间安排靠模型算术 | 排程由确定性代码完成，可复现、可测试；模型不参与时间计算 |
| 数据真假不分 | 每个字段标注来源与可信度（已核实 / 估算 / 未知），费用额外标注来源 |
| 只给一段文本 | 结构化行程对象 + 地图 + 时间轴 + 可展开的地点卡片 |

## 环境要求

| 组件 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 18.18（实测 24.16） | 前端 |
| npm | ≥ 9（实测 11.16） | 本仓库使用 `package-lock.json` |
| Python | 3.11 – 3.13 | 后端。推荐 3.13 |
| uv | ≥ 0.5 | 创建虚拟环境与安装依赖（也可用 pip + venv 替代） |
| Git | 任意 | 版本控制 |

> 后端**不要用 Python 3.14**：`pydantic-core` 等 C 扩展在 3.14 上的 wheel 覆盖仍不完整。
> `backend/pyproject.toml` 中已声明 `requires-python = ">=3.11,<3.14"`。

## 安装与启动

### 1. 配置环境变量

```bash
cp .env.example .env
```

然后编辑 `.env` 填入密钥（见下一节）。**没有密钥应用也能启动**，只是无法生成行程或显示地图，
页面上会明确提示缺少哪一项。

### 2. 启动后端

```bash
cd backend
uv venv --python 3.13 .venv
# Windows：
uv pip install --python .venv/Scripts/python.exe -r requirements.txt
# macOS / Linux：
uv pip install --python .venv/bin/python -r requirements.txt
uv run uvicorn app.main:app --reload --port 8000
```

> 没有安装 uv 也可以用标准工具：`python -m venv .venv` 然后
> `.venv/Scripts/pip install -r requirements.txt`（Windows）或
> `.venv/bin/pip install -r requirements.txt`（macOS / Linux）。

验证：<http://127.0.0.1:8000/api/health> 应返回 `status: ok`，并在 `dependencies` 中显示各依赖是否已配置。
接口文档：<http://127.0.0.1:8000/docs>

### 3. 启动前端

```bash
cd frontend
npm install
npm run dev
```

打开 <http://localhost:3000>。

前端通过 `next.config.mjs` 的 rewrites 把 `/api/*` 代理到 `http://127.0.0.1:8000`，
因此浏览器只需访问 3000 端口，本地开发不涉及跨域。

### 4. 运行测试与检查

```bash
# 后端测试（225 个用例，全部使用 mock，不会真实调用付费 API）
cd backend && uv run pytest -q

# 配置好 Key 之后，用它验证真实连通性（会真实消耗少量配额，默认跳过）
uv run pytest -m live -v

# 前端类型检查、lint 与构建
cd frontend && npx tsc --noEmit && npm run lint && npm run build

# 真实浏览器检查（需要前后端都已启动；使用本机 Chrome）
cd frontend && node scripts/ui-check.mjs --trip <tripId>   # 布局、控制台错误、溢出检查
node scripts/ui-check.mjs --form-flow                      # 走完四步表单并提交
node scripts/ui-check.mjs --trip <tripId> --plan-attempt   # 验证缺少 Key 时的错误提示
node scripts/map-check.mjs --trip <tripId>                 # 验证无 Key 时底图是否真的渲染
node scripts/fetch-rendered.mjs <url>                      # 读取前端渲染(SPA)页面的正文
```

`scripts/fetch-rendered.mjs` 用无头浏览器执行 JS 后取正文，用于核验那些
"普通抓取只能拿到占位符"的官方文档站（本次华为 Map Kit 的核验就靠它完成）。

### 用 `-m live` 验证你的 Key 是否真的可用

单元测试全部使用 mock，因此**无法证明你的 API Key 有效**。配好凭证后运行：

```bash
cd backend && uv run pytest -m live -v
```

它会真实调用上游，逐项回答：地点检索能否返回带合法坐标的真实地点、地理编码能否解析地址、
步行路线是否返回**真实耗时**、DeepSeek 的 JSON 输出能否通过结构校验，
以及最终**端到端能不能生成一份含真实地点与交通耗时的行程**。

- 未配置某个服务的 Key 时，对应用例会 **skip 并说明原因**，不算失败；
- 会真实消耗少量配额（高德计次、DeepSeek 计 token），因此默认不运行；
- 断言刻意宽松（只验证连通性、结构与坐标有效性，不写死某个 POI），避免上游数据变化导致长期误报。

`scripts/ui-check.mjs` 与 `scripts/map-check.mjs` 通过 Chrome DevTools Protocol 驱动无头浏览器，
检查每个页面在桌面（1440px）与手机（390px）下的横向溢出、控制台错误与预期文案，
后者还会确认底图**真的渲染出来**（检查瓦片请求与画布内容），并把截图写入 `scripts/screenshots/`。
它们需要本机已安装 Chrome 或 Edge。

## API 配置

**这些凭证全部是可选的。** 不填任何 Key 也能启动、浏览、看到真实底图与已生成的行程；
填得越多，能用的能力越多。各组合下具体能用什么，见本文档末尾的
[无 Key 与有 Key 的能力对照](#无-key-与有-key-的能力对照)。

### DeepSeek（生成行程）

1. 到 <https://platform.deepseek.com/> 注册并创建 API Key。
2. 在 `.env` 中填写：

```env
DEEPSEEK_API_KEY=sk-你的密钥
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

模型名由配置决定，**不硬编码在代码中**，改这一行即可切换模型。
本项目使用官方文档支持的 JSON Output 能力（`response_format={"type":"json_object"}`）。

### 高德地图（后端 · 地点检索与路线规划）

1. 到 <https://console.amap.com/dev/key/app> 注册开发者并创建应用。
2. 添加 Key 时**类型选择「Web服务」**。
3. 填写：

```env
MAP_PROVIDER=auto
AMAP_WEB_SERVICE_KEY=你的Key
# 数字签名（可选，生产环境建议开启；算法细节本机未能核验官方页，默认关闭）
AMAP_WEB_SERVICE_SECRET=
AMAP_SIGN_ENABLED=false
```

> ⚠️ 这个 Key 只在后端使用，**绝不会下发到浏览器**。所有高德 Web 服务调用都经后端代理，
> 以便统一缓存、计量与保护密钥。

### 高德地图（前端 · 可选的原生底图）

不配置也能看到真实地图（默认用 OpenFreeMap 开放瓦片）。若想用高德原生底图：

1. 在同一个控制台再创建一个 Key，这次**类型选择「Web端(JS API)」**。
2. 在 Key 上配置**域名白名单**（例如 `localhost`、`127.0.0.1` 与你的生产域名），
   防止 Key 被其他站点盗用。
3. 填写并切换渲染器：

```env
MAP_RENDERER=amap
NEXT_PUBLIC_AMAP_JS_KEY=你的JS API Key
NEXT_PUBLIC_AMAP_SECURITY_CODE=你的安全密钥
```

> **关于安全密钥**：高德官方要求 `securityJsCode` 不应以明文出现在前端源码中。
> 本项目通过后端接口 `/api/config/map/script` 在运行时注入，前端源码与 bundle 中都不含明文。
>
> **关于域名白名单**：高德 JS API 文档确认安全密钥为强制要求，但截至本次核验
> **未找到可读的官方"域名白名单"说明页**，因此此处按业界通行做法配置，标记为待验证。

### 百度地图（可选，第二个 Provider）

```env
MAP_PROVIDER=baidu
BAIDU_MAP_AK=你的服务端AK
```

> ⚠️ **已知限制**：百度文档站为前端渲染，其端点路径、AK 安全机制与 `sn` 签名规则
> **未经官方文档核验**，也未经真实 AK 实测。适配器代码与 mock 测试已完成，
> 但启用前请先用 `GET /api/map/diagnose` 验证实际可用性。
> 另据官方页面，百度商业授权「仅限公司申请，个人暂不支持」。

### 底图瓦片（无 Key 模式）

```env
# openfreemap（默认，无需 Key）| osm-official（仅极低流量自用）
MAP_TILE_SOURCE=openfreemap
# 自建或商业瓦片；填写后优先于上面那项。⚠ 必须同时填写署名
MAP_TILE_URL_TEMPLATE=
MAP_TILE_ATTRIBUTION=
```

> **为什么默认不是 OpenStreetMap 官方瓦片**：其官方瓦片使用政策禁止批量下载，
> 并要求"大量使用"不得指向其服务器 —— 它不能当作产品级后端。
> 默认使用 OpenFreeMap：无需 Key、官方声明无请求数上限、官方 FAQ 明确允许商业使用。

### 成本控制相关配置

```env
PLANNER_MAX_CANDIDATES=40          # 单次规划的候选地点上限
EXTERNAL_API_CONCURRENCY=4         # 外部 API 并发上限
PLAN_RATE_LIMIT_SECONDS=60         # 同一行程重复触发规划的最小间隔
CACHE_POI_TTL_SECONDS=86400        # POI 详情缓存
CACHE_ROUTE_TTL_SECONDS=1800       # 路线结果缓存
MAP_TRAFFIC_ENABLED=false          # 实时路况默认关闭（见下）
```

这些都有默认值，通常不需要改。重复点击「生成行程」会被后端拦截并提示剩余等待秒数，
以免重复消耗模型 token 与地图配额。

> **实时路况为什么不默认开启**：高德「交通态势查询」官方文档写明属于**高级服务接口**，
> 「如需申请，可进行商务咨询」，且仅覆盖约 40 个城市。普通个人 Key 不应假定可用，
> 因此本应用默认关闭，并在界面与 API 中如实返回"不可用及原因"，而不是编造路况。
> 若你已获得相应授权，可设置 `MAP_TRAFFIC_ENABLED=true`。

## 使用流程

```
首页 → 新建行程（四步表单）→ 行程工作台（地图 / 时间轴 / 地点卡片）→ 修改并重新规划
```

**行程工作台**包含：

- **旅行概览**：目的地、日期、人数、预算与预计费用、节奏与偏好摘要、每日安排概览。
- **日期切换**：顶部按天切换，地图与时间轴同步切换。
- **地图**：显示当天地点与路线。标记上的数字与时间轴序号一致；虚线表示该段未取到实际路线。
- **时间轴**：按时间顺序展示，区分景点 / 用餐 / 交通 / 休息样式，展开可看推荐理由、
  营业时间与来源、费用来源、注意事项、数据可信度。
- **校验结果**：按严重级别分组的约束校验列表，说明每条问题的位置与修复建议。
- **修改工具**：删除、上/下移、锁定，以及自然语言修改与偏好调整。

## 项目结构

```
travel_agent/
├── AGENTS.md               项目开发规范（改代码前请先读）
├── docs/                   PRD / ARCHITECTURE / TECH_STACK / DATA_SOURCES /
│                           ROADMAP / FRONTEND / MAP_PROVIDERS / IMAGE_SOURCES / TRIP_SPEC
├── .env.example            环境变量模板（真实密钥只放 .env）
├── backend/
│   ├── app/
│   │   ├── main.py         应用入口与统一错误处理
│   │   ├── core/           配置、日志、错误、缓存
│   │   ├── api/routes/     health / trips / places / routes / config
│   │   ├── schemas/        Pydantic 契约（前后端对齐的依据）
│   │   ├── services/
│   │   │   ├── amap/       高德 Web 服务客户端
│   │   │   ├── llm/        LLMService 与提示词
│   │   │   ├── planner/    规划流水线 / 排程器 / 校验器 / 编辑器
│   │   │   └── travel_notes/  游客经验数据适配层
│   │   ├── repositories/   数据访问
│   │   └── db/             SQLAlchemy 模型与会话
│   └── tests/              pytest（225 个用例）
└── frontend/
    ├── app/                页面路由
    ├── components/         UI 组件、地图、时间轴、行程面板
    └── lib/                API 客户端、类型、格式化
```

## 开发指南

- **开始改动前请阅读 `AGENTS.md`** —— 其中包含十条硬性规则（不得伪造外部数据、
  不得用直线距离冒充实际距离、必须标注数据来源等）。
- 前后端契约以 `backend/app/schemas/` 为准，改契约必须同步 `frontend/lib/types.ts`。
- 提交前必须通过：`uv run pytest`、`npx tsc --noEmit`、`npm run lint`。
- 测试全部使用 mock，**不会**真实调用付费 API；真实联网验证需显式运行带 `live` 标记的测试。

## 常见问题

**Q：页面提示「未配置 DeepSeek API Key」**
在 `.env` 中设置 `DEEPSEEK_API_KEY` 后**重启后端**（`.env` 在进程启动时读取）。

**Q：地图区域显示「地图未配置」**
说明前端未拿到 JS API Key。确认 `.env` 中的 `NEXT_PUBLIC_AMAP_JS_KEY` 已填写、
类型是「Web端(JS API)」而非「Web服务」，并重启前端（`NEXT_PUBLIC_*` 变量在构建时注入）。

**Q：地图一直加载不出来，最后报超时**
如果你把 `MAP_RENDERER` 设成了 `amap`，最常见原因是安全密钥缺失或域名白名单
没包含当前访问地址。检查 `NEXT_PUBLIC_AMAP_SECURITY_CODE`，并在高德控制台把
`localhost` 加入白名单。若只是想看到地图，改回 `MAP_RENDERER=maplibre` 即可 ——
它不需要任何 Key。

**Q：地图能显示，但搜索地点时提示「未配置地图服务商凭证」**
这是预期行为。底图与地点检索是两件独立的事：底图用的是开放瓦片（无需 Key），
而地点检索与路线规划必须使用地图厂商的 Web 服务 API。配置
`AMAP_WEB_SERVICE_KEY` 或 `BAIDU_MAP_AK` 后即可启用。

**Q：提示「该行程刚刚规划过」**
这是刻意的防重复消耗机制。默认 60 秒内不允许对同一行程重复触发规划，
可用 `PLAN_RATE_LIMIT_SECONDS` 调整。

**Q：`npm install` 卡住不动，`node_modules` 一直不出现**
本机网络对 `registry.npmjs.org` 存在 TLS 中间人（Node 报 `DEPTH_ZERO_SELF_SIGNED_CERT`），
导致 npm 无法建立连接。改用可达的镜像：

```bash
npm install --registry=https://registry.npmmirror.com
```

**Q：开发时页面随机报 500，服务端日志是 `SyntaxError: Unexpected end of JSON input`**
这是 Next.js 的缓存冲突：`next build` 与 `next dev` 共用 `.next` 目录时会互相破坏。
**两者不要同时运行**；出现该错误时删除 `.next` 后重启 `npm run dev` 即可。
这不是应用本身的缺陷（清空缓存后所有路由均返回 200，已实测）。

**Q：为什么有些费用显示「未知」？**
高德 POI 大多不提供门票或人均消费。**我们不会用编造的数字填充**。
费用字段带有来源标注（高德 POI 数据 / 模型估算 / 规则估算 / 未知），未知即留空。

**Q：为什么行程里没有营业时间冲突提示？**
高德 POI 通常不返回结构化营业时间。此时该地点的营业时间标为「未知」，
营业时间冲突不会被当作硬性错误 —— 我们不会基于猜测的数据报错。

## 无 Key 与有 Key 的能力对照

**不配置任何地图厂商 Key 也能看到真实可交互的地图**（MapLibre GL JS + OpenFreeMap 矢量瓦片），
但这不等于地点检索与路线规划可用 —— 后者必须要有厂商 Key。

| 能力 | 无任何 Key | 仅配高德服务端 Key | 仅配百度服务端 Key |
|---|---|---|---|
| 真实底图（可缩放拖动） | ✅ | ✅ | ✅ |
| 已有坐标的地点标记 | ✅ | ✅ | ✅ |
| 时间轴 / 地点卡片 / 12 类约束校验 | ✅ | ✅ | ✅ |
| 地点关键字与周边检索 | ❌ 明确报错并给配置指引 | ✅ | ⚠ 未实测 |
| 地理编码 / 逆地理编码 | ❌ | ✅ | ⚠ 未实测 |
| 驾车 / 步行 / 公交 / 骑行路线 | ❌ 只画**示意连线** | ✅ | ⚠ 未实测 |
| 真实交通耗时计入行程 | ❌ 标为未知 | ✅ | ⚠ 未实测 |
| 实时路况 | ❌ | ❌ 默认关闭（需商务申请） | ❌ 未实现 |
| 高德原生底图 | — | 需另配浏览器端 JS API Key + `MAP_RENDERER=amap` | — |

⚠ = 代码已实现且有 mock 测试覆盖，但**未经真实凭证验证**。

**无 Key 模式下的三条诚实性保证**（均有代码与测试保证，不是口头承诺）：

1. **不编造地点** —— 无 Key 时的 Provider 不实现检索接口，调用直接返回可操作的错误；
2. **不编造耗时** —— 路线规划返回 `found=false` 且**不带任何**距离与耗时；
3. **不伪装道路路线** —— 只画灰色点线并标注「示意连线（非真实道路路线）」。

想在没有 Key 的情况下查看完整界面，可生成一份明确标注的演示行程：

```bash
cd backend && python seed_demo.py --days 3
```

它会打印一个行程地址（形如 `http://localhost:3000/trips/<id>`）供你直接打开。
演示行程中的地点全部标为 `provider=none`、`confidence=unknown`、分类为「演示数据」，
路线不带任何耗时，界面上也会显示"本行程的地点为演示数据，不是任何地图服务商的检索结果"。

### 想看当前环境到底能做什么

```bash
curl http://127.0.0.1:8000/api/map/config        # 当前 Provider 与底图配置
curl http://127.0.0.1:8000/api/map/capabilities  # 各 Provider 逐项能力状态
curl http://127.0.0.1:8000/api/map/diagnose      # 真实调用一次，区分"Key 无效/服务未开通/配额用尽"
curl "http://127.0.0.1:8000/api/map/traffic?lng=116.40&lat=39.91"  # 路况（多数情况会如实返回不可用）
```

`/api/map/capabilities` 会逐项列出**哪些能力当前可用**，因为**一把 Key 不等于开通了所有服务**。

## 已知限制

- **仅支持单城市行程**，1–14 天；不做跨国多城市联程。
- **不接入实时数据**：不提供实时客流、排队时长、天气与拥堵信息，也不伪造这些数据。
- **实时路况默认不可用**：高德交通态势属高级服务接口（官方要求商务咨询），
  百度路况的开放接口准入条件未核验。界面会如实显示"不可用"及原因。
- **不做预订与支付**，不提供机票/火车票比价。
- **营业时间普遍缺失**：高德 POI 多数不含结构化营业时间，因此该维度校验多为提示级别。
- **步行量为近似值**：高德步行路径规划不返回步数，步行距离由路径距离近似，且只统计已验证路段。
- **游客经验数据当前为示例数据**：项目未接入任何未经授权的内容抓取。
  详见 [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) 的调研结论与可选方案。
- **无账号体系**：MVP 面向单用户/匿名会话，数据存本地 SQLite。
- **⚠ 条款风险（公开部署前务必阅读）**：高德协议 3.5 禁止「直接存储、缓存或技术手段抓取」
  其服务数据，而本项目会把 POI 持久化进 SQLite 以支持行程恢复。个人认证配额还有
  **1 年有效期**且限定个人研究学习用途。公开部署或商业使用前请先取得相应授权，
  详见 [`docs/MAP_PROVIDERS.md`](docs/MAP_PROVIDERS.md) §7。

## 文档

| 文档 | 内容 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 开发规范、安全边界、工作流程（**改代码前必读**） |
| [`docs/FRONTEND.md`](docs/FRONTEND.md) | 前端结构、设计令牌、工作台布局与数据诚实性约定 |
| [`docs/MAP_PROVIDERS.md`](docs/MAP_PROVIDERS.md) | 地图架构、Provider 替换方法、无 Key/有 Key 能力对照、条款风险 |
| [`SECURITY.md`](SECURITY.md) | 凭证处理约定、部署注意事项、漏洞报告方式 |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本变更与开发过程中修掉的真实缺陷 |

## 许可

本项目采用 **Apache License 2.0**，全文见根目录的 [LICENSE](LICENSE)。

选择它的原因：与 MIT 一样宽松（允许商用、修改、闭源衍生），
但**显式包含专利授权条款**，对希望在企业环境使用的人更友好。

SPDX 标识：`Apache-2.0`

### 第三方依赖与数据许可

本项目自身代码是 Apache-2.0，但**依赖与数据的许可各自独立**，使用时需一并遵守：

| 对象 | 许可 / 条款 |
|---|---|
| MapLibre GL JS | BSD-3-Clause |
| OpenFreeMap 底图（OpenStreetMap 数据） | ODbL，需保留归属 |
| 高德地图 API | 高德开放平台服务协议（含数据使用限制，见 [docs/MAP_PROVIDERS.md](docs/MAP_PROVIDERS.md) §7） |
| Unsplash 图片 | Unsplash License（需署名摄影师，见 [docs/IMAGE_SOURCES.md](docs/IMAGE_SOURCES.md)） |
| DeepSeek API | DeepSeek 服务条款 |

> 特别提醒：高德服务协议限制对其数据做长期缓存与再分发。
> 本项目会持久化 POI 数据用于行程，**大规模或商业部署前需自行确认合规性**。
| [`docs/PRD.md`](docs/PRD.md) | 产品定位、用户场景、MVP 范围、验收标准 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 系统架构、模块职责、数据流、关键设计决策 |
| [`docs/TECH_STACK.md`](docs/TECH_STACK.md) | 技术栈、版本要求、选择理由 |
| [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) | 数据源分级、API 能力与限制、成本、可信度 |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | 阶段划分、进度、已知风险 |
| [`docs/IMAGE_SOURCES.md`](docs/IMAGE_SOURCES.md) | 图片图源优先级、许可条款、匹配度实测与已知限制 |
| [`docs/TRIP_SPEC.md`](docs/TRIP_SPEC.md) | 行程需求契约：字段语义、空值规则、必去地点落地机制 |
| [`docs/map-api-vendor-verification.md`](docs/map-api-vendor-verification.md) | 地图厂商官方文档核验记录（选型依据） |
| [`docs/MAP_DATA_SOURCES_VERIFICATION.md`](docs/MAP_DATA_SOURCES_VERIFICATION.md) | 开放地图数据源与许可核验记录 |
