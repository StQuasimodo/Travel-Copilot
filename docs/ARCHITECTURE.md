# Travel Copilot — 系统架构

> 状态：v0.1（对应 MVP）

## 1. 总体结构

前后端分离。前端只负责交互与展示，**所有外部 API 密钥留在后端**；前端浏览器侧仅持有受域名白名单保护的 JS API Key。

```
┌──────────────────────────────────────────────────────────────┐
│                     浏览器 (Next.js App Router)               │
│                                                              │
│  /                     首页 / 入口                            │
│  /trips/new            多步骤需求表单                          │
│  /trips/[id]           行程工作台（概览+时间轴+地图+卡片）      │
│                                                              │
│  lib/api.ts  ── 类型化 fetch 封装（唯一出网入口）              │
│  components/map/AmapView.tsx ── 高德 JS API 2.0（浏览器 Key）  │
└───────────────────────────┬──────────────────────────────────┘
                            │ HTTP/JSON  (NEXT_PUBLIC_API_BASE)
                            ▼
┌──────────────────────────────────────────────────────────────┐
│                    FastAPI 后端 (backend/app)                 │
│                                                              │
│  api/routes/health    健康检查 + 依赖配置状态                  │
│  api/routes/trips     旅行 CRUD、需求校验、版本与修改记录       │
│  api/routes/plan      规划触发、重新规划、自然语言修改          │
│  api/routes/places    地点搜索/详情代理（保护服务端 Key）       │
│  api/routes/routes    路线规划代理 + 地图配置下发              │
│                                                              │
│  services/planner/    规划编排（8 步流水线，唯一入口）          │
│  services/llm/        LLMService（结构化输出/重试/用量统计）    │
│  services/amap/       AmapClient（POI/地理编码/路径规划/静态图）│
│  services/planner/scheduler.py    确定性排程器                 │
│  services/planner/validators.py   确定性约束校验器             │
│  services/travel_notes/ 游客经验数据适配层（接口 + fixture）    │
│  services/images/     图片图源适配层（高德 POI 图 / Unsplash）  │
│  repositories/        SQLAlchemy 数据访问                     │
│  db/                  models.py / session.py / migrations     │
└───────────┬───────────────────────────────┬──────────────────┘
            │                               │
            ▼                               ▼
   ┌─────────────────┐            ┌──────────────────────┐
   │  SQLite         │            │ 外部服务              │
   │  travel.db      │            │ · DeepSeek API       │
   │  结构化表 + 快照 │            │ · 高德 Web 服务 API   │
   └─────────────────┘            └──────────────────────┘
```

## 2. 模块职责

### 2.1 前端

| 模块 | 职责 | 关键约束 |
|---|---|---|
| `app/trips/new` | 多步骤需求表单 | 客户端校验与后端 Pydantic 校验一致；每步可回退 |
| `app/trips/[id]` | 行程工作台 | 三个视图（概览/时间轴/地图）共享同一份行程状态，选中地点 ID 全局联动 |
| `components/timeline/*` | 时间轴与活动卡 | 按 `kind` 区分样式；展开收起不重新请求 |
| `components/map/AmapView` | 地图渲染 | 动态加载 JS API 2.0；无 Key 时渲染明确的"未配置"占位而非假地图 |
| `lib/api.ts` | 唯一出网封装 | 统一超时、错误规范化、类型定义 |
| `lib/types.ts` | 与后端契约对齐的 TS 类型 | 与 `docs/API_CONTRACT`（后端 OpenAPI）保持一致 |

### 2.2 后端

| 模块 | 职责 |
|---|---|
| `services/amap/client.py` | 高德 Web 服务 API 封装：POI 搜索/周边/详情、地理编码、路径规划 2.0、静态地图。统一超时、重试、配额错误分类、LRU+TTL 缓存 |
| `services/amap/models.py` | 高德响应 → 内部规范化模型（坐标统一为 `lng,lat`） |
| `services/llm/service.py` | `LLMService`：JSON Output 调用、Pydantic 校验、重试上限、超时、用量与耗时记录 |
| `services/llm/prompts.py` | 提示词集中管理；包含 JSON 格式样例（DeepSeek 硬性要求） |
| `services/planner/pipeline.py` | 规划流水线编排，产出 `PlanResult`（含 issues、usage、trace） |
| `services/planner/scheduler.py` | 确定性排程：按地理聚类排序 → 逐点排时间 → 插入通勤/用餐/休息 → 计算每日结束时间 |
| `services/planner/validators.py` | 约束校验，产出 `ValidationIssue[]`（含必去地点落地、每日时间窗） |
| `services/images/` | 图片图源适配层：`ImageProvider` 协议 + 高德 POI 图片 + Unsplash + 持久映射缓存 |
| `services/map/` | 地图 Provider 注册表：坐标转换、无 Key 降级、瓦片配置 |
| `services/planner/normalize.py` | 用户需求 → `PlanningConstraints`（纯函数，易测） |
| `services/travel_notes/` | 游客经验适配层：`TravelNoteProvider` 抽象 + `FixtureNoteProvider`（样例，明确标注非真实数据）+ 未来真实 provider 占位 |
| `repositories/*` | 数据访问，事务边界清晰 |
| `db/models.py` | SQLAlchemy 模型 |

## 3. 数据模型

```
trips                    一次旅行（目的地、日期、人数、预算、状态、当前版本号）
  └── trip_preferences   该次旅行的偏好快照（兴趣/节奏/体力/作息/容忍度/自由文本）
  └── days               每日（day_index、日期、主题、汇总：总时长/总费用/总步行）
        └── activities   活动（顺序、类型、起止时间、停留时长、费用、理由、状态）
              └── places      地点（POI ID、名称、类型、坐标、地址、营业时间、来源、可信度）
        └── route_legs   活动间交通（方式、距离、耗时、polyline、来源、是否已验证）
  └── plan_versions      规划版本（版本号、触发方式、模型、token、耗时、完整快照 JSON）
  └── plan_revisions     修改记录（版本、操作类型、操作内容、时间）
  └── validation_issues  约束校验结果（规则码、级别、信息、关联活动）
api_usage                外部调用计量（provider、endpoint、耗时、token、是否缓存命中、估算成本）
```

设计要点：
- `places` 独立成表且带唯一 `amap_poi_id`，同一次旅行内复用，避免重复搜索。
- `activities.place_id` 外键到 `places`，保证地图/时间轴/卡片引用同一实体。
- `route_legs` 挂在 `days` 上并按 `from_activity_id → to_activity_id` 索引，与时间轴一一对应。
- 完整快照存 `plan_versions.snapshot_json`，仅用于恢复/调试，**不作为唯一数据源**。

## 4. 关键数据流：一次规划

```
POST /api/trips/{id}/plan
  │
  ├─ 1. normalize_request(trip, preferences) → PlanningConstraints
  ├─ 2. AmapClient.search_places(城市, 兴趣关键词[]) → CandidatePlace[]
  │       └─ 去重（POI ID）、缓存命中优先、限制候选总数（默认 40）
  ├─ 3. AmapClient.place_detail() 补全候选（并发上限 4，超时 8s）
  ├─ 4. LLMService.select_places(constraints, candidates, notes)
  │       └─ 结构化输出：每日选点 + 理由 + 停留时长建议 + 用餐建议
  │       └─ 校验：所有选中地点必须存在于候选集，否则剔除并记录 issue
  ├─ 5. scheduler.build(constraints, selection, candidates)
  │       └─ 对相邻点调用 AmapClient.direction() 取真实耗时（并发上限 4）
  │       └─ 按营业时间/起床时间/用餐窗口排布时间轴
  ├─ 6. validators.run(plan, constraints) → ValidationIssue[]
  ├─ 7. repository.save_plan(...) → plan_version + snapshot
  └─ 8. 返回 PlanResponse { trip, days[], issues[], usage, degraded[] }
```

**降级策略（明确可见，不静默）**：
| 缺失 | 行为 |
|---|---|
| DeepSeek Key | 返回 409 + `code=LLM_NOT_CONFIGURED`，前端显示配置指引 |
| 高德 Key | 返回 409 + `code=AMAP_NOT_CONFIGURED`；不允许用模型臆造坐标继续 |
| 路线规划失败 | 该 leg 标记 `verified=false`、`duration=null`，产生 warning；不猜测耗时 |
| 模型 JSON 解析失败 | 重试 ≤ 2 次；仍失败则该请求失败并返回可读错误，不返回半成品 |

## 5. 关键设计决策

| 决策 | 备选 | 选择理由 |
|---|---|---|
| 模型只做选择/解释，代码做排程 | 让 LLM 直接输出完整时间轴 | LLM 时间算术不可靠且不可测；分离后校验器才有意义 |
| 真实 POI 检索前置 | 让模型直接列景点 | 直接消灭编造地点；坐标/地址有权威来源 |
| 服务端代理所有付费 API | 前端直连高德 Web API | 防止服务端 Key 泄漏；可统一缓存与计量 |
| SQLite + SQLAlchemy 2.0 | JSON 大字段 / Postgres | MVP 单机零运维；表结构可查询；未来换库成本低 |
| 内存 TTL 缓存 | Redis | 单机 MVP 不需要额外组件；接口已抽象，可替换 |
| 单一规划工作流 | 多 Agent | 可调试、可测、Token 成本可控 |
| 游客经验适配层先行 | 直接抓小红书 | 无稳定可商用授权；避免法律与稳定性风险 |

## 6. 错误处理与可观测性

- 统一错误响应体：`{ "error": { "code", "message", "details" } }`；`code` 为稳定枚举，前端据此渲染不同提示。
- 外部调用统一分类：`timeout` / `rate_limited` / `auth_failed` / `quota_exceeded` / `invalid_response` / `network_error`。
- 结构化日志（JSON 行）：`request_id`、路由、耗时、外部调用次数、token 用量；**不记录密钥与手机号/身份证等个人信息**。
- 健康检查：`GET /api/health` 返回服务状态与各外部依赖的配置状态（只返回 `configured: true/false`，绝不回显 Key）。

## 7. 安全边界

1. 服务端 Key（`AMAP_WEB_SERVICE_KEY`、`AMAP_WEB_SERVICE_SECRET`、`BAIDU_MAP_AK`、`DEEPSEEK_API_KEY`）只从后端环境变量读取，永不出现在任何响应体、日志、前端 bundle。
2. 浏览器可见的只有 `NEXT_PUBLIC_*` 类变量，且高德 JS API Key 必须配置域名白名单。
3. `.env` 已被 `.gitignore` 排除；仓库只提交 `.env.example` 占位符。
4. 所有外部输入（表单、路径参数、自由文本）经 Pydantic 校验；自由文本长度受限并做提示注入防护（作为数据传入，不作为指令）。
5. 出站请求超时 10s、重试 ≤ 2、并发上限 4；对同一地点/路线的重复请求由缓存拦截。

> 地图层的 Provider 架构、坐标系处理与厂商能力核验结论见 [`MAP_PROVIDERS.md`](MAP_PROVIDERS.md)。

## 8. 已知限制（MVP 诚实声明）

- 高德 POI 通常不返回结构化营业时间 → 营业时间字段多为 `unknown` 或模型估计，校验级别相应降为 `info`。
- 高德步行路径规划不直接返回步数 → 步行距离由路径距离近似，明确标注为估算。
- 费用字段（门票/餐饮）多数 POI 缺失 → 带 `cost_source`（`poi` / `llm_estimate` / `unknown`），未知不填数字。
- 实时客流、排队时长、天气、拥堵：**不接入、不伪造**。
- 游客经验数据源在 MVP 阶段为 fixture，页面上明确标注"示例数据"。
