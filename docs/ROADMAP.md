# Travel Copilot — 开发路线图

> 状态会随实际进度更新。任务依赖用 `→` 表示。

## 阶段总览

| 阶段 | 目标 | 状态 |
|---|---|---|
| Phase 0 | 环境检查 + 项目文档 | ✅ 完成 |
| Phase 1 | 基础应用（前后端可启动、健康检查、需求表单、基础布局） | ✅ 完成 |
| Phase 2 | AI 规划闭环（DeepSeek 结构化行程 + 校验 + 规划页面） | ✅ 完成 |
| Phase 3 | 高德地图（真实地图、地点搜索、路线规划、地图↔时间轴联动） | ✅ 完成 |
| Phase 4 | 行程约束校验（交通/营业时间/预算/步行/冲突） | ✅ 完成 |
| Phase 5 | 编辑与重新规划（增删改序、保存、自然语言修改） | ✅ 完成 |
| Phase 6 | 真实游客经验数据（数据源调研 + 适配层 + 一个可验证数据源） | 🟡 调研完成，适配层与 fixture 完成，真实数据源待授权 |

> 每阶段完成后回填「实际产出」与「遗留问题」。

---

## Phase 0：环境检查与项目文档 ✅

**任务**
- 检查 Node / npm / Python / uv / Git 版本与网络可达性
- 检查工作区是否已有项目
- 建立 `docs/`（PRD / ARCHITECTURE / TECH_STACK / DATA_SOURCES / ROADMAP）
- 建立 `AGENTS.md` / `.env.example` / `README.md` / `.gitignore`
- 记录环境适配偏差（npm 代替 pnpm、Python 锚定 3.13）

**依赖**：无

**实际产出与发现**
- 工作区 `D:\travel_agent` 为空目录，无历史项目需保护
- 本机无 pnpm/yarn；Python 3.14.3 为系统版本，uv 已缓存 3.13.3
- 网络：npm registry / 高德 REST / DeepSeek API 均可达；PyPI 直连不稳定（改用 uv 默认镜像与重试）
- **环境阻塞**：DSH `workspace-write` 沙箱在本机 D: 卷上无法建立（`SetNamedSecurityInfoW` 返回 Win32 5），所有 shell 命令需逐条提权执行。已确认与目录 ACL 无关（目录本身允许 `Authenticated Users: Modify`，显式为用户追加权限后仍失败）。影响：自动化程度下降，需将命令批量合并执行。

---

## Phase 1：基础应用 ✅

**任务**
- FastAPI 骨架 → `app/main.py`、`core/config.py`（pydantic-settings）、结构化日志
- `GET /api/health` 返回依赖配置状态（只回 `configured: true/false`）
- SQLAlchemy 2.0 模型 + SQLite 初始化
- Next.js 15 + TS + Tailwind 骨架，统一设计 token
- 多步骤需求表单（目的地/日期 → 人数/预算 → 偏好/节奏 → 补充说明）
- 无任何 API Key 时应用仍可启动、可浏览、明确提示未配置

**依赖**：Phase 0
**验收**：前后端可启动；`/api/health` 200；表单校验与后端 Pydantic 一致；空 Key 时页面显示配置指引而非报错崩溃

---

## Phase 2：AI 规划闭环 ✅

**任务**
- `LLMService`：JSON Output、Pydantic 校验、超时、重试 ≤ 2、用量记录
- `prompts.py`：选点提示词（含 JSON 样例、候选集约束、注入防护）
- `planner/pipeline.py`：8 步流水线
- `planner/normalize.py`：需求 → 约束（纯函数）
- 规划 API：`POST /api/trips/{id}/plan`
- 行程页面基础版：概览 + 时间轴 + 地点卡片

**依赖**：Phase 1 → 需要 `DEEPSEEK_API_KEY`
**验收**：配置 Key 后生成结构化行程；模型返回候选集外地点时被拒绝；无效 JSON 有重试与明确错误；无 Key 时返回 `LLM_NOT_CONFIGURED`

---

## Phase 3：高德地图 ✅（已扩展为可替换的多 Provider 架构）

**任务**
- `AmapClient`：`/v5/place/text`、`/v5/place/around`、POI 详情、`/v3/geocode/geo`、`/v5/direction/{walking,driving,transit,bicycling}`
- TTL + LRU 缓存、超时 10s、重试 ≤ 2、并发上限 4
- 错误分类：`auth_failed` / `quota_exceeded` / `rate_limited` / `timeout` / `invalid_response`
- 候选地点必须来自高德检索；坐标/地址/POI ID 以高德为准
- 前端 `AmapView`：JS API 2.0 动态加载、Marker、Polyline
- 地图 ↔ 时间轴 ↔ 卡片 联动（共享 `selectedActivityId`）
- 无 JS Key 时渲染明确的未配置占位（**不得**用静态假地图）

**依赖**：Phase 1；与 Phase 2 并行开发，最终在 Phase 4 汇合
**验收**：真实地图可显示；点击时间轴地点地图定位；切换日期地图路线同步切换；路线与时间轴耗时一致

**后续扩展（地图 Provider 架构，已完成）**
- 目标改为"地图底层可替换 + 无 Key 也能看到真实地图"，见
  [`MAP_PROVIDERS.md`](MAP_PROVIDERS.md)。
- 新增：`MapProviderRegistry` + 四个职责协议；高德/百度两个独立适配器；
  无 Key 占位 Provider；`services/map/coordinates.py` 与 `lib/geo/coords.ts` 双端坐标转换；
  `/api/map/{config,capabilities,diagnose,route,traffic,geocode,reverse-geocode}`；
  前端渲染器按配置切换（MapLibre / 高德 JS API）。
- 默认底图改为 MapLibre GL JS + OpenFreeMap 矢量瓦片：
  **无需任何 Key 即可显示真实可交互底图**。本机实测 `tile.openstreetmap.org` 与
  `unpkg.com`（Leaflet CDN）均不可达，因此排除了 Leaflet + OSM 官方瓦片的组合。
- 内部模型去厂商化：`Place.amap_poi_id` → `Place.provider_place_id` + `provider` +
  `coordinate_system`；附数据库兼容迁移与外键修复（见下 R12）。
- 演示数据种子脚本 `backend/seed_demo.py`：在零凭证下验证界面与地图渲染，
  且所有数据明确标注为演示数据。

**核验结论（详见 [`map-api-vendor-verification.md`](map-api-vendor-verification.md)）**
- 高德：JS API 2.0 必须显式传 version；安全密钥强制；路径规划 2.0 `/v5/direction/*` 已确认；
  **交通态势属高级服务接口，需商务咨询，仅覆盖约 40 城** → 路况默认关闭；
  配额为**月配额且跨平台共享**、个人免费配额**仅 1 年**；
  协议 3.5/3.4 限制缓存存储与模型训练用途 → 与当前 POI 落库设计存在**条款冲突风险**。
- 百度：JSAPI 4.0 为当前稳定版、默认 BD-09 坐标已核验；但文档站为前端渲染 SPA，
  **端点路径、AK 安全机制、服务条款均无法官方核验** → 适配器代码完成但标注"未实测"，
  且已知商业授权「个人暂不支持」。
- 华为：**整体待验证**。官方文档站为 SPA 无法读取正文，`www.agconnect.cn` DNS 失败，
  因此**未**得出"华为无 Web SDK"的结论，也**未**提供适配器。需用可执行 JS 的浏览器复核。
- 开源渲染库：MapLibre GL JS 5.24.0 / BSD-3-Clause（采用）；Leaflet 1.9.4 / BSD-2-Clause；
  OpenLayers 10.11.0 / 2-clause BSD。

---

## Phase 4：行程约束校验 ✅

**任务**：`planner/validators.py` 实现 12 条规则（见 PRD §7）
**依赖**：Phase 2 + Phase 3（交通耗时要真实）
**验收**：构造冲突场景能被检测出（单测覆盖）；无法核实的字段标为估算/未知而非编造

---

## Phase 6：视觉重构与行程配置 ✅

- V2 视觉体系（双主题、语义令牌、玻璃质感）
- 全屏地图 + 图标导航 + 悬浮面板 + 地点详情浮层
- Trip Setup 结构化需求（含必去地点硬约束）
- 图片图源模块（高德 POI 图优先，Unsplash 兜底）

**已知缺口**：追问闭环未实现；`travel_preferences` / `transport_modes` 只进提示词，
尚未影响候选筛选与路线 mode 选择。

## Phase 5：编辑与重新规划 ✅

**任务**
- 删除活动、上/下移活动、锁定活动、改偏好后重规划
- 修改后**重跑排程与校验**（不允许只改显示）
- `plan_versions` / `plan_revisions` 记录
- 自然语言修改：`POST /api/trips/{id}/replan { instruction }`

**依赖**：Phase 4
**验收**：修改后时间轴重算、地图与卡片同步；版本可回溯

**实际产出**
- 编辑接口：`POST /api/trips/{id}/activities/{key}/{delete|move|lock}`，每次编辑后由 `TripEditor.rebuild()`
  基于数据库现状重建行程、重算每日汇总并重跑全部校验，写入新的 `plan_version` 与 `plan_revision`。
- 自然语言修改：`POST /api/trips/{id}/plan { instruction }` 先由模型解析成结构化参数
  （要移除的地点、要补充的关键词、节奏调整），再重新检索与排程，而不是改写已有文本。
- **锁定语义已实现**（`pipeline._preserve_locked_places`）：重新规划时被锁定的地点会被拉回
  它原来所在的日期；若该 POI 已不在检索结果中，会在 `degraded` 中如实告知，不会静默丢弃。
  测试见 `tests/test_locked_places.py`。
- 重新规划节流：`PLAN_RATE_LIMIT_SECONDS`（默认 60 秒）在同一行程上生效，防止重复点击烧配额。

---

## Phase 6：真实游客经验数据 🟡

**任务**
- 数据源调研报告（见 `DATA_SOURCES.md`，已完成）
- `TravelNoteProvider` 抽象接口 + `FixtureNoteProvider`（明确标注示例数据，已完成）
- 接入一个经过实际验证、授权与成本可接受的数据源 ← **待用户决策/授权**

**依赖**：Phase 2（需要把经验注入选点提示词）
**阻塞项**：无免费稳定可商用的官方小红书接口。候选路径见 `DATA_SOURCES.md` §3，需用户决定是否投入。

---

## 已知风险

| # | 风险 | 影响 | 应对 | 状态 |
|---|---|---|---|---|
| R1 | 高德 POI 不返回结构化营业时间 | 营业时间校验只能降级为 `info`，无法硬性拦截 | 明确标注可信度；不伪造精确营业时间 | open |
| R2 | 高德步行路线不返回步数 | 步行量只能由路径距离近似 | 标记为估算（`estimated`） | open |
| R3 | POI 费用字段大量缺失 | 预算校验精度有限 | 费用带 `cost_source`；未知不填数字 | open |
| R4 | 小红书无可用官方/免费商用接口 | 差异化数据缺失 | 适配层先行 + fixture；数据源分级报告供决策 | open |
| R5 | DeepSeek JSON Output 有概率返回空 content（官方已知） | 规划失败率上升 | 重试 ≤ 2 + 明确错误 + 不返回半成品 | mitigated |
| R6 | 沙箱不可用导致命令需逐条提权 | 开发迭代变慢 | 批量合并命令；文件工具可正常写入 | open |
| R7 | 前端 JS API Key 泄漏风险 | 配额被盗用 | 域名白名单 + 仅用 `NEXT_PUBLIC_*` 暴露浏览器 Key；安全密钥改由后端同源脚本注入 | mitigated |
| R8 | 模型幻觉出不存在的地点 | 信任崩塌 | 地点必须来自高德 POI 检索，候选集外一律拒绝 | mitigated |
| R9 | 单次规划 Token/配额消耗不可控 | 成本上升 | 候选集上限、缓存复用、同请求内复用数据、用量计量 | mitigated |
| R10 | `registry.npmjs.org` 在本机被中间证书劫持（`DEPTH_ZERO_SELF_SIGNED_CERT`） | `npm install` 挂起无法装依赖 | 改用 `--registry=https://registry.npmmirror.com`（见 README 常见问题） | mitigated |
| R11 | `next build` 与 `next dev` 同时使用同一个 `.next` 目录会互相破坏，表现为随机 500 与 `SyntaxError: Unexpected end of JSON input` | 开发/验证时出现难以理解的报错 | 两者不要同时运行；出现该错误时删除 `.next` 后重启。**不是应用缺陷** | documented |
| R12 | 内部模型改名（`amap_poi_id` → `provider_place_id`）时，SQLite 的 `RENAME` 会连带改写引用它的外键，早期迁移脚本未先关闭外键约束，导致 `activities` / `place_sources` 外键指向已删除的 `places_legacy` | 任何写入这些表都会报 `no such table: main.places_legacy` | 迁移前 `PRAGMA foreign_keys=OFF`；并新增通用修复函数 `_repair_broken_place_foreign_key`（扫描所有表、重建受影响表、保留数据）。有 8 个迁移/修复测试覆盖 | mitigated |
| R13 | **高德协议禁止缓存/存储其服务数据**（协议 3.5），且禁止用于模型训练（3.4）；本项目会把 POI 落库以支持行程恢复 | 公开部署或商业使用存在条款风险 | 已记录于 `MAP_PROVIDERS.md` §7 与 `DATA_SOURCES.md`；缓存 TTL 可配置且不长期化；**需要用户决策**：提工单取得授权 / 改为不落库 / 更换数据源 | **open（需人工决策）** |
| R14 | 高德个人认证免费月配额**仅 1 年有效**，且协议 3.1 限定个人研究学习用途；3.6 限定"仅自己使用" | 长期运行或公开服务需购买技术服务许可 | 文档明示；不将开发者个人 Key 写入仓库；他人自部署需自备 Key | open |
| R15 | 百度端点路径、AK 安全机制、服务条款均**无法官方核验**（文档站为前端渲染 SPA） | 百度适配器可能因路径变动而失效 | 端点路径做成常量便于集中修改；能力说明中向用户标注"未实测"；提供 `/api/map/diagnose` 供实测。**需真实 AK 验证** | open |
| R16 | 华为 Map Kit 能力**整体待验证**（官方文档站 SPA 不可读，`agconnect.cn` DNS 失败） | 无法判断是否存在 Web SDK 与 REST API，故未实现适配器 | 不用猜测填补文档；已记录需用可执行 JS 的浏览器复核 | open |
| R17 | 本机网络下 `tile.openstreetmap.org` 与 `unpkg.com` 不可达 | 依赖 CDN 注入或 OSM 官方瓦片的方案在目标环境不可用 | 渲染库改为 npm 依赖（MapLibre）；底图改为可达的 OpenFreeMap；并保留自定义瓦片配置入口 | mitigated |

## 成本控制清单

- 候选地点总数上限（默认 40），按兴趣关键词聚合搜索而非逐点搜索
- 同一次规划内地点详情与路线结果只取一次并复用
- POI 详情与路线结果带 TTL 缓存（路线缓存 30 分钟，POI 缓存 24 小时）
- 模型调用集中为 2 类：选点与解释、自然语言修改解析；不为同一请求多次调用
- `api_usage` 表记录 provider / endpoint / 耗时 / token / 缓存命中 / 估算成本
- 请求级限流：同一 trip 60 秒内不允许重复触发规划（防重复点击烧 Token）

## 验证方式说明

| 层次 | 命令 | 覆盖范围 | 是否消耗配额 |
|---|---|---|---|
| 单元/集成（mock） | `uv run pytest -q` | 180 个用例：排程、校验、模型输出解析、地图适配器、API 路由、数据库迁移 | 否 |
| **实时连通性** | `uv run pytest -m live -v` | 6 个用例：真实地点检索、地理编码、步行路线耗时、能力诊断、DeepSeek 结构化输出、端到端规划 | **是（少量）** |
| 浏览器 UI | `node scripts/ui-check.mjs` | 布局溢出、控制台错误、表单闭环、缺 Key 报错 | 否 |
| 浏览器地图 | `node scripts/map-check.mjs` | 底图是否**真的渲染**（瓦片请求 + 画面内容） | 否 |

**为什么必须有 `-m live` 这一层**：mock 测试无法证明用户的 API Key 有效，
也无法证明"真实检索 + 真实模型 + 真实路线"这条链路能跑通。
实时用例未配置 Key 时 skip 并说明原因，断言刻意保持宽松（只验证连通性、结构与坐标有效性，
不写死具体 POI），以免上游数据变化导致长期误报。
