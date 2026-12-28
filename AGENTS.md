# AGENTS.md — Travel Copilot 项目开发规范

本文件是给所有在本仓库工作的 AI Agent 与人类开发者的**强制约定**。开始任何改动前先读完。

## 1. 项目一句话

个人电脑本地运行的 AI 旅行规划应用，使用桌面浏览器查看真实地图数据、约束校验和结构化行程。日常使用入口为根目录的 `start.py`，发行范围为电脑本地版。
**不是**聊天机器人，**不是**攻略文本生成器。

## 2. 目录结构

```
travel_agent/
├── AGENTS.md            本文件
├── README.md            安装/启动/配置指南
├── .env.example         环境变量占位符（真实密钥只放 .env，永不提交）
├── docs/                PRD / ARCHITECTURE / TECH_STACK / DATA_SOURCES / ROADMAP
├── backend/             FastAPI + SQLAlchemy + SQLite
│   ├── app/
│   │   ├── main.py              应用入口、CORS、异常处理
│   │   ├── core/                config / logging / errors / cache
│   │   ├── api/routes/          health / trips / plan / places / routes
│   │   ├── schemas/             Pydantic 契约（请求/响应/内部模型）
│   │   ├── services/
│   │   │   ├── amap/            高德 Web 服务 API 客户端
│   │   │   ├── llm/             LLMService + prompts
│   │   │   ├── planner/         pipeline / normalize / scheduler / validators
│   │   │   ├── travel_notes/    游客经验数据适配层（接口 + fixture）
│   │   │   └── images/          图片图源适配层（高德 POI 图 / Unsplash）
│   │   ├── repositories/        数据访问层
│   │   └── db/                  models / session / init
│   ├── tests/                   pytest
│   └── requirements.txt
└── frontend/            Next.js 15 + TS + Tailwind
    ├── app/                     路由页面
    ├── components/              UI / timeline / map / form
    └── lib/                     api 客户端 / 类型 / 工具
```

## 3. 十条硬性规则

1. **不得伪造外部数据。** 地点必须来自高德 POI 检索；坐标、地址、POI ID、路径耗时以高德返回为准。模型输出的地点若不在候选集内，一律拒绝。
2. **不得用直线距离冒充实际交通距离。** 距离与耗时只能来自路径规划接口；取不到就标 `unknown`，不要估算后当成事实。
3. **无法核实的字段必须显式标记**（`source` / `confidence` = `verified` | `estimated` | `unknown`）。宁可留空，不要编造精确值。
4. **不得编造统计数据。** 禁止出现"80% 游客建议…"这类没有真实统计支撑的表述。
5. **模拟数据必须标注。** fixture / 示例数据要在字段和 UI 上明确写"示例数据，非真实游客笔记"。
6. **密钥永不进代码、日志、响应体、Git 历史。** 服务端 Key（`DEEPSEEK_API_KEY`、`AMAP_WEB_SERVICE_KEY`、`AMAP_WEB_SERVICE_SECRET`）只在后端进程环境变量中读取。前端只能拿到 `NEXT_PUBLIC_*`，且 JS API Key 必须在高德控制台配置域名白名单。
   游客经验适配器使用 `TRAVEL_NOTES_TIMEOUT_SECONDS` / `TRAVEL_NOTES_TOTAL_TIMEOUT_SECONDS` / `TRAVEL_NOTES_CACHE_TTL_SECONDS`；`TRAVEL_NOTES_API_KEY` 与 `TRAVEL_NOTES_API_BASE_URL` 均仅在后端读取，不下发浏览器。
7. **缺失 Key 必须明确报错**（稳定错误码），不得静默返回伪造的成功结果，也不得让页面崩溃。
   规划运行受 `PLANNER_TIMEOUT_SECONDS`（默认 150 秒，最大 170）、`PLANNER_MAX_MAP_REQUESTS`（200）和
   `PLANNER_MAX_LLM_REQUESTS`（4）约束；真实请求含重试计数，缓存命中不消耗额度。禁止吞掉运行预算错误。
8. **模型不做排程。** 时间计算、加总、序列化、冲突判断全部在确定性代码里完成，且必须有测试。
9. **修改行程后必须重跑排程与校验。** 不允许只改显示文本。
   完整规划的自动规则修复最多移动一个未锁定地点、只试排一次；必须保留已有地点与锁定日期，
   不增加关键冲突，涉及路段均可核实才采用。手动编辑和补日期不自动跨日移动地点。
10. **不引入不必要的重依赖。** 禁止 Redis / 向量数据库 / 消息队列 / 多 Agent 框架；新增依赖需在 PR 或提交信息中说明理由。

## 4. 代码质量要求

### 通用
- 所有函数写清输入输出类型；Python 使用类型注解，TypeScript 保持 `strict`。
- 命名用完整单词，不用 `tmp` / `data1` / `handle2` 这类无意义名称。
- 单个函数超过 ~60 行或超过 3 层嵌套时拆分。
- 注释解释**为什么**，不解释**是什么**。
- 不留下被注释掉的死代码。

### 后端（Python / FastAPI）
- 所有外部输入经 Pydantic 校验；自由文本有长度上限。
- 外部 HTTP 调用必须带：显式超时（默认 10s）、重试上限（≤2）、错误分类映射。
- 数据库操作走 `repositories/`，不在路由里直接写查询。
- 关键路径（排程、校验、解析）必须是纯函数或可注入依赖，便于测试。
- 日志用结构化字段，禁止把整个请求体（可能含个人信息）打进去。

### 前端（Next.js / TypeScript）
- 服务端状态只从 `lib/api.ts` 获取，组件不直接 `fetch`。
- 组件保持展示职责；数据获取与状态提升到页面层。
- 所有列表/详情必须实现：加载中、错误、空状态三种 UI。
- 颜色、间距、圆角、阴影只用 `tailwind.config` 或全局 CSS 变量中的 token，不写魔法值。
- 不放置没有实际功能的按钮。

### UI 标准
- 视觉方向：简洁现代、有旅行氛围；地图与时间轴是主视觉。
- 以桌面浏览器为设计和验收对象。检查常见电脑窗口、浅色和深色、鼠标和键盘操作。手机专项优化暂缓。
- 禁止：满屏渐变、无意义动画、把一切塞进卡片、大段文本代替交互、静态假地图。
- 长内容用卡片 / 标签 / 折叠面板 / 时间轴承载。

## 5. 测试要求

| 范围 | 要求 |
|---|---|
| 排程器 `scheduler` | 时间顺序、通勤插入、用餐窗口、营业时间边界必须有测试 |
| 校验器 `validators` | 每条规则至少一个正例与一个反例 |
| LLM 输出解析 | 合法 JSON、缺字段、多余字段、非 JSON、空 content 五种情况 |
| 高德适配器 | mock HTTP：正常响应、错误码、超时、限流、坐标解析 |
| API 路由 | 健康检查、创建旅行、规划在缺 Key 时返回稳定错误码 |

**不得为了让测试通过而删除或弱化断言。** 测试必须使用 mock，不允许在 CI/测试中真实调用付费 API。

## 6. 工作流程

1. 改代码前先读相关文件，理解现有实现，**不覆盖他人成果**。
2. 功能改动 → 同步更新 `docs/`（改契约改 ARCHITECTURE，改范围改 PRD/ROADMAP）。
3. 提交粒度：一个逻辑改动一个提交，信息格式 `type(scope): 说明`（feat/fix/docs/refactor/test/chore）。
4. 提交前必须通过：`npm run lint`、`npx tsc --noEmit`、`pytest`。
5. 新增环境变量 → 同步更新 `.env.example` 与本文件 §3。
6. **阶段收尾自动提交并推送**：每完成一个阶段（并通过第 4 条测试与检查）后，主动检查 `git status` 确保不含 `.env` 密钥或本地 `.db` 数据库文件，整理清晰 commit 并执行常规 `git push` 推送到远端。

## 7. 安全边界与需确认的操作

**禁止在没有用户明确许可的情况下执行：**
- 删除或覆盖用户已有的文件/目录/数据库
- `git push --force`、`git reset --hard`、`git clean -fd`、改写已推送历史
- 购买任何 API 套餐、开通付费服务、部署到云平台
- 安装全局系统级软件或修改系统配置
- 把任何真实密钥写入文件

**允许自主执行：**
- 在工作区内创建/修改项目文件
- 安装项目级依赖（npm install / uv pip install 到项目 venv）
- 启动本地开发服务器、跑测试与 lint
- 阶段验证通过后执行 `git add` / `git commit` 与常规 `git push`（严禁强推或提交密钥/数据库）

## 8. 环境特殊情况（本机）

- DSH `workspace-write` 沙箱在本机不可用（ACL 授权被系统拒绝），shell 命令需逐条提权。**因此请把多个命令合并成一次执行**，减少往返。
- 本机无 pnpm/yarn，统一 npm。
- 后端固定 Python 3.13（uv 托管在 `backend/.venv/`），不要用系统 3.14 建 venv；本机 Windows 上 `py -3.13` 不可用，请直接调用 `backend\.venv\Scripts\python.exe` 或 `uv run`。

## 9. 汇报格式

每个阶段完成后按以下结构汇报：完成的功能 / 修改的主要文件 / 测试结果 / 仍然存在的问题 / 需要用户提供的配置 / 下一步计划。
**不要把未实现的功能描述为已完成。**

## 行前核对与独立启动（2026-10-27）

GET/PUT /api/trips/{id}/preflight 的人工 checked 与 factual_status/原校验独立，不可把勾选变成 verified、已预约或清除预算/路线冲突。
trip_preflight_checks 独立保存核对指纹/时间/revision，修改方案/需求需重核，费用变更仅重核费用项；恢复旧安排不能复活旧勾选。未知预约状态不从经验/贴士推断。
写前数据库锁+状态摘要验证；只读请求一致快照，不调用地图/模型。HTML 默认不附带核对记录；用户勾选后可附带只读快照，保持事实/人工状态区分、日期范围与分享选项边界。
map/planner/llm 的包初始化必须保持按需加载重入口，避免读取资源缓存/运行预算/用量子模块时循环加载客户端。独立进程启动回归 tests/test_startup_imports.py 不可用 pytest 已有导入顺序代替。
最新验证（2026-10-29）：788 后端、157 前端、2061 浏览器（含真实代理预约HTML及离线文件17项），类型/Lint/隔离构建与实际HTTP通过；无新配置。


## 出行完成记录（2026-10-28）

GET/PUT /api/trips/{id}/execution 的完成状态只表示用户自报，不得推断 GPS 到访或按时钟自动完成，不得改变行前 checked、来源 verified、原校验或方案版本。trip_execution_progress 独立保存，方案/需求变化及恢复需重新确认；独立费用变更不误清完成。写前数据库锁保留 updated_at，再校验摘要，GET 保持一致读取快照。
导航 helper 使用 lib/place-navigation.ts，避免覆盖已有全局导航 lib/navigation.ts。仅匹配且核实的真实来源/合法坐标提供外链；示例不导航，转换坐标明确提示，禁止把上一站当当前起点。URL 不附行程/费用/需求，外链隔离 referrer/opener。实际设备与厂商验收不可用 URI mock 代替。


## HTML 出行进度附件（2026-10-28）

include_execution 默认关闭，明确选择才读取；导出复用 execution.report_from_snapshot，与行程/费用/核对同一只读快照。DTO 只能输出活动名称/计划时间、所属日期和自报状态/时间，不含写入令牌、活动键或指纹。范围/精简选项不能被附件绕过，需重确认优先于完成，不能改为到访证据/核实状态。出行页保存开始、失败、刷新均使旧预览失效，保留选项；HTML 仅筛选/打印，不定位/写回/同步。


## 实付账本与复盘（2026-10-28）

trip_expense_ledgers 独立保存 user_reported 实付/退款与备注，不改估算、版本、原校验、核对或完成状态，改期/恢复不能删除或移动记账日期。发生日可未知或在行程范围外。Decimal 按分汇总，不把不同币种相加，不将未记录当零或已记录部分说成完整旅费/余额；退款用正数并允许净额为负，不自动证明到账。严格金额/日期/字段、200 笔上限，GET 同一快照，写入共用 mutation_guard/保留 updated_at 的数据库锁和摘要保护；失败不伪成功。HTML 仅显式选择时附带只读账本/整趟复盘，禁止把费用估算/地图报价自动填入实付。


## 财务与复盘 HTML（2026-10-28）

include_expenses/include_reflection 默认关闭，读取同一 SQLite 快照且只读，DTO 不含内部 ID/令牌/时间/指纹。实付受 includeCosts 父开关，个人复盘为独立主动原文选择，不承诺自动脱敏。部分账本仅按明确发生日匹配所选日期，小计只按输出项分币种重算；未知选定日历拒绝部分财务，范围外及未知记录不进文件。整趟个人复盘无法按日拆，部分范围必须取消复盘或改整趟；请求前与生成时均检查。保存/失败/刷新清旧文件，保持选择；离线不写回/定位/同步。


## 显式日期/时段编辑（2026-10-29）

只有明确来源日/活动及目标日/时段的局部编辑可跨日。activities.schedule_window 为可空 JSON，启动幂等补列不重建；未操作用户库。局部重排只动受影响日期，窗口完整容纳现有停留时长；本地编辑/改期/恢复必须尊重窗口，整趟重规划前先显式清除。锁定/分段/重复目标/已知营业冲突/不可能窗口拒绝，未知路线不估零、不逆用缓存方向。自然语言 schedule_activity 只解析唯一已有活动，禁止混合增删/全局要求，不猜室内属性；状态摘要与 commit 前 deadline 守卫不能省略。


## 手工预约记录（2026-10-29）

trip_reservations 按行保存、trip_reservation_registers 保存revision和可空行程时区，独立于方案历史/估算/实付/完成，恢复或改期不得移动预约原日期。记录时间必须显式IANA时区；行程时区未指定或日期不完整不得猜测计划对照，DST重复/不存在时间拒绝。住宿跨度不占用游览时段；交通接驳/安检未知不估可行。写前锁+摘要、单事务、同值幂等，GET同快照。自报确认仍unknown；行前记录项变化需重核，默认不导出完整预约；显式预约附件可含地点/自报状态，备注另选；核对附件仍只含标题/核对状态，不含备注/地点、规则原文或令牌；不承诺自由文本自动脱敏。

手工预约核对项为整趟旅行项，选择部分日期并主动附带核对清单时同样会附这些标题与核对状态；不需要分享时取消附带清单。

## 扩展工作区与本地个人版重构（2026-12-28）

项目已定型为**纯个人电脑本地运行版**，移除多用户账号/成员权限、公网只读分享、离线编辑补丁同步与整工作区归档模块；保留 SQLite 历史表结构定义以兼容旧数据库文件。

配置约定：`PLAN_RATE_LIMIT_SECONDS` 默认 3 秒（防误点）；`IMPORT_ALLOWED_HOSTS` 默认留空（允许任意公开 HTTPS 网页，仍严格拦截内网/保留 IP、凭据链接与重定向）；`TRAVEL_NOTES_PROVIDER` 新增 `deepseek_search`（复用 `DEEPSEEK_API_KEY` 调用 `/v1/tools/search`，带缓存与超时，返回公开网页摘要 `is_sample_data=False`，不替代高德 POI/路线/营业核验）；`TRAVEL_DATA_BASE_URL/TRAVEL_DATA_API_KEY`、`OCR_TESSDATA_DIR` 均只在后端读取。

本地设置接口 `GET/PUT /api/settings` 永不回显任何明文 API Key（只返回是否已配置与脱敏前后缀），写入 `.env` 禁止换行注入并采用临时文件原子替换；`GET/POST /api/settings/backups` 提供 SQLite 在线热备份与 `PRAGMA quick_check` 校验（最多保留 20 份）。

持久化PlannerJob结果与completed状态同事务提交；租约失效/取消不得落地规划，恢复只标记interrupted，最多3次主动尝试、最多5项待处理。Agent工具仅固定只读快照，模型最多3轮决策，仍受统一LLM请求/截止预算限制。授权关闭资料确实进入POI排除；室内筛选只使用来源/ID/日期准确匹配且有效的授权属性，手工备忘不能充当核验。密码备份只在Web Crypto封装，不传密码，不降级明文。单趟v2继续兼容v1校验，扩展状态与静态历史有界。完整契约与条件见docs/WORKSPACE_FEATURES.md。


## 单趟备份与导入副本（2026-10-29）

备份GET同一SQLite读取快照，完整允许字段JSON；不得导出任意数据库/路径、环境或登录配置。16 MiB/200版本等边界整份拒绝，禁止截断历史或猜旧快照需求；checksum只证明一致性、不认证来源。导入创建新ID和单事务副本，禁止覆盖原行程，import_key唯一/摘要匹配支持重试与跨worker回滚找回。解码与同步写入在线程池，Next middlewareClientMaxBodySize=17 MiB提供转发余量，后端仍16 MiB，必须实际验证大文件代理。
全部导入历史外部声明降为backup/unknown、营业不verified，路线数值/轨迹及照片不作为可用数据恢复；历史恢复不得升级来源，backup地点不作真实候选复用，不自动取图/导航。历史用量保留但标文件声明，不重放调用；人工核对/完成时间保留并强制重确认，预约核对键随新ID映射。来源元信息在trip_backup_imports独立保存，编辑/恢复不能丢提示。文件原文保留传输，防止JS数字转换改变校验和/丢重复键；私人原文不承诺自动脱敏，HTML不可代替恢复JSON。


## 预约只读HTML附件（2026-10-29）

include_reservations/include_reservation_notes默认false，备注需父项并另选，无父项直接422。DTO同SQLite快照，禁止输出条目ID/活动键/修订/写令牌/跨条目问题消息；未选备注不输出原文。日期按明确IANA行程时区和实际UTC时刻半开区间求交，不按活动关联/设备时区猜。部分日期需完整选定日历/安全边界，仅附相交记录并裁未选关联名称；跨日记录保留完整原起止/地点，未知/范围外不附。备注是主动原文，不承诺匿名化。
离线DOM筛选/展开/打印只作用于文件已附内容，无下单/取消/写回/定位/网络；打印不复活被省略项。自报状态不变厂商核验，接驳/安检仍未知。预约页保存/失败/刷新及读取失败清旧artifact但保留选项，导出组件不能因读取失败卸载丢选择。既有行前核对仍为整趟项，主动附清单的部分文件可能含其他日预约标题，需明确提示。
