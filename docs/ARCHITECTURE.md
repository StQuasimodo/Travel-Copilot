# Travel Copilot — 系统架构

> 状态：v0.1（对应 MVP）

### 需求修改契约（2026-10-26）

`POST /api/trips/{id}/plan` 的 `preference_overrides` 在原字段之外支持
`daily_end_time`、`transport_modes`、`must_visit_places`、`excluded_places`、`travel_preferences`。
未提供或 null 的字段保留原值；列表 `[]` 清空选择，`notes: ""` 清空说明。
`total_budget` 仍表示整趟总预算，显式给出时切换 total 口径并清空旧人均金额。
`requirements.revised_request` 在内存合并完整 TravelRequest，检查时钟范围、时间窗、
非空兴趣及归一化地点冲突；校验失败返回 422/VALIDATION_FAILED，不写数据库或占用规划节流窗口。
规划和指令解析期间使用已提取的数据，不持有写事务；成功后在同一事务更新需求、保存行程与版本。
模型失败、指令解析失败、落库失败均不提前保存新需求。
提交前重读需求与版本，检测到变化返回 409/VALIDATION_FAILED，删除后返回 404。
这是提交前的乐观检查，不是多用户鉴权或跨进程写锁。

### 规划执行边界（2026-10-26，当前实现）

HTTP 路由 → PlanningRun → 指令编译/需求校验 → PlannerMapTools → 固定规划流水线 → 最终硬约束检查 → 原子保存。
PlannerMapTools 包括 search_places/get_place_detail/plan_route，RegistryPlannerTools 将注册表的 RouteResult 转为 RouteLeg。
主规划遵从 MAP_PROVIDER 及能力配置；高德类型码不会传给百度，地点身份不允许在同次规划混合厂商。
旧地图来源的锁定地点不能以相同原始 ID 自动映射到新来源。

锁定记录是最终行程不变量；缺失或无法排入返回 422/VALIDATION_FAILED，不替换旧版本。
指令只支持移除地点、增加检索关键词和调整整体节奏；不支持/含未执行字段/无操作时返回 422/INSTRUCTION_UNSUPPORTED。
候选名称按 NFKC/casefold/空白归一化解析；近似包含必须唯一，不凭最短名称猜地点。

PlanningRun 使用 ContextVar 贯穿单次请求；实际 HTTP 请求在尝试层预留额度，重试同样计数；
模型解析与选点共用 UsageTracker，两个地图厂商均进入地图用量。失败/取消/成功有带 run_id 的阶段和结束日志。
并行工具组失败时取消并等待其他分支结束，禁止预算错误降级成普通未知路段继续保存。
默认 PLANNER_TIMEOUT_SECONDS=150，最大170；地图/模型 HTTP 预算分别200/4。
超时504/PLAN_DEADLINE_EXCEEDED，请求预算耗尽429/PLAN_BUDGET_EXCEEDED；
进程内同一 trip 在途互斥返回409/PLAN_IN_PROGRESS，与时间窗节流互相独立。
现有前端180秒超时保留；数据库写入前再检查期限，不抢占同步 SQL。

缓存按厂商、凭据摘要、根地址及TTL策略分组，组数32，组容器最多保留1小时，实际条目仍服从自己的TTL。
请求级 HTTP 客户端在依赖 finally 中关闭；地图并发额度在同一事件循环及凭据间共享。
不将凭据、Cookie 或完整提示词写入运行日志。缓存命中不刷新实际 fetched_at。
正常路线先查相邻边，跳过活动后根据试排需求补边；未知耗时不再参加任意速度的 2-opt 评分。
这不保证全局最优；也不是持久化后台任务或跨进程协调机制。失败用量尚未形成完整的数据库运行账本。

### 校验后的一次规则修复（2026-10-26）

完整规划在 build_days 后先运行 validate_days；repair.propose_move 只从现有选点中选择一个未锁定地点，
优先恢复 MUST_VISIT_MISSING，其次处理已核实 OPENING_HOURS_CONFLICT，再补充时间不足而遗漏的地点。
日期未定不推断星期，未核实营业数据不触发修复。目标按已有负载/索引排序，在时间下界和活动数量范围内试排。
规则只提出一个跨日 move，build_days(day_indices={source,target}) 只重排两个日期，之后再次执行全行程校验。

采纳条件：原已安排 POI 全部保留；所有锁定项仍在原日；错误数量/必去缺失/营业冲突/选点遗漏的字典序评分严格下降；
不引入新的错误，不增加步行/预算/日长/时间窗/路线/营业/重叠等关键问题；受影响日期的路线全部 usable。
条件不满足则返回初排与原 issues；没有第二次试排，不因修复失败清除问题或谎报完成。
运行预算及超时异常不被捕获降级，依旧使整次请求失败并保留用户数据库原状态。

RouteMemoTools 在初排和修复间复用路线，按端点坐标/mode/city区分，返回深拷贝并重绑活动端点。
缓存不跨运行、不改变 fetched_at；没有新增 POI 搜索或 LLM 调用，新边仍受 PlanningRun 实际 HTTP 限额约束。
采用后移动理由标为 rule，清除受影响日的旧模型主题和餐饮区域提示、旧总体建议，避免旧文案与新安排矛盾。
rule_repair_applied / rule_repair_not_applied 放在既有 degraded 规划说明列表，避免改动历史快照形状；
DegradedFeature 现在明确包含规则调整而非仅失败降级。前端 planningNotice 映射产品标题和语气。
现有手动移动/删除、锁定、补日期接口不执行这一跨日修复，保留用户编辑语义。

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
- 时间轴、地点、路线与费用的当前状态以关系表为准；完整快照存 `plan_versions.snapshot_json`。
- 活动经验暂随当前版本快照持久化，不新增表或迁移。读取按 day_index、activity.key、地图 provider、POI ID 四项匹配恢复 `Activity.evidence`，损坏的单条证据跳过；不从快照覆盖时间轴。
- `ExperienceEvidence` 增加可空 note_id / provider_id 追溯字段，旧数据不填造 ID；`source=travel_note` 表示经验适配器返回，不能等同地图核实。
- 快照缺少证据时保持空；本地移动、删除与补日期把保留活动的证据写入新版本。重新规划无笔记时不会回填旧版本证据。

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
  ├─ 5b. evidence.attach_evidence：仅从适配器返回关联地点的记录，不使用模型生成的证据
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
| 游客经验适配层先行 | 直接抓取社交平台 | 无稳定可商用授权；避免法律、风控与稳定性风险 |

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

## 审计补充：请求与自然语言重规划

前端 `lib/api.ts` 在浏览器使用同源 `/api` 代理；服务端组件必须使用绝对地址，
优先取显式的 `NEXT_PUBLIC_API_BASE`，否则使用 `BACKEND_PROXY_TARGET` 或本地后端默认地址。
各业务方法只传相对资源路径，避免重复添加 `/api`。
图片 hook 以关键词缓存请求 Promise，每次 effect 独立订阅，支持 StrictMode 重放与重新启用。

自然语言重规划解析出的 `remove_poi_ids` 和 `add_keywords` 必须传入规划流水线，
在候选过滤、选点、确定性排程与校验之前生效。附加关键词仅更新请求内容，
不能清空已解析的必去地点约束。规划触发类型在版本递增前确定，并在持久化与响应中保持一致。
本轮验证与尚存编辑流程问题见 [AUDIT.md](AUDIT.md)。

### Trip Setup 约束实施

`planner/policies.py` 集中实现名称归一化、风格检索词和交通选择纯函数。
候选召回优先保留必去地点并过滤排除名称；用户风格及自然语言补充词参与真实检索。
模型输出校验后补入遗漏必去项；节奏上限只裁剪可选地点，不静默裁掉必去或锁定项。
排程逐地点试排，超过每日结束时间则撤回该地点及其通勤、用餐和休息，报告无法排入的地点。
自然语言修改使用行程骨架中的 POI ID，并兼容已有完整名称；不再把名称直接当作 ID 过滤。

数据库重规划采用 ORM 级联清理旧 days/activities，避免批量 SQL 删除后残留已加载对象。

### 手动编辑重排

`TripEditor` 在编辑前保存路线快照，删除/移动完成后用 `reschedule.py` 对受影响日期
重新计算时刻，保留用户顺序与活动时长；生成的交通活动不参与手动移动的邻接计算。
删除分段游览地点会同时移除同日同地点的后半段。
路线只在同日、同方向和同端点匹配时复用；首次出发已有住宿路线也计入耗时。
新路段写入 `EDIT_ROUTE_NOT_CACHED`，距离、时长、几何均不编造；校验与降级提示明确说明
未知交通尚未计入时间轴。重新生成行程才能重新请求地图路线，本地编辑不会产生 API 费用。
编辑超时返回 422 并回滚事务；成功才写入新版本、修改记录、汇总与校验结果。
重载行程从版本快照恢复降级提示；读取路线按日期隔离，避免跨日相同活动 key 串线。

### 预算口径归一化

TravelRequest 的 budget_scope 与 budget_per_person 保留原始用户意图，
在输入边界按总人数换算 total_budget。数据库 Trip 保存换算总额，TripPreference
保存口径和原始人均金额；回读重新校验一致性。提示词和预算校验器都读取统一的总金额，
列表/概览继续显示整趟总预算，并补充人均换算说明。旧接口和旧数据默认 total。
前端 `npm test` 包含表单预算契约与金额精度测试，不依赖新增测试框架。

### 相对日程与日期空值

TravelRequest 允许日期为空，但 duration_days 必须明确；给返程日期时出发日期不能缺失。
日期空值贯穿 PlanningConstraints、ScheduledDay、Itinerary、TripSummary、Trip/Day 存储，
不会借用今天或固定哨兵日期。day_index 继续承担日程和地图联动的稳定标识。
模型和本地编辑共用 dates_unconfirmed 提示，日历相关信息保持未核实。
SQLite `_migrate_optional_dates` 检测旧非空约束，复用逐表事务重建，保留外键并恢复
foreign_keys；发现未知数据结构时停止。前端按 nullable 类型处理日期显示和排序。

### 日期确认编辑

`planner/dates.py` 处理日期绑定，`DateEditor` 采集输入，页面层通过 lib/api.ts 提交，
与其他变更共享 inFlightRef，失败保留输入。该操作不复用模型或地图调用链。
日期输入与范围校验、本地排程和规则检查均在数据库写入前完成；写入新版本与修改记录
由原 Session 事务统一提交，异常会回滚。草稿不创建规划版本，同日期请求不重复写入。
PlanValidator 在日期明确且每周休息信息经过验证时检查营业日；不会推断节假日。
日期变化后，dates_need_verification 随版本快照保存，并在本地编辑时继续保留。


## 游客经验活动证据链路（2026-10-25）

`gather_candidates` 最多对 12 个候选地点查询经验，每地点最多 2 条，
检索得到的笔记同时提供模型上下文与活动证据。关联时要求返回的 place_name
与检索地点名称归一化一致，且保留地图 provider 与 POI ID 命名空间；不确定匹配不挂接。
这是检索关联，不是地理同一性、客流、预约、营业或内容真实性的核实。

`planner/evidence.py` 从适配器对象保留来源标签、provider_id、note_id、发布日期、获取时间、
原链接、来源数量、矛盾标记和样例标记，模型输出不参与生成这些字段。
fixture 级别或记录级别任一标记为示例，最终都标示例并把独立来源数量归零。
HTTP/HTTPS 之外或含 URL 凭据的来源链接不进入可跳转字段。

只查询到的笔记才会展示；无提供方、关闭、无匹配、未查询到的候选不补造记录。
查询部分失败时保留先前成功结果并返回 travel_notes 降级提示。
已有 fixture 与 disabled Provider；用户导入资料独立存储并参与规划参考。


## 历史版本恢复契约（2026-10-26）

- GET `/api/trips/{id}/versions` 返回元数据；GET `.../versions/{version}` 返回已验证快照、当前版本、state_token 和差异。差异方向为当前 → 历史安排，跨日移动显示移除/新增。
- POST `.../versions/{version}/restore` 要求 expected_current_version 与 state_token（SHA256 当前版本/需求/安排）。写锁下重新比较，过期返回 409。
- versions.py 负责快照完整性、需求恢复、缓存路线过滤、本地排程及校验；repositories 层写入全新版本、需求与恢复来源 revision，事务失败整体回滚。
- 新快照包括完整 request，允许恢复后清空后填住宿等可选值；旧快照没有 request 时保留当前需求和日期，不推测历史需求。
- 锁定状态改变亦生成版本；相同锁定值无操作。恢复共享规划的进程内在途保护，不宣称跨进程协调或鉴权隔离。
- 采集时间从 SQLite 读出时补 UTC，保持首次响应与刷新一致；GET 详情读取最新快照用量与示例标识。

## 规则需求澄清（2026-10-26）

GET `/api/trips/{id}/requirements/review` 不写库、不调用外部服务；返回 current_version、state_token、至多 3 个带 overrides 的问题。
工作台主动检查、用户选答，提交原 `/plan`，可选 expected_current_version/state_token 必须成对提供；失配或行程变化在规划前拒绝。
clarifications.py 为纯规则，UI 未答默认 keep；回答不单独保存，沿用需求与新方案的原子提交。不是模型对话或持久化澄清会话。

## 用户导入资料（2026-10-26）

新 imported_experiences 表独立于行程，SHA256(归一化城市/地点+原文)作主键，实现重复提交幂等；标题/出处以首次保存为准。
POST/GET `/api/experiences` 导入与分页查询，GET/DELETE `/{id}` 读取全文/移除，均不请求外部来源或模型。
请求限制原文 20000 字符；出处仅 http/https、无认证信息/常见访问令牌，日期需时区；不抓取 URL。
规划在外部调用前读取同城最近 200 条；imported_payloads 对真实候选精确归一化同名关联，每个候选最多 2 条。
资料作为不可信数据传入已有选点参考、挂接到活动 evidence；不转换为 POI/票价/路线/营业字段。
用户导入与外部 Provider 独立，disabled 关闭外部检索但不关闭自有资料。移除影响后续规划，历史快照保持原文引用。

## 分类费用填报契约（2026-10-26）

GET/PUT `/api/trips/{id}/budget` 使用独立 trip_budget_estimates 表（trip_id 外键级联、currency、amounts JSON、revision）。
金额均表示整趟所有人；activities/meals/transport/lodging/other 支持 null 或 0–1000000（最多两位小数），拒绝 bool/字符串/非有限数。
报告仅合计纳入预算的同币种分类填报，不叠加地图费用；排除类别保留原值，未知不置零。
state_token 摘要包含当前完整需求/方案版本、已存币种/金额与费用 revision。PUT 在写锁下复核，过期 409，事务失败回滚；同进程规划中 409。
费用是独立填报，未生成 PlanVersion，也不改排程；恢复方案只恢复原有需求和安排，当前费用记录保留，币种变化时原金额仅作对照。
已填报小计超预算按 Decimal 比较到分；所有纳入类别均填报才返回 difference，表示预算与填报额的差额，非实际余额。
原行程的预算 validator 及每日小计/TripSummary 也统一排除异币种费用，超支去掉 2% 容差，使用实际币种名称。
这是费用补全/核对模块；尚无自动采价、汇率或按分类金额重新选点优化。

## 已填报费用进入选点（2026-10-26）

POST `/api/trips/{id}/plan` 新增成对字段 `use_budget_estimates=true`、`budget_state_token`，默认不启用。
BudgetReport 增加可选 planning_budget，含总预算、已填报固定小计、未知固定类别、游玩购物参考上限、超支和费用 revision。
budget_allocation.allocate_budget 是纯函数：只读同币种整趟所有人金额；扣餐饮/其他及被包含的交通/住宿，activities 为上限，不重复扣减。
预算未知/不限、异币种和全未知填报不生成分配；固定小计超过总预算拒绝启动，按分精度计算。
API 在外部调用前校验费用摘要（已含 trip_id），提交前取得行程写锁并重新比较完整需求/版本/费用摘要；变化 409、失败回滚。
流水线在现有候选复用之后按报价排序，不删候选，保留未知/异币种记录。上下文传到 LLMService → prompt，不新增外部请求或自动重试。
候选报价显式包含币种、实际地图 provider 和 basis=unknown；模型不得据此推算每人/团体总价、儿童优惠或汇率。
PlanningBudgetContext 写入 PlanResult.snapshot 和 TripDetail.planning_budget；degraded 的 budget_allocation_applied 记录当时使用的金额。
这实现显式费用参考下的选点，不是保证满足总开支的全局优化；历史快照里的费用参考与当前独立分类填报可不同。

## 分类费用出处与快照（2026-10-26）

SaveBudgetRequest.evidence 是可选的 category → BudgetEvidenceInput 映射，字段 source_label、source_url、checked_on（严格 ISO 日期）、note。
BudgetCategory.evidence 返回服务器记录的 recorded_at 和固定 verification=user_reported；不接受客户端伪造核实状态/记录时间。
新表 trip_budget_provenance 按 trip_id 级联保存 JSON，和原金额/revision 在同一事务提交；无旧表改列/重建。
省略或 null evidence：保留金额/币种未变的出处，金额变动自动移除旧关联；显式映射整体替换当前来源，{} 清空。未知金额关联出处返回 422。
元数据包含在费用 state_token 中；来源修改即使金额不变，也会触发过期检查。原子失败不改变金额、出处或 revision。
PlanningBudgetContext.amounts/evidence 保存当时参考金额/来源；TripDetail、PlanVersionDetail 均返回快照。恢复安排复制旧参考元数据，当前填报独立保留。
LLM 提示词序列化显式排除 amounts/evidence，只传原费用分配参数，避免向模型额外发送用户链接/备注。
出处 URL 仅支持无账号密码/常见访问令牌的 http(s)，不访问 URL；全部来源仍为用户提供、未独立核实。

高德 v5 报价读取 business 优先、旧 biz_ext 兼容，保留实际字段注记；无效、非有限、超限、零和非单值价格保持未知。
百度使用独立 baidu_poi CostSource；读取旧百度行会把误写 amap_poi 纠正为百度来源，原表/历史 JSON 不做批量重写。
POI 字段来源记录按实际 provider/坐标系统保存，费用 confidence=unknown，避免「来源有记录」被误当成实际售价已核实。

## 费用计价与适用期契约（2026-10-27）

BudgetEvidenceInput/Record 向后兼容新增 pricing: BudgetPricing | null、valid_from/valid_until: date | null。
BudgetPricing 为 {unit: person|person_day|room_night|ride|item, unit_price, quantity}；数字严格校验、最多两位小数，数量 (0,10000]，单价 [0,1000000]，乘积最多 1000000。
服务端用 Decimal(str(...)) 乘积 ROUND_HALF_UP 到分，客户端按整数分/百分数量用 BigInt 同口径计算；不接受客户端声明的 total。
保存时验证换算结果等于该类整趟金额；无 pricing 时仍为原总额方式。新字段复用原来源 JSON，无数据库迁移。
BudgetCategory.applicability = unknown|travel_dates_unknown|partial_range|within_range|outside_range。
仅完整双侧范围且覆盖 request.start_date 至 resolved_end_date 时 within_range；单侧不违反边界仍 partial_range；核对日期不参与匹配。
BudgetReport.planning_blockers 列出纳入类别的已知范围冲突。planning_context 在外部调用前按实际合并后的需求重算，422 保留旧状态；不受前端禁用按钮是否被绕过影响。
不匹配仍允许保存和对照，不删除费用，不影响普通规划。快照复用既有 evidence，保留当时单价、数量与范围，恢复不覆盖当前填报。

## 分类多笔费用契约（2026-10-27）

BudgetCitationInput 复用出处与严格日期/URL 校验；BudgetEvidenceInput 增加默认 []、最多 20 笔的 BudgetLineItem 列表。
BudgetLineItem = 引用字段 + label（1–80）+ pricing（BudgetPricing|null，未知）+ usage_start/usage_end（可选成对日期）。不允许多余 currency、total、verification、recorded_at 或递归 line_items。
费用币种继承分类，单笔 pricing 和 line_items 不能同时存在。每笔 pricing.total() 按 ROUND_HALF_UP 到分，再加总，上限 1000000，已知部分也受上限约束。
全已知要求 BudgetAmounts 对应字段等于汇总；含任一未知价格则必须为 null。原「未知金额不能有出处」规则仅对无多笔明细的旧方式继续生效。
BudgetCategory.line_items_known_total 返回明细已知小计（全未知为 null，明确零为 0），line_items_complete 区分无明细 null/有未知 false/全已填 true。
BudgetReport.known_total 以分类总额优先，未知总额时只取该类明细已知小计，不重复相加。完整性与 difference 仍要求每类总额已知。
allocate_budget 同样为未知固定类别预留其已知小计；fixed_partial_categories 标记部分填价的标准类别，fixed_unknown_categories 仍表示余下未知。游玩购物未知部分不被当作明确上限。
item_applicability 先确认使用期在旅行内，再比较该笔价格适用期；无使用期按整趟。类别适用性汇总优先冲突/日期未定/未知/单侧/覆盖，不用完整记录掩盖未知。
状态摘要包含全量明细，金额与明细原子保存；旧客户端省略 evidence 时保留未变金额对应的明细（包括未知总额）。显式映射仍整体替换，历史引用独立。
不新增表/迁移、环境变量或依赖；复用来源 JSON 和版本快照。PlanningBudgetContext 即使金额未知也保留纳入类别的明细；提示词仍排除 evidence/amounts。

## 导出快照与单文件 HTML（2026-10-27）

GET /api/trips/{id}/export?include_budget=true|false → TripExportSnapshot {schema_version:1, exported_at, detail:TripDetail, budget:BudgetReport|null}；不需要地图/模型依赖，Cache-Control:no-store，草稿/空活动 422，缺旅行 404。
repositories.exports.begin_read_snapshot 在首次 SELECT 前显式 BEGIN，补足 sqlite3 legacy 事务模式的只读行为；服务在同一 SQLite 快照中构建详情与可选预算。并发提交测试证明后读费用仍来自相同快照，无写锁/版本提升或后台文件存储。
页面通过 lib/api.getTripExport 读取，TripExport 只管选择、纯 HTML 生成、Blob URL 和展示。加载/错误/空状态明确，成功提供隔离 iframe 预览及 download 链接；选项/本页已知版本与费用状态变化会移除旧预览。
frontend/lib/trip-export/ 按 document / activities / budget / html / styles / runtime 拆分；模板只渲染选定字段，无整份 JSON、状态摘要、用量、服务地址或凭据嵌入。分类费用选项不影响行程原有活动报价/总预算，它控制附加分类填报与当时选点参考。
所有用户正文/属性转义；source URL 校验协议、账号密码和常见 token 参数；静态脚本不接受用户代码，不用 innerHTML/eval/外部资源。随机 128-bit nonce CSP 默认拒绝资源，脚本/样式仅允许本文件 nonce。预览不授予 allow-same-origin。
打印通过 beforeprint/afterprint 临时展开/恢复详情，打印 CSS 显示所有导出日期/活动；JS 关闭时仍有全部日期与原生 details，打印前用户需自行展开详情。
不打包地图瓦片、在线图片或供应商 Key，不发布在线共享链接；离线操作不调用 API、不改服务器行程。

## HTML 导出范围投影（2026-10-27）

前端 TripExportOptions 增加可选 dayRange:{start,end}|null，使用原零基 day_index；不进入服务端 DTO 或请求参数，仍读取同一完整只读快照。
selectExportDays 校验整数、顺序、连续可用索引与非空活动；scopeExport 以新对象投影 itinerary.days、issues 和经验示例标记，不修改响应/预算/原计划。
部分日期仅保留相应 day_index 的问题与全局问题；移除没有按天结构的 degraded 和 overall_advice，不靠自由文本猜测归属。全局问题标整趟口径，所选日期的真实示例标记重新判断。
原 summary/request、费用报告和当时预算参考独立保留；页头区分原行程长度和导出范围，选取原保存日期，费用区显示整趟范围警示，不重新估价/分摊。
TripExportRange 在请求前检查当前选择，buildTripHtml 在新快照上再检查；缩短/缺失快照导致错误，无静默 clamp。文件名追加 -D起-D止，不影响未指定范围的旧文件名。
独立 HTML 只包含已选天数 DOM；原静态脚本无需更改，全部日期/筛选/打印都只操作已输出 DOM，不可能通过切换显示其他天。

## 本地导出内容选择（2026-10-27）

TripExportFields 只管理展示回调；options.ts 定义默认/精简预设与费用父子约束，TripExport 经页面既有 onPrepare 读取快照。exportIncludesBudget 同时驱动 API 参数和 buildTripHtml 的选项归一，防止父开关关闭而历史费用附件仍写入。
TripExportOptions 新增可选 includeCosts/includeRequirements/includeContacts/includeNarratives；缺省按旧内容兼容，仅为客户端导出配置，不改数据库或服务端 DTO。
document.ts/activities.ts 按字段决定是否渲染 HTML，未选内容不进入 DOM、脚本或原始 JSON；不改共享快照。关闭规划原文仍输出结构化规则级别/日期、标准降级标题、来源和未知状态，不将省略解释成问题已解决。
默认/精简预设以局部 patch 应用，保留 dayRange；选项变化沿用原有 artifact 清空与 Blob URL 生命周期。无新增后端操作、网络数据源或公开文件托管。
这是内容选择而非自动隐私检测；日期、活动名称和地址必定保留，费用附件/经验/自由说明的关联内容只有用户关闭对应字段才不渲染。

## 行前核对与人工记录（2026-10-27）

preflight_rules.py 为纯确定性规则，输入 TripDetail 与 BudgetReport，输出分类核对项，不读自由文本作预约事实；preflight.py 负责一致读取、指纹/状态摘要与人工记录保存，repositories/preflight.py 仅操作数据库，api/routes/preflight.py 暴露 GET/PUT /api/trips/{id}/preflight。
TripPreflightChecks 对应 trip_preflight_checks：trip_id 主键/级联外键、revision、checks JSON，记录 item_key→{fingerprint, checked_at}；启动沿用 Base.metadata.create_all 创建缺失表，未重建已有业务表。单次 PUT 只修改一个由当前清单生成的哈希键，不接受客户端注入核对项/备注/原始事实。
GET 首次 SELECT 前显式 SQLite BEGIN，需求/行程/费用/核对记录同一快照。PUT 先 mutation_guard，再数据库行程写锁（显式保留 Trip.updated_at），过期比较与写入同事务；失败整体回滚、重复同状态不改 revision/时间。响应 no-store，无外部调用。
每项指纹包含当前方案事实与该项输出，费用项额外含分类费用摘要；generated_at 不进方案指纹，因为既有费用写锁可能更新底层 Trip.updated_at，它不是安排变化。全报告 state_token 包含方案、费用、全部项指纹和记录 revision/内容，规则文本变化也拒绝旧请求。
方案/需求变化会使先前人工记录失效；费用/出处变化仅使费用项失效。返回 needs_recheck 与上次 checked_at，不把失效勾选计入 checked_count；恢复历史另存新版本，不能复活过去的勾选。写入时裁掉不再存在的项键，避免随历史无界增长。
factual_status=unknown/conflict/reference 与 checked 独立，人工勾选不会重排、改变来源 verified、清除问题或改预算约束。当前 HTML 导出 DTO 不包含此表和记录。
前端 PreflightChecklist 为展示组件，lib/preflight.ts 仅筛选和上下文标识；页面持有服务端状态并调用 lib/api.ts。已保存上下文变化后隐藏旧报告，写失败保留旧状态并要求刷新，清单/工作台版本不符时禁止定位。

附带修复：map/__init__.py 的注册表、planner/__init__.py 的规划导出和 llm/__init__.py 的模型服务改为按需加载；TYPE_CHECKING 保留静态类型入口。此前导入 map.resources/planner.runtime/llm.usage 也会提前加载整条上层调用链，造成冷启动循环导入，pytest 的预加载顺序曾掩盖此问题。六个独立进程导入/OpenAPI 测试与 Uvicorn HTTP 冒烟覆盖此边界，公开包导出保持兼容。

## 导出只读核对附件（2026-10-27）

TripExportSnapshot 保持 schema_version=1，新增可空 PreflightExportSnapshot。GET export 增加 include_preflight=false，与 include_budget 独立；两个附件均在最初显式 SQLite BEGIN 后生成。preflight.report_from_snapshot(session,detail,budget) 复用当前详情/费用，各读取一次，避免重复拼接；内部人工记录读取仍处同一快照。
PreflightExportItem 从 PreflightItem 排除 key/activity_key/message，只输出结构化类别、标题、级别、day_index、factual_status、checked/checked_at/needs_recheck。没有写入令牌/指纹，行程与清单版本相同；服务端不保存文件、变更核对记录或请求第三方。
include_budget=false 且 include_preflight=true 时仍在服务端读取费用以正确计算清单及指纹，响应 budget=null。清单费用类别是否进入本地 HTML 受前端分类附件选项约束；这不是多用户数据隔离或 API 字段级授权系统。
前端 lib/trip-export/preflight.ts 在渲染前按日期和费用选项裁剪，保留整趟项并重新计数，不输出隐藏 JSON 或规则原文；preflight-runtime.ts 为固定只读筛选脚本，没有记录写入、网络、存储或动态执行。
清单/行程版本不符或请求附件缺失在文件生成前失败。默认和精简预设均 includePreflight=false，旧调用不改变原内容/URL；明确开启才添加 include_preflight=true。
TripExport 的 preflightState 接收页面核对摘要，只影响内部失效机制，不嵌入文件。来源状态变化立即隐藏/清除旧 artifact 并释放 URL，同时保留选择和面板；请求序号防止晚到响应恢复已失效内容，手动选项改变也推进序号。
打印 CSS 覆盖清单筛选产生的 hidden，使所有已附带项可见并隐藏筛选控制。未输出的项不在 DOM 中，无法被打印或筛选找回。该附件为只读导出状态，不提供离线修改或同步协议。


## 出行执行视图与完成进度（2026-10-28）

GET/PUT /api/trips/{id}/execution 分别返回一致快照和更新一项自报完成记录。schemas/execution.py 定义严格输入/输出，services/execution.py 组合详情、指纹和进度，repositories/execution.py 负责存储；不进入规划工具链、不请求地图或模型。
TripExecutionProgress 对应 trip_execution_progress（trip_id 主键/级联外键、revision、completions JSON），仅保存哈希项标识及 {fingerprint,completed_at}。启动沿用 create_all 建缺失表，不修改旧业务表列。GET 在首个 SELECT 前显式 SQLite BEGIN；PUT mutation_guard + repositories/trips.lock_saved_trip 数据库写锁后重读/比较状态，提交在路由控制。预核对复用同一锁方法，保留行程 updated_at 和版本。
进度只对应当前已保存方案的非 transit 活动，身份包含原 day_index 和 activity.key。整份方案指纹排除 usage/planning_budget/generated_at，独立费用写入不会重置完成；需求、日期、方案版本或安排变化会将旧记录标为 needs_recheck 并保留上次时间，恢复历史也生成新版本，不能复活旧记录。状态摘要包含方案、合法项、记录及 revision，拒绝旧标签页覆盖；同状态幂等，写入裁掉已不存在项。
前端 /trips/[id]/go 在页面经 lib/api.ts 读写服务端状态，ExecutionDay/NavigationLinks 负责展示及局部日期/交通方式选择；lib/execution.ts 按已保存顺序选首个未完成项，不推断当前位置、当前日期或实际到访。保存失败不乐观完成，需刷新后恢复操作；请求序号阻止晚到响应污染新页面。
lib/place-navigation.ts 仅生成高德公开 HTTPS URI，不使用 Key：核实 source/provider/confidence、数值范围和坐标系；GCJ02 直用、BD09/WGS84 复用现有坐标转换。示例/无效/来源冲突地点不给链接。导航不指定起点，由外部地图确认；URL 仅含目的地及 URI 必需选项，无行程编号/需求/费用/令牌。外链隔离 opener/referrer。转换是近似变换，目的地入口仍须确认。
出行完成与行前 checked、事实 verified、原校验相互独立。本轮未修改 HTML 导出契约，离线 HTML 不附带出行进度、不写回数据库。


## 导出出行进度附件（2026-10-28）

TripExportSnapshot 新增可空 ExecutionExportSnapshot，GET export 增加 include_execution=false，原 schema_version=1 兼容。ExecutionExportItem 明确列出 day_index/title/start_time/end_time/completed/completed_at/needs_recheck，不含 activity_key、state_token、fingerprint、revision 或自由说明。
execution.py 提取 report_from_snapshot(session,detail)，原 read_report/save_report 仍通过相同逻辑计算有效期/摘要；exports.execution_attachment 复用已读详情并映射当前活动名称/时间，和费用/核对同处首次 SELECT 前显式 BEGIN 的 SQLite 读取快照。未勾选不读取进度；仅勾选执行附件且关闭费用/核对不读取费用。多个附件共用一次详情/费用读取，保持原有效期规则和零写入。
前端 selectExportExecution 按原 day_index 范围裁剪、校验请求附件存在及版本一致，executionHtml 只渲染允许字段；execution-runtime.ts 仅本地 DOM 筛选，数据不进入脚本/JSON，不定位、不写存储、不请求外部资源。打印 CSS 恢复所有已附带进度，无 JS 时控制隐藏、全部记录可读。
TripExport 新增 includeExecution 与内部 executionState 失效标识；出行页面独立调用 lib/api.ts.getTripExport 并在获取/保存/失败状态下保护操作，保存或刷新导致摘要变化即隐藏旧 artifact、释放 Blob URL，选择不重置。工作台也支持显式勾选，导出始终为生成时固定快照，暂无跨标签页推送/自动更新。


## 实付账本与出行复盘（2026-10-28）

新增 schemas/repositories/services/api/routes/expenses.py 和 TripExpenseLedger（trip_expense_ledgers：trip_id 级联外键主键、revision、entries JSON、reflection）。费用估算与实付无自动覆盖/叠加关系，方案历史不保存或恢复账本；现有 create_all 建缺失表，不改旧表列。
services.expenses.read_report 在首个 SELECT 前 begin_read_snapshot，共用 Session 读取 TripDetail、BudgetReport、execution.report_from_snapshot 和账本，输出人工进度数、逐币种支出/退款/净额、当前分类估算对照。状态摘要覆盖方案（排除 usage/generated_at）、预算摘要、完成摘要、账本 revision/内容和备注，避免新估算/新方案/新进度下仍覆盖旧账本。
写入先 mutation_guard，再 lock_saved_trip 保留版本/updated_at、expire_all 后重读并比摘要。每次只创建/编辑/移除一笔或修改备注，缺失记录不创建替代，跨行程 ID 不可操作；事务提交在路由，失败回滚。同内容编辑/备注无 revision/时间变化；POST 不自动重试，旧摘要拒绝重复提交。
每笔由 Pydantic 校验明确币种/类别/类型/金额/可空发生日，整笔金额最多两位小数且按 Decimal 精确检查，聚合使用 Decimal。无记录时汇总为 null，明确零与退款抵消为零保持已知。各币种独立，不做汇率或最小货币单位校验；币种仅三位大写字母格式，不代表核实支付币种。
比较只参考当前已保存分类估算，不把 POI 报价当实付或原始预订价；included_recorded_net/budget_excess 仅需求纳入类别/当前预算币种，其他币种与类别仍保留在账本汇总。退款不自动关联支付，负净额提示漏记，不能生成可用余额或账本完整率。
前端 recap 页面持有服务端状态，经 lib/api.ts 获取/写入，ExpenseForm/ExpenseList/ReflectionForm/RecapSummary 展示与局部输入，lib/expenses.ts 做确定性输入校验/筛选/日期范围提醒。加载/写入序号阻止晚到响应，失败保留输入并要求刷新，保存中阻止重复；不乐观伪成功。


## 财务/复盘只读导出（2026-10-28）

TripExportSnapshot 新增可空 ExpenseExportSnapshot 和 ReflectionExportSnapshot，GET export 新增 include_expenses/include_reflection，均默认 false，schema_version 保持 1。services.exports.expense_attachments 只有显式开启任一时读取一次 trip_expense_ledgers，复用已读详情版本，和其他附件同一显式 SQLite BEGIN；不调用完整 RecapReport、不重复读取详情/估算或泄出摘要。单独复盘不解析账本明细，单独账本不附复盘。
ExpenseExportItem 精确允许 category/title/kind/amount/currency/occurred_on/note，Reflection 仅 text；无条目 ID、保存时间、revision、令牌/指纹。服务端不计算全账本小计进入 DTO，避免客户端裁剪后仍带出范围外财务总额。ExpenseEntry 校验复用既有人工输入边界，不改变记录、来源或原事实。
前端 expenses.ts 验证请求附件存在及版本一致；selectExportExpenses 依原日历发生日筛选，整趟保留全部，部分日期未定拒绝，未知/范围外记录排除。expenseFileTotals 先转整数分再分币种汇总，所有小计仅输出项；不会换汇/叠加估算或分摊整笔支付。validateReflectionScope 仅允许整趟个人复盘，页面请求前与文件生成时复核。
includeExpenses 受 includeCosts 父开关且默认 false，includeReflection 为独立主动原文选择；两者默认/精简关闭。renderer 不嵌原始 JSON、用户文本经转义，expenses-runtime.ts 仅在文件 DOM 上按币种/类型筛选，不重算或改变小计，无存储/网络/写回。打印 CSS 恢复所有已附带财务行。
TripExport 的 recapState 只用于 artifact 失效，不输出到文件。复盘页经 lib/api.ts 读取快照，保存/失败/刷新/摘要变化清除旧文件并释放 URL，保留选择，请求序号阻止晚到结果；不导出尚未保存实付/复盘草稿。文件固定记录生成时状态，不跨标签页自动同步。


## 局部日期与时间窗执行（2026-10-29）

schemas.place.ScheduleWindow 定义严格同日 HH:MM 开始/结束，Activity.schedule_window 默认为 null。ORM activities 新增可空 JSON 列，由 _ensure_activity_schedule_window 使用幂等 ALTER ADD COLUMN，无表重建/回填；repositories.trips 保存/读取元数据，旧版本缺失按 null，版本对比 VersionActivity 包含该窗。
services.planner.scoped_schedule 在内存克隆日程，按来源 day_index+key 定位单个活动，拒绝锁定/分段/重复目标，重排来源/目标日，未影响日保留。精确开始时钟由代码加既有 duration 得到窗结束，手动输入窗必须容纳完整活动，不缩短或编造停留时间。reschedule_day 共享执行窗，用于局部/原本地编辑/改期/版本恢复；已知营业冲突或新严重规则冲突拒绝保存。新方向路段无法复用时保留未知及对应 provider/坐标系，不逆用旧路径或估零。
GET schedule 首查前 SQLite BEGIN；POST 共享 mutation_guard，锁行程（保留 updated_at 后读当前），比版本及 versions.state_token，bump_version 另存新版本和 SCHEDULE_ACTIVITY 修订，同状态幂等。事务由路由提交，写失败回滚；服务返回新安排/校验/来源提示，估算/账本/人工记录不被覆盖，但记录指纹随版本变化需重核。
LLMInstructionResult 新增 schedule_activity 字段并禁止未识别字段，编译时拒绝混合操作/歧义/缺目标。plan 路由解析后局部调用同一执行器，不进入 POI检索/选点；parse usage 复用当前 PlanningRun，异步调用前释放读事务，保存前重比摘要，并在 commit 前再次检查 deadline，超时即回滚。完整重规划有窗时拒绝直到用户明确清除，避免默认调度器忽略人工约束。
前端 ScheduleEditor 只管理局部输入/展示，页层经 lib/api.ts 读取保存；busy/ref 防并发，错误保留输入并要求重新读取，报告与工作台版本不符禁止提交并可刷新工作台。时段元数据在时间轴/出行页/版本对比/HTML 中明确标用户计划，仍不表示独立核实。


## 手工交通、住宿与预约登记（2026-10-29）

新增 trip_reservations 按行保存 kind/title/status/timezone/starts_at/ends_at/location/note/可空 day_index+activity_key/UTC审计时间，trip_reservation_registers 保存独立 revision 和可空 plan_timezone；均按 trip_id 级联删除，由 create_all 建缺失表，不重建旧表。记录不进入方案历史，改期/全局规划/历史恢复不改预约原日期，不与费用估算或实付账本自动互写。无新依赖/配置，未操作用户库。
接口 GET/POST /api/trips/{id}/reservations、PUT/DELETE /reservations/{entry_id}、PUT /reservations/timezone。GET 首查前 begin_read_snapshot；写入共用 mutation_guard、保留 updated_at 的行程写锁、重读后比摘要，摘要覆盖当前详情、记录、登记册 revision 和行程时区。返回与新读回一致；SQLite 丢弃的审计 tzinfo 显式规范到UTC。同内容无新修订，过期409、缺记录404、非法输入/超过100条422；异常整笔回滚，事务由路由提交。CORS 明确允许既有及新增 PUT 接口。
时间是严格 YYYY-MM-DDTHH:MM 本地钟表值加明确 IANA 时区；开始结束同时为空或同时填写，结束晚于开始，允许跨日。ZoneInfo 转UTC比较；夏令时重复/不存在的记录时间拒绝，不默认选择 fold。记录时区和用户明确保存的行程时区分开；后者未填/计划日期不完整时不对照计划，缺日期不补日历。计划钟表遇夏令时歧义给出未完成对照提示。
services/reservation_rules.py 纯函数对照：未取消的同类占用记录间重叠（住宿只和住宿比较）、交通与非交通计划活动重叠、关联活动不存在/预约窗未完整覆盖、完全在行程日期外；未知时间/待确认/交通接驳与安检未知保留提示。无重叠不等于可行，不估算候车/机场缓冲或更改排程；记录状态均 user_reported。交通/住宿不绑定单个游览活动，其他预约可关联唯一 day_index+activity_key，移动活动后要求用户重新关联。
preflight.report_from_snapshot 在同一事务读取预约，追加独立人工核对项（无备注/地点原文），自报已确认仍 factual_status=unknown。手工记录项指纹含预约摘要，记录/时区/方案变化后需重核；原费用/地点/路线项保持各自规则。默认 HTML 不读/附完整记录；显式 include_preflight 时会出现核对项中的记录标题、事实状态及人工核对状态（不附规则原文），不包含完整预约备注/地点、条目ID或写入令牌。自由文本不会自动脱敏。

手工预约核对项为整趟旅行项，选择部分日期并主动附带核对清单时同样会附这些标题与核对状态；不需要分享时取消附带清单。


## 可移植单趟备份与新行程恢复（2026-10-29）

新增 schemas/backup.py、repositories/backups.py、services/backups.py/backup_validation.py/backup_copy.py、api/routes/backups.py。文件envelope为format=travel-copilot-backup、schema_version=1、exported_at、data、checksum；data含原行程ID/创建与更新时间、TravelRequest、当前Itinerary/版本号、全部BackupVersion/Snapshot及修订、可空分类填报/出处、独立实付账本/复盘/预约/时区和人工记录。未输出环境配置/服务认证/登录状态、全局经验库、孤立POI缓存/图像缓存或整库文件；备份不是系统数据库镜像。
GET /trips/{id}/backup 首个SELECT前begin_read_snapshot，当前行程、版本及独立表共用同一事务，读取不加写锁、不改更新时间。出口字段使用显式Pydantic允许列表，不导出任意表。checksum为排除checksum字段的规范化模型JSON（UTF8、排序键、紧凑分隔）SHA256；只检测一致性，不认证文件来源。响应attachment/no-store/nosniff。兼容性或容量失败整份拒绝，不部分输出历史。
POST /trips/backups/preview 与 /import 通过Request.stream累计16 MiB边界后线程池解码；重复JSON键、非有限数、空字符、超过40层/每集合20000项/文本10000字符等拒绝，未知契约字段及版本拒绝。校验当前及各历史需求与日历/天数/身份，活动键/顺序唯一、时长与钟表匹配、计划窗包含活动、路线端点有效，版本1..current_version连续，修订不引用未来版本、记录ID不重复、时区有效、费用出处与金额一致。原有不兼容快照（如缺完整request）不隐式猜历史需求。
预览无Session依赖且不写数据库。导入路由同步在线程池运行，正文解码也不阻塞事件循环；X-Backup-Preview必须匹配规范化checksum，X-Import-Key为32位十六进制单次操作标识。导入先查幂等表，再创建新Trip、映射所有计划trip_id、重算汇总与PlanValidator、写当前行表及全部版本/修订、独立填报/账本/预约/人工历史，最后写来源记录。路由一次commit，异常整体回滚。mutation_guard按import_key串行，同键同checksum重试返回同一副本，不重复覆盖；不同文件复用同键409。跨worker唯一键竞争触发IntegrityError时回滚全部新行并查回已提交副本。
TripBackupImport（trip_backup_imports）为新表：trip_id级联外键主键、import_key唯一、checksum/source_trip_id/exported_at/imported_at，正常create_all建缺表，不修改旧列。行程/手工条目生成新ID，历史版本编号/日顺序/稳定活动键、计划窗和原账本/预约日期保留。登记册修订/写入摘要属于新副本，不复用原行程写令牌。
导入是文件声明：DataSource.BACKUP与CostSource.BACKUP贯穿模型/ORM/前端；地点confidence=unknown、营业verified=false、照片为空，路线verified=false且耗时/距离/轨迹为空，经验独立来源数归零并标文件，费用数字保留为未重核参考。计划钟表占用不改成实际交通，汇总不把导入交通占用算作已知交通；原始外部声明仅保留在原文件。全部历史快照同样降级，后续历史恢复不能恢复伪verified。collect_existing_places排除backup来源，重新规划需重新从地图取得候选；前端无导航/自动取图。历史用量分项仍在快照，cost_note标来源文件、非本次调用；未重放ApiUsage或外部请求。
核对/完成记录历史时间保留，指纹写入backup前缀强制待重新确认，预约核对键按新记录ID映射。source元信息使build_trip_detail持续附backup_imported提示，本地编辑/日期改变/历史恢复不能丢掉该来源提示。人工金额与预约状态保持user_reported，无支付/厂商认证。只保护完整新副本，不支持覆盖现有行程、合并或跨用户权限。


## 预约只读HTML附件（2026-10-29）

schemas/export.py新增ReservationExportItem/ReservationExportSnapshot及TripExportSnapshot.reservations可空字段，schema_version仍1。GET export新增include_reservations/include_reservation_notes，默认false；只备注无父附件直接422。services/reservation_exports.py经预约repository读取登记册时区与条目，复用exports已开始的SQLite BEGIN和TripDetail，不重查详情、不调用模型/地图/订单服务、不写任何状态。
DTO允许kind/title/status/timezone/starts_at/ends_at/location/note、day_indices/scope_status、linked_day_index/linked_activity_title/link_status；附件含plan_version/plan_timezone/scope_day_indices/notes_included。无条目ID、活动键、保存时间、revision、token、fingerprint、跨记录问题消息，避免未选记录名称由冲突消息旁路进入文件。备注未选择时为null，选择且空白则为空字符串。关联只按当前唯一来源日+活动定位，失效时不附旧key或猜名称。
date_intervals用IANA行程时区将已确定日历的00:00至次日00:00转UTC，DST午夜重复/不存在或日期溢出时不产生安全归属日。export_entry将预约所在地的明确时间转UTC求半开区间交集，不按关联活动/设备时区猜发生日；记录结束恰在午夜不归入次日。已取消记录仍可在只读附件筛选，日期归属不作为可行性证明。
前端selectExportReservations先验证请求附件存在、版本一致和备注取得，再以原day_index选择范围；部分日期要求所有选定日有具体日历、行程时区和安全午夜边界。只输出与选择相交的记录，裁剪day_indices和未选日期的关联名称，保留已选跨日记录完整原始起止/地点。完整快照API是内部读取，只有生成的HTML按范围裁剪，不能把整个JSON响应当作精简分享文件。
独立includeReservations/includeReservationNotes不受费用开关控制，关闭父项清子项，默认/精简均false。备注为主动选择原文，不受规划说明/地点电话坐标字段控制，也不自动脱敏。reservationsHtml只渲染允许字段并转义，reservations-runtime.ts只筛DOM；不嵌原始快照JSON，固定脚本无网络/存储/定位/下单或写回。打印CSS恢复所有已附reservation-item，不恢复被排除数据；无JS时控制隐藏、正文/备注手动可读。
预约页复用TripExport并增加reservationState失效标识，页面层通过lib/api.ts读取。保存开始/失败/刷新/读取失败清artifact且保留范围/隐私选项，TripExport在读取失败时仍保持挂载但不可生成，避免丢选择；URL回收及序号防晚响应。工作台/出行/复盘也透传两个新标志，但不承诺跨标签页推送刷新。无DB表/迁移/依赖/环境变更。
# 扩展工作区与本地个人版架构（2026-12-28）

项目定型为**纯个人电脑本地运行版**，保留 FastAPI／SQLAlchemy／SQLite 与 Next.js 架构，不引入 Redis、队列、向量库或多 Agent 框架。详细约束见 [WORKSPACE_FEATURES.md](WORKSPACE_FEATURES.md) 与 [LOCAL_DESKTOP.md](LOCAL_DESKTOP.md)。

- **已移除公网 Web 模块**：彻底移除多用户账号与成员权限（`accounts`、`AccountMiddleware`、`current_actor`）、在线只读分享（`shares`、`/s/[token]`）、离线编辑补丁同步（`offline`、`offline-workfile.ts`）与整工作区归档（`workspace_archive`、`/workspace-backup`）。SQLite 历史表定义保留在 `models.py` 中，确保旧本地数据库无损启动。
- **保留与新增后端路由**：`workspace`、`agent`、`replacement`、`extraction`、`journeys`、`saved_places`、`settings`（`/api/settings` 本地配置与 SQLite 热备份快照）。`travel_notes` 新增 `deepseek_search` 适配器（复用 `DEEPSEEK_API_KEY` 调用 `/v1/tools/search`，带 TTL/LRU 缓存与超时保护）。
- **本地个人版放宽限制**：`PLAN_RATE_LIMIT_SECONDS` 默认 3 秒（防误点）；`IMPORT_ALLOWED_HOSTS` 默认留空以放行任意公开 HTTPS 网页（仍严格拦截内网/保留 IP、凭据链接与重定向）。
- **前端整合**：服务端状态统一走 `lib/api.ts`。新增 `/settings` 可视化本地设置页（密钥脱敏写入 `.env`、一键连通性诊断、SQLite 快照备份与下载、API 用量与缓存统计看板）；主工作台 `/trips/[id]` 左侧悬浮面板整合为「行程 / 核对 / 预算 / 工具与导出」四标签切换，同时保留各子页面路由。原只读离线交互式 HTML 与浏览器端 Web Crypto（AES-256-GCM）单趟加密备份保持不变。
- **Phase A–D 个人本地版功能补齐（2026-12-28）**：
  - **Windows 本地 PDF 提取与用量看板**：引入轻量纯 Python `pypdf` 替代 Linux `pdftotext/prlimit` 实现 Windows 原生 PDF 前 20 页提取；新增 `GET /api/settings/usage` 聚合 `ApiUsage` 调用/Token/缓存命中率，新增 `GET /api/settings/backups/{filename}` 安全下载快照。
  - **工作台高频编辑与拖拽**：新增 `POST /api/trips/{id}/duplicate` 单事务复制行程副本、`PATCH /api/trips/{id}/activities/{key}` 调整停留时长与个人备注并重排校验、`POST /api/trips/{id}/days/{day_index}/reorder` 支持原生 HTML5 当日拖拽重排与跨日拖拽移动。
  - **周边餐厅替换与收藏夹联动**：新增 `POST /api/trips/{id}/replacement/meals` 围绕当前/相邻景点坐标检索周边真实餐厅候选（提交复用 `/replacement/commit`）；`/saved` 支持多选批量预填 `/trips/new`，工作台顶部搜索框新增「收藏」模式一键设为必去。
  - **规划实时进度与多城市增强**：`runtime.py` 按 `trip_id` 跟踪内存阶段进度并暴露只读 `GET /api/trips/{id}/plan-progress`，前端规划期间轮询展示步骤条；`/api/journeys` 自动生成城际日期衔接提醒（`date_warnings`）与真实位置锚点（`anchor`），前端支持导出多城汇总只读离线 HTML。
