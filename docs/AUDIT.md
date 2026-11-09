# 代码审计与云环境验证（2026-10-25）

## 范围与项目概况

本轮检查 Next.js 前端 API 封装与图片状态、FastAPI 规划入口和确定性规划流水线，
并运行现有后端测试、前端静态检查、生产构建和本地 HTTP 验证。
项目使用 SQLite 保存行程；真实地点与路线依赖地图服务，选点依赖 DeepSeek。
ChatGPT 项目链接未返回可读项目内容，本报告以仓库和实际执行结果为依据。
本轮不是全仓库安全认证，也未调用真实付费服务。

## 已修复

| 问题 | 原因与修复 | 回归验证 |
|---|---|---|
| 图片查询始终访问错误地址 | `searchImage` 再次传入 `/api`，与公共封装重复；改为 `/images/search` | 校验完整请求路径及中文关键词编码 |
| 图片在 StrictMode 下停留在加载状态 | effect 清理取消回调后，ref 阻止重新订阅；改为缓存 Promise 并让每次 effect 独立订阅 | 模拟 effect setup/cleanup/setup 和禁用后重新启用，确认只请求一次且得到图片 |
| 首页与经验页错误降级为空状态 | Node fetch 无法解析相对地址；服务端使用绝对后端地址，浏览器保持同源代理 | 校验服务端请求地址，并通过真实首页读取后端兴趣选项 |
| 自然语言删除地点被重新规划覆盖 | 原来按名称修改旧数据库行程，随后新结果覆盖；把解析出的 POI ID 传给已有排除参数，在选点和排程前生效 | API mock 集成测试检查候选集、最终行程及修改摘要 |
| 自然语言补充关键词被忽略 | 解析结果未传入流水线；现在传递 `add_keywords` | API 测试检查模型接收到的补充要求 |
| 补充关键词清空必去地点解析结果 | 再次 normalize 丢失已经解析的 POI ID；使用 dataclass replace 保留约束，仅更新请求 | 验证补充关键词后必去地点仍进入最终行程 |
| 首次规划响应被标为重新生成 | 保存结果增加版本号后又推导 trigger；改为规划开始时确定一次，流水线、持久化与响应复用 | API 测试验证响应和版本历史一致 |

## 验证方式

```bash
cd backend
.venv/bin/python -m pytest -q
cd ../frontend
node --test tests/image-loading.test.cjs
npm run lint
npm run typecheck
npm run build
```

后端：229 passed、6 skipped（未配置凭据的 live 测试），存在一个上游 TestClient 弃用警告。
前端：3 个回归测试通过；lint、类型检查和生产构建通过。
本地 HTTP 检查覆盖健康状态、经前端代理创建/读取行程、首页服务端展示、图片无凭据降级、
缺凭据时规划返回明确错误码。检查创建的行程在验证后删除。

## 尚存问题与边界

- `backend/app/services/planner/editor.py` 的手动删除/移动流程目前重新汇总并校验，
  **未真正重新排程**；活动时刻与原路线可能不再匹配。需要单独修复编辑后的排程、
  邻接路线失效和费用/时间汇总，并补充带已验证路线的编辑集成测试。
  本轮自然语言重规划走完整流水线，不依赖该编辑路径。
- 未配置 DeepSeek、地图和 Unsplash 凭据；真实地点检索、真实路线和模型生成未验证。
  无密钥模式支持启动、行程 CRUD 和地图配置；不得把 mock 测试当成真实 API 验证。
- 本轮未运行真实浏览器布局/WebGL 检查，HTTP 验证不证明底图或移动端布局正确。
- 后端未提供实际锁文件，依赖按 `requirements.txt` 的兼容范围解析；
  前端使用 `npm ci` 保持锁文件不变。
- `next lint` 和上游 TestClient 存在弃用提示，目前不影响通过。

## 结构化需求约束修复追加记录

本节为本轮最新结果，前文 229 个测试为上一轮基线。

- 本轮后端：244 passed，6 deselected（明确排除 live）；仅一个上游 TestClient 弃用警告。
- 前端：lint、typecheck、3 个 Node 回归测试及生产构建通过。
- 实际启动 FastAPI 和 Next.js 生产服务，使用独立临时 SQLite；
  经前端代理验证结构化需求创建/完整回读、首页 SSR、页面与缺凭据规划错误码。
  测试行程已删除，未改动用户数据库；未调用付费 API。
- 新增 tests/test_requirement_effects.py，验证候选排除、必去保留与补入、
  交通 mode、每日时间窗、风格检索词、节奏上限，以及排不进地点的显式报告。
- 自然语言修改的 API 测试现在先生成行程，再分别用 POI ID 和完整名称删除；
  旧测试只模拟返回 ID，覆盖不足已纠正。
- 重规划测试暴露了 SQLite 重用活动主键导致 SQLAlchemy identity map 警告，
  改为 ORM 级联清理后该警告消失。
- 修复午餐拆分游览时同一门票在后半段再次计费的问题；后半段不重复计价。
- 表单复核补齐 Trip Setup 字段，预算未知和不限分开，主题链接能覆盖初始默认兴趣，
  不再自动代填明天。具体实现边界见 TRIP_SPEC.md。

日期未定、人均预算、可靠人流/饮食筛选、AI 追问和手动编辑重排仍未完成。
手动编辑问题仍按前文记录，不应将本轮生成链路的改进误报为该问题已经修复。

## 手动编辑修复追加记录（本轮最新）

前文「手动编辑未真正重排」是历史缺陷，本轮已修复该路径。

- 删除和移动会重新计算受影响日期的活动时间、已验证通勤、费用和步行汇总并重跑校验。
- 手动顺序不会被路线优化器再次打乱；其他日期不重新排程。
- 生成的交通条目不参与相邻移动；分段游览删除同时清除该地点后半段。
- 不反向复用路线，不沿用已删除地点的路线；新路段明确未知。
- 错误 day_index 和超出每日结束时间的编辑返回 422，不保存部分改动、不增加版本。
- 修复跨日期相同活动 key 的路线覆盖；重载后降级提示仍然存在。
- 新增 8 个编辑回归测试，覆盖保存/重读、版本、回滚、路线方向、跨日隔离、分段删除、
  未变化路段保留和住宿出发通勤。
- 后端完整测试：252 passed、6 deselected（live），仅上游 TestClient 弃用警告。

边界：本地编辑不请求地图，新路段耗时未知时不能宣称行程已被完整验证。
日期未定、人均预算、按需追问和真实浏览器/WebGL 验证仍未完成。

本轮前端 lint、类型检查、3 个 Node 回归测试和生产构建通过。
另在独立临时 SQLite 中创建明确标注的演示行程并实际启动 FastAPI，
通过 HTTP 验证删除后时间顺序、新版本与保存重读一致，降级提示可恢复。
未调用真实地图/模型接口，未修改用户数据库。

## 人均预算追加记录（本轮最新）

已增加每人整趟预算，成人与儿童都计入人数；与整趟总预算、未知/不限预算有明确区分。
模型与超支校验使用同一换算总额，保留原始人均金额供表单摘要与概览解释。
同步修复金额展示丢失小数分位的问题。旧行程默认 total，增量补列不改写旧金额。

验证：后端 269 passed、6 deselected（live）；前端 npm test 9 项通过，
lint、类型检查和生产构建通过。预算测试覆盖人数、小数、冲突输入、金额上限、
提示词、超支正反例、创建/回读、旧库重复迁移和重新规划时口径切换。
另在独立临时数据库实际启动 FastAPI，HTTP 验证 1 人和 3 人的预算换算、
保存重读与矛盾输入返回 422；临时行程已清理。已有 8000 端口服务未停止，验证使用 8010。
未调用真实地图或模型接口，也未修改用户数据库。

尚未完成：日期未定、费用完整覆盖、预算主动优化、AI 追问和真实浏览器验证。
本轮不证明所有费用已知或能够保证实际支出低于预算。

## 日期未定追加记录（本轮最新）

可以只给 1–14 天旅行天数。日期保持 null，不使用今天、明天或哨兵日期。
模型按 day_index 选点，排程按每日钟点执行；保存、列表、地图/时间轴日期显示和本地编辑
支持空日期，初次规划与本地编辑均保留日期相关信息未核实的提示。

旧库 trips/days 非空日期约束通过受保护的逐表事务重建放宽，
迁移保留已有日期、预算、活动与外键，支持重复执行和中断恢复。
未知列、自定义索引/触发器或已有冲突临时表会阻止迁移，不盲目丢弃用户结构。
迁移测试均使用临时数据库，未在用户数据库上试验重建。

结果：后端 278 passed，6 deselected（live）；前端 npm test 13 项通过，
lint、类型检查和生产构建通过。包含日期未定模拟规划、持久化、本地编辑、
日期相关限制提示保留、旧库迁移、未知结构保护和中断恢复测试。
实际在独立临时数据库启动 FastAPI 与 Next 开发服务，经前端代理验证日期未定＋人均预算
创建、完整回读、列表和页面响应；测试行程已清理。已有端口服务未停止，验证使用独立端口。
没有调用付费地图/模型 API，没有进行真实浏览器/WebGL 验证。

仍待开发：给已有相对行程补填明确日期的编辑入口、完整费用覆盖和预算主动优化、
AI 按需追问、真实浏览器验收。日期未定计划不代表节假日、季节、预约或具体出行日路线已核实。

## 既有行程日期确认追加记录（本轮最新）

已补齐行程工作台的日期输入和 POST /api/trips/{id}/dates 接口。
支持日期未定行程确定日期，也支持已定日期调整。保留地点顺序、时长、锁定和人均预算，
按新日期执行本地排程与校验；不调用模型或地图。

已规划行程保存新版本和 set_dates 修改记录；草稿只保存日期与修改记录，不生成假计划。
同日期请求幂等；无效/越界日期和保存失败完整回滚。
日期限制提示从 dates_unconfirmed 转为 dates_need_verification，刷新和后续本地编辑均保留。
新日期可检查已有 verified 营业信息中的每周休息日，未验证的信息或未知日期不推断休息。
节假日、预约和新日期路线仍需重新核实，日期保存不是外部连通性或可预订状态的验证。

结果：后端 296 passed、6 deselected（live）；前端 npm test 14 项通过，
lint、类型检查和生产构建通过。新增日期确认测试覆盖已规划/草稿、幂等、
跨月/闰年、非法日期/ISO 周日期/时间戳、元数据写入后的失败回滚、预算/锁定保留、
版本与修改记录、日期提醒保留，以及每周休息日的正反例。
实际在独立临时 SQLite 中启动 FastAPI，用 HTTP 验证补日期、闰年返程、
人均预算保留、重复提交、非法日期与保存回读，临时行程已删除。
未调用付费 API，未改动用户数据库，未做真实浏览器交互/WebGL 验证。

尚待开发：费用完整覆盖和按预算优化、AI 按需追问、真实浏览器交互验收。

## 前端设计审查修正（2026-10-25，本轮最新）

本轮修复基于真实 Chromium 审查发现的问题，保留当前全幅地图＋玻璃行程面板设计。

| 问题 | 修正与主要位置 |
|---|---|
| 桌面日期框被固定面板遮挡 | 已规划行程的日期表单和完整通知移入面板；草稿保留独立表单。`app/trips/[id]/page.tsx` |
| 768–1023px 地图消失 | 地图隐藏规则统一使用 md 断点，平板持续显示地图和堆叠面板 |
| 桌面画布底边越界 | 提示、图例与画布按可用高度分配空间；`globals.css` |
| 手机地图模式被日期表单挤压 | 隐藏完整行程面板和日期表单；经验模式也隐藏时间轴、饮食与校验 |
| 360px 顶栏横向越界 | 缩减窄屏间距与规划入口占宽；`app-header.tsx` |
| 导航重复选中 | 详情只激活「行程」，列表只激活「收藏」；`nav-rail.tsx` |
| 无 Key 文案无条件宣称底图正常 | 改为描述已有坐标能力，由独立底图提示说明加载状态；`components/map/index.tsx` |
| 空问题列表误报全部通过 | 改为「当前未返回冲突项」，说明未知信息仍待核实；`issues-panel.tsx` |
| 未知交通被表示为零 | 区分已知、部分未知、全部未知及暂无跨地点交通；`lib/format.ts`、时间轴与概览 |
| 活动和地图仍使用旧配色 | 标记、路线、时间轴读取当前主题语义令牌；`activity-kinds.ts` 与两个地图渲染器 |
| 错误边框无效、缺少辅助关联 | 移除不存在的状态色级别；Field 传递错误状态并关联 aria-invalid、aria-describedby、role=alert |
| 辅助文字对比不足 | 更新 fg-muted / fg-subtle；在 page、surface、surface-2 实色背景上最小对比分别不低于 5.56:1；不等同全站 WCAG 认证 |
| 设计文档及布局检查过时 | FRONTEND.md 对齐实际断点、浮层、圆角、令牌和经验数据边界；布局脚本检查画布四边，增加 768/360px |

验证结果：

- 前端 `npm test`：19 项通过，新增 5 项交通诚实性测试；lint、类型检查、生产构建通过。
- 后端 `.venv/bin/python -m pytest -q -m 'not live'`：296 passed、6 deselected；未调用付费 API。
- Linux `/usr/bin/chromium`：5 类路由，明暗主题与 360/390/768/1024/1440px，共 26 组页面检查；横向溢出与未捕获页面异常均为 0。
- 仓库布局脚本：360/390/768/1024/1280/1440px，共 47 项断言通过。检查了桌面画布四边、面板边界、平板地图、手机日期隐藏与抽屉。
- 19 项浏览器交互断言通过：真实点击与保存日期、版本递增、地点顺序/时长/锁定/预算保留、普通标记点击、主题颜色同步/持久化/系统切换、减少动效、手机模式、底图失败降级。
- 实际提交四步表单：日期未定＋每人 500 元，创建草稿后补日期成功；草稿版本仍为 0，临时草稿已删除。
- 错误状态实测：目的地空值显示红色边框 rgb(239,68,68)、aria-invalid=true，并关联 destination-description。

复核证据位于 `/workspace/frontend-design-audit-fixed/`：REPORT.md、26 组截图、results.json、
regression.json、form-flow.json、layout/workbench-results.json 和各项运行日志。
原始审查证据保留在 `/workspace/frontend-design-audit/`，未覆盖。

边界：Chromium 对 OpenFreeMap 样式请求返回 ERR_CERT_AUTHORITY_INVALID，
因此未宣称真实街道/瓦片已经验收。已验证错误提示、重试入口、已有坐标标记和详情联动，
并通过主动阻断底图请求复核降级行为；没有关闭 TLS 验证。浏览器证据使用独立临时 SQLite 的
明确标注演示行程，不能代表真实地点、路线、游客经验或完整规划已通过验收。

收尾：临时草稿与演示行程均已删除，只停止本轮验证使用的 3008/8018 服务；
默认配置的生产构建产物已恢复，不保留对临时测试后端端口的代理依赖。

## 活动经验记录链路（2026-10-25，本轮最新）

完成：经验适配器返回现在会通过地点名匹配、地图 provider 与 POI 命名空间关联到活动，
保留 note_id/provider_id、来源标签、发布日期、获取时间、原链接、矛盾与示例标记。
模型输出不作为证据。每地点返回上限 2 条、最多查询 12 个候选；名称不明确匹配不挂接。
此关联依赖检索上下文，不等于地理同一性或内容真实性已核实。

持久化复用当前 plan_versions 快照，无新表或数据库迁移；读取使用 day_index、activity.key、
地图 provider 与 POI ID 恢复证据，不覆盖关系表中的当前时间轴。旧快照无证据就保持空。
刷新、本地移动/删除、锁定和补日期保留剩余活动记录；重新规划无笔记时不回填旧证据。
损坏的单条历史记录不会阻塞整个行程读取；部分来源失败保留此前成功记录并报告降级。

前端：工作台经验模式展示折叠记录、逐条来源、日期与安全链接，手机模式内也保留完整示例警示。
fixture Provider 或记录任一声明示例就强制标示例，独立来源数量归零；示例优先于可信度标签，
矛盾标记单独保留。零来源不会冒充单一来源，多条单来源记录不累加推断多来源一致。
脚本/本地协议及含凭据 URL 不生成可跳转链接。经验总览不再硬编码 0 条或宣称全部为空，
没有汇总接口时显示「未统计」，离线时不把行程数量显示为已知零。

主要模块：新增 planner/evidence.py；修改 pipeline、repositories/trips、活动契约、editor/dates；
前端 DayExperiencePanel、经验状态逻辑、总览页与类型同步。ARCHITECTURE、FRONTEND、PROJECT_CONTEXT 已更新。

验证：

- 后端完整非 live 回归 315 passed、6 deselected；新增 19 项经验链路测试。
- 前端 24 项 Node 测试通过，lint、类型检查、默认配置生产构建通过。
- Linux Chromium：360/390/768/1440px × 明暗主题，共 8 组工作台页面，45 项断言通过；
  包括样例警示、9 条记录、来源标识、折叠/展开后矛盾说明、横向溢出、经验总览未统计、HTTP 锁定后刷新保留。
- 浏览器无未捕获页面异常。证据位于 /workspace/experience-evidence-audit/，包括 browser.json、截图、seed.py 和运行日志。
- 所有测试使用 mock/明确标记的 fixture、独立数据库；未访问付费模型或地图接口，未写入用户数据库。

尚未实现：真实游客经验数据源、经验导入、跨行程聚合检索。该链路完成不表示已有真实小红书数据，
也不验证示例中的出行时段、人流、预约、价格或营业信息。OpenFreeMap TLS 限制仍沿用上轮结论。

收尾：最终补日期/证据定向回归 37 项通过；临时演示行程已删除，只停止本轮 3010/8020 验证服务。

## 小红书浏览器服务接入（2026-10-26，本轮最新）

已实现 XiaohongshuMcpProvider，通过 xpzouying/xiaohongshu-mcp 的 REST API 做只读接入，
无新 MCP 客户端框架或后端依赖。显式选择 xiaohongshu_mcp 时不会以 fixture 兜底伪装成功。
搜索取 ID/短期访问引用后读正文，保留原文来源、发布日期与实际获取时间；按文本保守关联活动，
不把互动计数当独立来源数，不额外采集评论，不接发布、点赞等写操作。

新增配置：TRAVEL_NOTES_TIMEOUT_SECONDS、TRAVEL_NOTES_TOTAL_TIMEOUT_SECONDS、TRAVEL_NOTES_CACHE_TTL_SECONDS；
复用 TRAVEL_NOTES_API_BASE_URL 与后端 TRAVEL_NOTES_API_KEY。httpx 验证 TLS、不跟随重定向，零自动重试，
请求依赖在 finally 关闭客户端。经验阶段整体预算默认 30 秒，失败保留已完成部分并明确降级。
缓存以服务/令牌哈希隔离命名空间，仅保留必要字段，不持久化 xsec_token 或作者资料。

新增 GET /api/travel-notes/status 和 POST /api/travel-notes/login/qrcode，前端经验页可刷新真实连接状态、
主动获取二维码、扫码后检查登录状态。失联时清除已登录断言；Cookie、服务令牌和用户名不下发前端。
二维码为用户主动操作，允许最多 60 秒首次加载；前端相应请求上限 65 秒。

部署：已拉取并固定镜像摘要
xpzouying/xiaohongshu-mcp@sha256:5bc690d0c7907f069886ddeb6b37abbe4bdd37bd431975b914c7c27435b1b602。
独立容器 travel-copilot-xhs 仅绑定 127.0.0.1:18060，启用服务鉴权；令牌仅在进程环境，不写入仓库。
初次遇到 ERR_CERT_AUTHORITY_INVALID，已核实宿主证书链，将环境受信任 CA 配到容器实际使用的
NSS 证书库 data/home/.pki/nssdb，保留证书校验，未修改宿主系统信任设置。
已真实取得 connected=true、logged_in=false 和 PNG 登录二维码。账号尚未由使用者确认登录，
因此真实搜索与正文结果仍未作为已成功验收能力汇报。

主要模块：travel_notes/xiaohongshu.py、factory/config/dependencies、travel_notes 路由、planner/pipeline、
XiaohongshuConnection 与 lib/api/types；新增 deploy/xiaohongshu/compose.yaml 及部署指南。
README、AGENTS、PROJECT_CONTEXT、架构、设计与选型文档均已同步。

验证结果：

- 后端非 live 全量：337 passed、6 deselected，新增 22 项适配器/路由/流水线测试；最终定向回归 33 项通过。
- 前端：25 项 Node 测试、lint、typecheck、生产构建通过。
- 生产预览 Chromium：1440/390/360px × 明暗主题，29 项断言通过，无未捕获页面异常；
  覆盖二维码显示、登录后隐藏、失联后清除已登录断言、实际服务状态与敏感信息不下发。
- 登录态切换等界面用例使用显式模拟响应，真实服务连接和二维码另用实际 HTTP 验证，不混报为真实账号已登录。
- Docker compose 配置校验通过，Cookie/NSS 目录被 Git 忽略；只新增部署配置和说明两个受版本管理文件。
- 测试未调用付费模型/地图 API，使用独立 SQLite，未修改既有用户数据库或停止原有服务。

保留了供用户扫码的预览：前端 3012、后端 8022、小红书服务 18060，均为当前环境本地服务。
部署说明见 deploy/xiaohongshu/README.md；证据、截图与运行日志位于 /workspace/xhs-integration-audit/。
尚待使用者扫码后验证真实笔记检索；经验导入、多用户账号隔离、跨行程检索仍未实现。


## 无账号依赖的预算与本地编辑复核（2026-10-26，本轮最新）

用户暂停小红书登录后继续检查其他功能，未重新请求登录二维码。

修复内容：

- 概览原先以不完整的已知费用计算「剩余预算」，现改为「已知费用小计」与「总支出尚无法判断」。
- 已知费用超预算时报告超出部分，未知费用仍明确排除；按分判断，避免百分比取整漏掉小额超支。
- 超过 100% 的进度条保留实际百分比文字及 aria-valuetext，aria-valuenow 与可见宽度限制到 100。
- 交通/住宿纳入预算时提示尚未完整估价，移除原先暗示已经估算交通费用的文案。
- 行程库与工作台侧栏统一费用标签；日期未定的侧栏列表使用 day_index，避免重复 null key。
- 本地编辑与补日期的必去地点解析复用 normalized_name，与检索保持全角、空白、大小写匹配口径。
  未删除的地点不再误报未找到；实际删除仍明确报告必去缺失。

主要文件：frontend/lib/budget-status.ts、overview-panel.tsx、trip-card.tsx、workbench-sidebar.tsx；
backend/app/services/planner/editor.py、dates.py，以及相应测试和工程文档。未改数据库结构或已有数据。

验证：

- 后端非 live 全量：340 passed、6 deselected；新增 3 项本地编辑/补日期回归。
- 前端 Node：31 项；新增 6 项费用缺失、零金额、小额超支、超额进度和浮点边界用例。
- Lint、TypeScript、Next.js 生产构建通过；构建在 /tmp/travel-budget-check-x7u8t695/frontend 的源码副本完成，
  node_modules 复用已有依赖，未改动正在运行的原有 .next 或服务。
- Chromium 对该生产构建完成 133 项断言：360/768/1440px × 明暗主题，
  覆盖费用 50/150/100.01/null/0、100 元预算、交通/住宿缺价提示、列表标签和横向溢出。
  无未捕获页面异常；含模拟 API 和内存 SQLite 构造的示例行程，不代表真实厂商数据验收。
- 截图及可重复脚本位于 /workspace/budget-revalidation-audit/，未调用付费 API 或触碰用户数据库。

限制与下一步：费用采集、币种换算、完整费用覆盖与预算优化仍未实现；
真实小红书登录和真实厂商规划链路仍待相应条件。下一优先可完善需求修改后的重新规划闭环。


## 需求修改与重新规划闭环（2026-10-26，本轮最新）

发现并修复：原接口提前 commit 偏好与解析出的节奏，导致上游失败后新需求与旧行程混用；
跨字段无效输入还可能写入后使行程无法读取。前端提交时提前清空指令且桌面隐藏修改入口。

实现：

- requirements.revised_request 在内存合并并完整校验，合法后才进入节流及外部调用。
- 成功后同事务保存需求、预算、行程与版本；失败不改变旧需求/旧行程/版本。
- 提交前重读版本与完整需求，检测其他修改则返回 409；不宣称已有跨进程写锁或多用户隔离。
- PreferenceOverrides 新增 daily_end_time、transport_modes、must_visit_places、excluded_places、travel_preferences。
  空列表清空已有值；总预算覆盖保持旧有切换 total 口径行为；notes 空字符串可清除。
- 全角/空白/大小写地点冲突在创建及修改时按统一 normalized_name 检查。
- 工作台增加交通、结束时间、必去/排除入口，桌面与窄屏共用一份表单。
- 失败保留输入；成功清空指令并按保存结果回填；快速重复点击只发一次请求。
- 修改自然语言示例，避免暗示当前解析器支持指定日期或上午时段。

主要文件：backend/app/api/routes/trips.py、schemas/plan.py、schemas/travel.py、core/text.py、
services/planner/requirements.py、repositories/trips.py；前端 edit-toolbar.tsx、trips/[id]/page.tsx、
lib/replan-form.ts 与 lib/types.ts。无新依赖、环境变量或数据库迁移。

验证：

- 后端全量 353 passed / 6 deselected：新增 13 项，覆盖无效需求、上游/落库失败回滚、
  指令节奏失败不保存、路线 mode/必去/排除/时间窗的实际 mock 规划效果、清空与刷新、
  保持人均预算、并发修改检测与无效需求不占用节流窗口。
- 前端 35 项（新增 4 项）；Lint、TypeScript、Next.js 隔离源码副本生产构建通过。
- Chromium 生产构建 79 项断言：360/768/1440px × 明暗主题；桌面入口、单表单、时间/名称冲突、
  失败保留、重复提交、结构化请求、成功回填与刷新、无横向溢出、无未捕获异常。
- 浏览器使用显式模拟 API；后端用厂商替身，不代表真实厂商端到端验收；未调用付费 API。
- 证据与截图 /workspace/replan-requirements-audit/；隔离构建 /tmp/travel-replan-check-v83wgvz9/frontend，
  未改动原有 .next、用户数据库或小红书登录。

保留限制：自然语言按天/时段控制、完整费用覆盖、预算优化、多用户与真实厂商验收仍未完成。


## Agent 架构审查（2026-10-26，本轮最新）

仅阅读、只读复现与方案记录，未修改业务逻辑。详细结论见 AGENT_ARCHITECTURE_REVIEW.md。
确认当前为 LLM 固定工作流而非自主工具循环；建议保留单编排器和确定性排程。
P1：锁定标记在重规划丢失、必去名称匹配不一致、指令接受但不执行、地图工具契约与厂商路由不一致、
缺少全程预算和在途互斥。P2：缓存/客户端生命周期、路线矩阵成本、全程计量、有限修复。
现有相关测试 55 项通过，但独立复现确认部分未覆盖的不变量确实失败，不能将测试数作为已修复声明。
复现证据 /workspace/agent-architecture-audit/，未调用真实付费 API、未改用户数据库。


## Agent 架构修复（2026-10-26，本轮最新）

修复审查A1–A7，A8完成共享用量与失败日志，持久化失败运行账本仍未实现；A9有界跨日期修复保持后续增强。
主要变更：锁定最终不变量及优先排程、归一化唯一地点解析、自然语言编译白名单、PlannerMapTools/注册表接入、
总deadline/HTTP预算/在途互斥、并行分支取消与收敛、客户端关闭与凭据隔离共享缓存、真实请求计量、相邻路线补查。
补充修复百度路线保存/刷新后厂商及坐标系丢失，禁止旧来源锁定跨厂商误配，规则恢复的理由正确标为rule。

锁定缺失的既有测试从“成功后仅提示”加强为“必须422中止保存”，保留了缺失ID断言，不以删断言绕过问题。
既有API测试的地图替身从高德客户端移到完整规划工具边界，原规划/持久化业务断言保留。

新增34项架构回归，后端全量387 passed / 6 deselected；最终定向回归另记录于工具运行结果。
前端35项、Lint、TypeScript、隔离源码生产构建通过；Chromium生产构建53项（360/1440px、双主题）通过。
覆盖锁定刷新与二次重规划、冲突回滚、必去名称、未支持/部分/空指令、期限与重试预算、在途保护、
兄弟任务取消、相邻路线与跳过后的补查、缓存命中及抓取时间、资源关闭、百度完整工具链的保存与刷新。

验证均使用模拟厂商/HTTP或模拟页面API；不代表真实百度/小红书/付费模型端到端成功。无新增依赖和数据库迁移，
未触碰用户数据库、未部署公网、未重新发起小红书登录。三个新配置已同步AGENTS与.env.example。
证据 /workspace/agent-architecture-fixes/；前端构建 /tmp/travel-agent-fixes-ap3c6v8f/frontend，不改原有.next。

边界：在途保护/限额是单进程运行控制，没有崩溃恢复、跨进程互斥、完成请求幂等重放或HTTP断连自动取消承诺；
同步SQL不能被asyncio期限抢占；无API回复时token/费用仍无法核实。缓存命中不代表永久有效或取得额外数据授权。


## 一次有界规则修复（2026-10-26，本轮最新）

继续完善 Agent 架构审查 A9：完整规划初排校验后，只提出一次跨日调整，将一个未锁定地点移到另一日。
优先必去遗漏、已核实营业冲突及其他遗漏；不新增地点、不再次调用模型，不把未知信息当事实。
采用前重排两日并重验全行程：保留全部已安排地点与锁定日期、诊断严格改善、没有新的错误和关键超限、
受影响路线全部可核实才采用；否则保留原初排和原 issues。超时/额度耗尽仍中止整次请求，不吞掉控制错误。

路线使用运行内 RouteMemoTools 复用，新边按原预算查询；清除受影响天的旧模型主题/餐饮区域及旧总体建议，
移动理由正确标为 rule。说明沿用快照的 degraded 容器保存；页面用产品标题和信息/警示语气区分采用与未采用，
不再暴露内部 feature 字符串。手动编辑和补日期不执行跨日修复。无新依赖、环境变量或数据库迁移。

主要文件：services/planner/repair.py、pipeline.py、scheduler.py、map_tools.py；
frontend/lib/planning-notices.ts、app/trips/[id]/page.tsx；schemas/plan.py 更新说明容器语义，AGENTS和架构文档同步。

验证：

- 后端全量400 passed / 6 deselected；新增13项，覆盖必去遗漏、真实已知休息日、未知日期/未核实数据、
  锁定不移动、无可用目标、未知路线拒绝、预算/步行安全、一次试排、路线复用、控制错误传播和API保存刷新。
- 前端39项（新增4项）；Lint、TypeScript、隔离源码副本生产构建通过。
- Chromium生产构建73项：360/768/1440px × 明暗主题 × 采用/未采用修复，
  验证具体说明、语气、无内部标识、无“全部核实”误导、刷新保留、无横向溢出或未捕获异常。
- 浏览器响应由真实代码的规划/持久化链路配厂商替身、内存SQLite生成，再显式模拟API展示；
  不代表真实厂商端到端验收。未调用付费API，未触碰用户数据库或原有.next。
- 证据 /workspace/plan-repair-audit/；生产构建 /tmp/travel-repair-check-pyj3gmgt/frontend。

仍未实现：自动追问/澄清闭环、多地点/多轮全局搜索、持久化后台任务恢复。规则不保证最优，
未通过采纳检查的方案仍需用户处理原有问题，价格、路线和营业信息缺失时不会猜测补齐。

## 版本历史/对比/恢复审计（2026-10-26，本轮）

完成：新快照记录完整需求、锁定状态版本化、历史预览及差异、恢复另存新版本、旧快照降级、并发预览保护与原子回滚。
修复：SQLite 采集时间丢时区造成首次恢复响应和刷新不一致；详情读取快照用量与示例标识。
主要文件：planner/versions.py、schemas/plan.py、repositories/trips.py、routes/trips.py、version-history.tsx、use-plan-versions.ts、工作台页面。
验证：后端 414 passed、6 deselected（live 未运行），新增 14 项版本测试；前端 40 项，类型/Lint/隔离生产构建通过。
生产 Chromium 在三种宽度与双主题共 73 项断言：按需加载、当前/损坏版本禁用、旧需求提示、真实差异展示、409 保留预览、连点仅发一次恢复、另存及刷新、无横向溢出及无未捕获异常。
记录：`/workspace/version-history-audit/REPORT.md`（测试隔离数据库和替身厂商，不代表真实外部服务验收）。
限制：无用户身份隔离/跨进程在途锁；历史费用/营业/路线未重新获取。配置：无新增。下一步按既定顺序实现需求澄清。

## 需求澄清阶段（2026-10-26）

完成：规则识别缺失/张力需求、至多 3 问、保留未知选项、回答进入统一规划请求、过期状态拦截与失败输入保留。
主要文件：planner/clarifications.py、schemas/plan.py、routes/trips.py、requirement-clarification.tsx、lib/clarifications.ts、工作台页面。
测试：422 后端 passed、6 live deselected；43 前端测试，类型/Lint/隔离构建通过。生产浏览器 55 项断言通过：默认保留未知、回答真实提交、错误保留、状态保护、连点拦截、刷新与 360/768/1440px 双主题。
无需新配置。限制：是主动打开的规则澄清，不宣称模型自动追问；金额只检查已知费用。下一步经验文本/文件导入。

## 经验文本/文件导入阶段（2026-10-26）

完成：新独立资料表、导入幂等/来源追溯、真实经验库、分页精确筛选、全文/移除、同城同名地图候选引用和历史保留。
主要文件：schemas/experience.py、repositories/experiences.py、routes/experiences.py、travel_notes/imported.py、planner/pipeline.py、经验页/experience-workspace.tsx、import-panel.tsx、experience-import.ts。
测试：440 后端 passed、6 live deselected；新增 18 个导入测试（含输入参数化），验证模型接收参考且不改 POI 事实、引用回读、删除后新旧版本边界。
前端 47 项、类型/Lint/隔离构建通过。生产 Chromium 73 项断言：真实文件读取与无效文件拒绝、失败输入保留、列表与来源标记、全文、刷新、筛选、删除与 360/768/1440px 双主题布局。
新表通过 create_all 创建，无重建原表；测试仅用独立数据库，未启动新版服务修改用户数据库。无新环境变量。
限制：未实现 URL 抓取/PDF/OCR/自动结构化抽取/用户隔离；导入原文未独立核实。下一步预算费用补全。

## 分类预算补全与最终回归（2026-10-26，本轮最终）

完成：整趟所有人的分类填报、未知/零区分、交通/住宿范围、独立持久化、币种对照、缺项/超支及全部填报后的差额。
修复：原费用 validator 忽略 2% 内超支、币种混加及硬编码「元」；每日与行程小计改为同币种已知金额。
浏览器额外发现预算区和澄清区初始 React key 相同，异步加载可能残留重复面板；现按功能加前缀并验证每种面板只存在一份。
主要文件：schemas/budget.py、repositories/budgets.py、planner/budget.py、routes/budgets.py、scheduler/editor/validators、budget-editor.tsx、budget-estimates.ts、工作台。
验证：后端 454 passed、6 live deselected，新增 14 个分类费用/币种专项用例；50 项前端测试，类型/Lint/独立生产构建通过。
最终同一生产构建：版本 73、澄清 55、导入 73、预算 91，共 292 项 Chromium 断言通过（360/768/1440px × 明暗），无未捕获异常/横向溢出。
预算覆盖旧状态拒绝、失败输入保留、0.01 元超支、空白与零、币种隔离/旧金额对照、刷新保存和重复面板回归。
新分类表仅需 create_all 新建，不重建原表；所有运行均使用独立测试数据库和模拟外部服务，未修改用户数据库或调用付费 API；无新增环境变量/依赖。
限制：费用仍为人工估算，未自动参与选点预算扣减；无自动核价/完整外部费用覆盖/汇率换算/预算主动优化，亦无新增真实小红书/地图/模型验收。
详细复现资料：/workspace/version-history-audit/、clarification-audit/、experience-import-audit/、budget-estimates-audit/。

## 分类费用参与选点（2026-10-26，本轮最新）

完成：同币种整趟费用分配、活动上限不重复扣减、候选低报价优先、模型结构化上下文、显式启用入口、费用状态保护与快照回读。
主要文件：planner/budget_allocation.py、planner/budget.py、pipeline.py、schemas/budget.py/plan.py、routes/trips.py、llm/prompts.py/service.py、budget-editor.tsx、budget-estimates.ts 和工作台。
后端新增 21 项专项：人数/预算口径、未知/零/排除类别、精确超支、币种隔离、排序不删候选、真实 LLM MockTransport 请求、保存与快照、必去/锁定、显式启用、旧/跨行程摘要、外部费用变更及上游失败回滚。
全部 475 passed、6 live deselected；前端 53 项，类型/Lint/隔离生产构建通过。
新增浏览器 97 项通过：金额未保存禁用、固定预留/上限、失败保留、实际请求标志与摘要、连点保护、成功刷新与快照通知、未知类别、固定超支、币种不符及唯一面板；覆盖 360/768/1440px 双主题，无异常/溢出。
专项复现资料 `/workspace/budget-allocation-audit/`；fixtures.py 使用真实 API 与隔离数据库，地图/模型是替身；浏览器接口为 mock。
无新增配置/依赖/数据库迁移，未改用户数据库，未调用真实付费 API 或恢复小红书登录。
限制：地图报价没有可靠每人/整组口径，仅作排序参考，未实现自动采价/完整核价/汇率或保证总开支的预算优化。

本轮最终兼容性回归：同一生产构建上预算选点 97 项，加版本 73、澄清 55、导入 73、原分类预算 91，共 389 项浏览器断言通过。

## 费用出处与报价可靠性（2026-10-26，本轮最新）

完成：分类费用来源名称/链接/核对日期/备注；仅为对应金额保留来源、原子保存/清空、来源变动使旧规划请求过期、当前与历史费用快照。
修复：高德 v5 business 报价漏读；百度报价误用 amap_poi；无效/非有限/超限价格导致解析异常；地图消费参考被误写成门票及固定 CNY 展示；字段来源记录硬编码高德/报价过度标 verified。
主要文件：schemas/budget_evidence.py、planner/budget_evidence.py、repositories/budgets.py、models.py、budget.py/budget_allocation.py、versions.py、amap/client.py、baidu_provider.py、repositories/trips.py、budget-evidence-fields/summary.tsx、budget-editor.tsx、budget-estimates.ts、place-detail-card.tsx。
后端 509 passed、6 live deselected，新增 34 项专项（含参数化）：v5/旧数据字段、坏价格、百度/历史来源、元数据输入与 URL、金额匹配、清空/旧客户端、事务失败、历史/恢复、级联删除、出处不发送模型。
前端 57 项、类型检查/Lint/隔离生产构建通过。新增浏览器 95 项：来源字段、失败保留、保存与回读、元数据草稿拦截、快照/当前独立、版本来源、清空保留金额、消费参考/币种标签，360/768/1440px 双主题无异常/横向溢出。
旧功能 389 项浏览器断言通过。资料：/workspace/budget-provenance-audit/；API fixtures 用隔离 SQLite 与测试替身，UI 使用模拟接口，额外外币报价仅为显示契约测试。
无新增依赖/环境变量，新来源表由 create_all 新建，不重建旧表；未修改用户数据库，未调用真实付费接口。
限制：用户填写不是独立核价，报价缺计价单位/适用日期，未自动抓取官网/票务价格、提供汇率或保证实际总支出。

## 费用单价换算与适用日期（2026-10-27，本轮最新）

完成：每类别可选单位/单价/明确数量换算、显式应用与移除明细、分类总额一致性检查、适用日期状态、冲突时阻止按费用规划、历史费用快照保留原明细。
后端主要文件：schemas/budget_evidence.py（BudgetPricing/严格日期与范围校验）、schemas/budget.py（适用性/规划阻止原因）、planner/budget_evidence.py（金额关联与日期判断）、planner/budget.py（报告与外部调用前拦截）。
前端主要文件：budget-pricing-fields.tsx、budget-evidence-fields/summary.tsx、budget-editor.tsx、lib/budget-estimates.ts、lib/types.ts。
确定性口径：单价与数量最多两位小数，乘积 ROUND_HALF_UP 到分；后端 Decimal、前端整数分/百分数量 BigInt；不接受伪造 total，拒绝总额不符和超上限。
数量不从成人/儿童、房间或旅行天数推断。直接总额方式仍可用，切换时清除计价输入、保留总额；混合票价暂用总额与备注。
适用日期按整趟比较、含边界；未知范围、日期未定和单侧范围分别显示，不把核对日期当有效期；排除的交通/住宿不阻止预算选点。
已知范围不覆盖时允许保留/保存金额，但专用预算规划前端禁用、后端 422，并保持旧安排；普通规划不隐式使用这些费用。
后端 539 passed、6 live deselected（新增 30 项），前端 60 项（新增 3 项）、类型/Lint/独立目录生产构建、OpenAPI 契约与 git diff --check 均通过。
最终同一生产构建：新增交互 127 + 原预算选点 97 + 原费用填报 91 + 出处 95 + 版本 73 + 澄清 55 + 导入 73 = 611 项浏览器断言通过；360/768/1440px × 明暗主题，无未捕获异常/横向溢出。
新增浏览器覆盖半分舍入、显式应用、失败保留、来源范围提交、保存回读、预算选点快照、切回总额/移除明细、历史引用与改期后的拦截；各回归证据独立保存在 /workspace/budget-pricing-audit/。
fixtures 来自真实本地 API/隔离 SQLite/地图与模型替身，浏览器模拟接口；上述结果不等于真实厂商价格或服务验收。未修改用户数据库，未访问出处网页或真实付费 API。
本轮无新增表/迁移、依赖或环境变量，继续复用出处 JSON；无须用户补配置。报价/数量/适用范围全部用户填写，仍未独立核价。
下一步：分类下多笔费用与混合票种汇总；授权价格源、汇率及完整预算优化仍待开发，小红书登录保持暂停。

## 多笔费用与混合票价（2026-10-27，本轮最新）

完成：每类最多 20 笔费用；分别填写名称/出处/链接/核对日期/备注、计价单位/单价/明确数量、适用期和可选使用期；显式应用汇总、增删与移除，历史引用独立保留。
主要后端文件：schemas/budget_evidence.py、schemas/budget.py、planner/budget_evidence.py、planner/budget.py、planner/budget_allocation.py；前端：budget-citation-fields.tsx、budget-line-item-fields.tsx、budget-line-items-fields.tsx、budget-line-items-summary.tsx、budget-evidence-fields/summary.tsx、budget-editor.tsx、lib/budget-estimates.ts、lib/types.ts。
金额规则：先逐笔 ROUND_HALF_UP 到分，再同币种汇总；分类单笔 pricing 与 line_items 互斥。有任一笔未知时分类总额必须留空，单价 0 明确已填价。已知明细仍计入报告小计，固定部分仅预留一次，余下未知继续提示且无余额推算。
日期规则：每笔使用起止成对、可同日，需在旅行内；其价格适用期仅需覆盖相应使用段，无使用期则按整趟。类别自身范围仍检查整趟；冲突点名该笔并阻止按费用规划，普通规划保持原方式。
保存规则：应用不自动保存，失败保留草稿，明细变化须重新应用；删除单笔不自动改总额，移除全部可保留直接金额；金额与来源同事务，细项改动使旧规划请求过期。旧客户端省略 evidence 时保留未变金额对应记录，包括含未知的明细。
快照规则：金额未知的明细也保存到预算选点快照，当前补价/清空不改历史；恢复历史不覆盖当前费用填报。标签/链接/备注不向模型发送，只发送必要分配和标准类别名称。
验证：572 后端 passed、6 live deselected（新增 33 项），66 前端测试（新增 6 项）、类型/Lint/隔离生产构建、OpenAPI 和 git diff --check 通过。
后端专项覆盖：混合成人/儿童票、免票/全未知/部分未知、逐笔半分舍入、最大 20 笔/超限/非法字段、使用日期/来源 URL、过期保护、事务失败回滚、未知明细快照/恢复、固定部分预留/超支、敏感明细不进模型。
最终同一生产构建：新增明细交互 199 + 旧单价日期 127 + 预算选点 97 + 费用填报 91 + 出处 95 + 版本 73 + 澄清 55 + 导入 73 = 810 项浏览器断言全部通过，360/768/1440px × 明暗主题，无未捕获异常或横向溢出。
新增浏览器覆盖：增删保留正确行、未知不当零、应用/保存/失败保留、输出字段不提交、独立使用日期、补价/刷新、历史仍保留原未知报价、移除保持总额、日期冲突、固定部分预留和小计避免漏算；审看过 360px 展开表单截图。
证据：/workspace/budget-line-items-audit/，fixtures 来自真实本地 API、隔离 SQLite 和地图/模型替身，UI 模拟接口。结果不代表实时价格或厂商验收；未改用户数据库，未访问出处网页或调用真实付费 API。
无新增依赖、环境变量、表或迁移，继续复用费用出处 JSON。无需用户配置；单价/数量/范围仍用户填写，尚未独立核价、推断儿童政策或换汇。
下一步：可做离线行程导出；授权价格源、独立核价、汇率和完整预算优化仍待开发，小红书登录继续暂停。

## 交互式 HTML 行程导出（2026-10-27，本轮最新）

完成：工作台选择附带内容 → 读取已保存快照 → 隔离交互预览 → 单文件 HTML 下载；离线按天切换/筛选活动/详情展开收起/明暗主题，打印包含全部日期并恢复原视图。
主要后端：schemas/export.py、repositories/exports.py、services/exports.py、api/routes/exports.py、main.py；前端：components/trip/trip-export.tsx、lib/trip-export/{document,activities,budget,html,styles,runtime}.ts、lib/api.ts/types.ts 和工作台页面。
一致性：GET /api/trips/{id}/export?include_budget=true|false 在首次读取前显式 SQLite BEGIN，行程/费用同一只读快照。并发写提交测试证明后读费用仍为原快照；不创建版本、修改费用、抓取网页、请求厂商或写服务器文件。响应 no-store，无活动/草稿 422，旅行缺失 404。
内容：保存时需求/日期/活动/地点地址与坐标/路线说明/费用报价/来源/问题和降级提示；可选当前分类费用与当时选点参考、经验及私人补充说明。未保存草稿不进入文件；未勾选附件不隐藏在原始 JSON 中，无状态摘要/服务端用量/后端地址或服务密钥嵌入。
费用/事实边界：当前分类填报与历史参考明确区分，保留未知价/未核实营业路线、示例地点与经验和矛盾提示；不将消费参考叫门票，不假设实际整趟余额。分类费用开关仅控制附加填报/选点参考，正文仍保留行程总预算与原活动报价。
安全：所有动态正文/属性转义，来源链接排除脚本/本地协议、账号密码和常见访问令牌；脚本为静态 DOM 操作，不执行用户文本，不用 eval/innerHTML/远程请求。随机 128-bit nonce CSP，内嵌 iframe 不授予同源权限；Blob URL 随更新/卸载释放。
验证：578 后端 passed、6 live deselected（新增 6 项）、74 前端（新增 8 项）、类型/Lint/隔离生产构建、OpenAPI 与 git diff --check 通过。后端覆盖只读/并发一致性/旧当前费用区别/草稿与异常；前端覆盖转义、危险链接、字段排除、未知日期/费用、文件名和统一 API。
最终生产浏览器新增 146 项：实际下载/错误无文件/改选项失效、sandbox 预览、独立离线页面筛选/主题/详情/打印全日期并恢复、未知/示例/历史费用、JS 关闭原生详情、恶意文本不能执行及零外部请求；360/768/1440px 双主题无异常或横向溢出，审看了 360px 离线页面截图。
既有 810 项（明细 199、单价 127、预算选点 97、填报 91、出处 95、版本 73、澄清 55、导入 73）在同一最终生产构建回归通过；合计 956 项断言。
环境限制：浏览器策略对 file:// 导航返回 ERR_BLOCKED_BY_ADMINISTRATOR。未修改或绕过策略；用实际下载 HTML 文件原始字节创建 Blob 独立页面、offline=true 验收，所有离线页面无 http(s) 请求。此结果证明下载内容的自包含离线交互，不代表此环境直接双击 file:// 的实测。
资料：/workspace/html-export-audit/，实际 API/隔离 SQLite/外部替身生成快照后明确覆盖示例标记/未知路线/恶意测试文本；前端合约 fixture 在 tests/fixtures/trip-export.json。均非真实 POI、价格或小红书数据。无新增真实厂商验收或用户数据库修改。
无需新增配置/依赖/表或迁移。地图瓦片、在线图片未打包；出处链接需联网后主动打开，文件不会随后续行程修改自动更新。无公开分享链接或服务器文件存储，小红书登录保持暂停。
后续可补指定日期范围与精简分享内容；本轮 HTML 导出已完成。

## 指定范围 HTML 导出（2026-10-27，本轮最新）

完成：整趟/单日/连续多日选择，范围/日期/原天数编号在预览、页头、标题和文件名中保持；切换范围移除旧文件，未选日期活动/经验不进入 HTML DOM。
主要文件：lib/trip-export/scope.ts（验证与不可变投影）、document.ts/budget.ts、components/trip/trip-export-range.tsx、trip-export.tsx、工作台、lib/types.ts、tests/trip-export.test.cjs；服务端 API/模型/事务契约不变。
规则：按原 day_index 连续区间（含端点），日期未定不造日历；拒绝倒置/非整数/越界/缺失/无活动范围。请求前校验一次，读取最新快照后再次校验，失效不静默裁剪。
部分导出仅保留所选日期的按天问题；全局问题标「整趟提示」。不附无法按天划分的 degraded 和整趟 overall_advice；经验示例标记按所选记录重算，原快照不被修改。
费用：原需求/总预算与可选费用附件维持全程口径，不平均分摊，费用区明确不能当作所选日期总费用；附件仍可含范围外的价格明细。范围不是脱敏/匿名化功能。
离线脚本不改动；「全部日期」、搜索与打印只操作已经输出的天数 DOM，无法恢复未导出活动。原始文件不含被省略活动的隐藏 JSON。
验证：后端 578 passed、6 live deselected；前端 80 项（新增 6 项范围测试）、类型/Lint/隔离生产构建/git diff --check 通过。覆盖单日、连续多日、全范围、未知日期、无活动、非法/缺失范围、原数据不变与费用口径。
生产浏览器：新增范围 122 项 + 原整趟 HTML 导出 146 项，共 268 项通过；360/768/1440px 双主题，无未捕获异常或横向溢出；离线内容无 HTTP 请求，审看 360px 部分文件截图。
新增交互覆盖倒置请求前拦截、范围版预览/实际下载文件名与原文、按天/全局提示区分、非日说明省略、费用不分摊、离线搜索/全部日期/打印不能找回其他活动、回切整趟、最新快照缺少日期的失败保护。
本轮针对范围与原整趟导出回归；其余功能的浏览器结果保留在前轮审计，没有把旧 956 项重复计入本轮。资料 /workspace/html-range-audit/，均为隔离示例合约/模拟接口，不代表真实厂商数据。
file:// 浏览器策略限制不变，按下载字节在断网 Blob 独立页面验收，未绕过策略。无新依赖、配置、数据库变更或付费调用；小红书登录仍暂停。
后续可补精简分享字段选择；本轮范围导出完成，无需用户提供配置。

## HTML 精简分享字段选择（2026-10-27，本轮最新）

完成：一键精简/恢复默认、费用/需求/电话坐标/规划原文独立控制，与原经验/说明/分类费用选项和日期范围组合；选择改变即清除旧文件，原行程/费用不变。
主要文件：frontend/components/trip/trip-export-fields.tsx、trip-export.tsx、lib/trip-export/options.ts、document.ts、activities.ts、lib/types.ts 与 tests/trip-export.test.cjs；同步项目文档。无后端修改或服务端导出契约变更。
费用父开关关闭时 include_budget=false，且生成器强制排除整趟预算、当日小计、活动报价和当前/历史分类附件，即使调用参数矛盾也不泄出附件；再次打开父开关不偷偷恢复子选项。
精简预设排除人数/偏好/必去排除列表、电话/坐标、所有规划自由原文、费用/经验/私人补充说明；保留日期、时间、活动名称/类型/地址、来源/样例、结构化营业与核实状态、真实交通耗时/距离或未知。
省略规则原文后保留级别和所属日期，省略降级原文仍保留标准标题并说明应查看完整方案；不把原文缺席说成问题已解决。费用缺席明确不等于免费。
边界：仅字段选择，不做自动匿名化；日期/名称/地址仍在，其他用户主动勾选的自由文本/经验/费用出处备注可能重复被关闭字段，UI/文件明确提示检查。不会删除原数据或生成云端公开链接。
验证：后端 578 passed、6 live deselected（原有 Starlette/httpx 弃用提示 1 条），前端 86 项（新增 6 项）、typecheck/Lint/隔离生产构建/git diff --check 全部通过；没有真实付费 API、外链抓取或用户数据库操作。
单元覆盖：旧调用兼容、默认/精简字段差异、费用父子参数冲突与无费用快照、每类字段独立、手动重开说明/经验、范围组合、原始快照不变、自由文本不自动脱敏。
最终同一生产构建浏览器：分享新增 188 + 范围 122 + 原 HTML 146 = 456 项通过。360/768/1440px 明暗主题无横向溢出/未捕获异常，断网内容无 http(s) 请求；审看 360px 精简离线文件及工作台截图。
浏览器覆盖：预设本地生效/不额外请求、旧文件失效、七项选择状态、费用 API 查询参数、实际下载字节排除所有测试标记、说明单独重开不恢复其他字段、保留范围、父子复选框、离线筛选/打印无法找回省略内容。
资料：/workspace/html-share-audit/（ui.json 188 项，regressions/range/ui.json 122 项，regressions/export/ui.json 146 项，下载 HTML 与截图）。全部为明确示例合约/模拟接口，不代表真实 POI/价格/小红书内容。仅上述导出浏览器回归在本轮运行，未把更早其他模块结果计入。
环境仍禁止 file:// 直接导航；使用实际下载字节生成独立 Blob 页面、offline=true 验收，未绕过策略，也不宣称直接双击文件实测。无新依赖、环境变量、数据库迁移或用户配置；小红书登录继续暂停。
下一步建议行前核对清单；授权价格源/独立核价、汇率、在线地图/图片打包和真实厂商验收仍未实现。

## 行前核对清单与后端冷启动修复（2026-10-27，本轮最新）

完成：显式读取行前清单、类别/原日期/整趟/未记录筛选、跳转活动、逐项人工确认/撤销持久化、刷新/重开保留、资料变化重核、过期/失败保护；人工记录不修改原有事实、问题、费用或版本。
主要文件：backend/app/{schemas,repositories,services,api/routes}/preflight.py、services/preflight_rules.py、db/models.py/main.py；frontend/components/trip/preflight-checklist.tsx、lib/preflight.ts/types.ts/api.ts 和工作台；tests/test_preflight.py、test_startup_imports.py、frontend/tests/preflight.test.cjs 及 API 测试。
确定性规则覆盖出行日期、示例/未核实地点、营业时段、景点预约要求、已保存路段/往返住宿衔接、纳入预算类别的空/部分未知/日期/币种/超支问题与现有规则提示。没有结构化预约资料，始终提示人工核实是否需要预约，不从自由文本宣称已订票。
三种事实状态 unknown/conflict/reference 与人工 checked 独立；已勾选仍显示未知/冲突，不将计数当行程就绪率。人工记录只含指纹/时间，暂无核对备注或证据。清单当前不进入 HTML，面板明确提示。
存储：新增 trip_preflight_checks（trip_id 主键/级联外键、checks JSON、revision），沿用 create_all 建缺失表，不改旧业务表列；无新增依赖/环境变量，未在用户数据库执行初始化或操作。
一致性：GET 首次查询前 SQLite BEGIN，详情/费用/记录同一只读快照，no-store；PUT mutation_guard + 行程写锁（保留 updated_at）+ 比较全报告状态摘要/当前合法项，失败回滚、同状态幂等、成功原子保存。严格 JSON 布尔/64 位哈希/拒绝额外字段，不收客户端自定义核对项。
失效：方案/需求/事实变化后取消有效勾选并保留上次时间；费用/出处变化仅使费用项失效，忽略既有费用写锁可能改变的 generated_at。全报告摘要含项指纹，规则文本更新也会拒绝旧写入。恢复旧方案生成新版本，不能恢复旧人工记录。
前端：服务端状态在页面经 lib/api.ts 获取，组件只展示/筛选；上下文变化隐藏旧报告，错误保存不乐观勾选，刷新后才能继续。报告方案与工作台版本不符时提示且禁用定位；连续定位同一活动仍滚动，日期按真实 day_index 找到页面索引。修复两个下拉框的独立 label/htmlFor 关联。
独立启动修复：新进程导入 app.main 暴露既有 map→registry→amap.client 与 planner→pipeline→map/llm→runtime 环；map/planner/llm 包对重入口按需加载，TYPE_CHECKING 保留静态类型与原公开导出。不调整地图/模型/排程业务逻辑。
验证：604 后端 passed、6 live deselected（新增核对 20 项、独立进程启动 6 项），前端 90 项（新增筛选/上下文 3 项与 API 1 项）、类型/Lint/隔离生产构建/OpenAPI/git diff --check 全部通过。原有 Starlette/httpx 弃用提示 1 条。
后端覆盖：只读/原方案费用不变、来源未知保留、记录幂等/撤销、过期/跨趟/伪造项/严格输入、改期重核、仅费用失效、出处变化、历史恢复不复活、失败回滚、规划互斥、部分未知/排除类别/币种日期超支、真实零路段/示例来源、SQLite 并发快照、级联清理及规则文本变化保护。
冷启动：六个全新 Python 进程从主入口/地图客户端/公开注册表/runtime/模型服务/公开规划模型导出启动并检查 OpenAPI；另起 Uvicorn 8034，使用显式隔离 /workspace/preflight-audit/smoke.db，经 HTTP 创建示例草稿、读取空清单、新表与 OpenAPI 均通过，未碰用户库。
最终同一前端生产构建 /tmp/travel-preflight-final-0pxvn966/frontend：清单新增 151 + 分享 188 + 范围 122 + 原 HTML 146 = 607 项浏览器断言通过，360/768/1440px 明暗主题无未捕获异常或横向溢出；审看 360px 清单截图。
清单浏览器覆盖显式加载/失败/禁用、类别与原日期组合/空状态、保存失败不勾选及刷新恢复、409 提示、正确状态摘要/单项请求、重开保留/撤销、人工勾选后未知仍在、未记录筛选、跨日/连续定位、版本不符禁止定位、改期资料复核与草稿空清单。
证据 /workspace/preflight-audit/（ui.json 151，regressions/share/ui.json 188，regressions/share/regressions/range/ui.json 122，regressions/share/regressions/export/ui.json 146，fixtures.py/json、截图及启动日志）。全部示例/外部替身/隔离 DB，不代表实际 POI/预约/价格验收；本轮只计上述浏览器回归，未累加更早其他模块结果。
限制：不接入预约/票务/订单系统，不核验实时价格/营业变化；不自动取消实际冲突或改变规划约束。HTML 不含清单，原导出离线验收仍以实际下载字节 Blob 页面进行，未绕过 file:// 策略；无新增真实厂商请求或小红书账号操作。
下一步：可选将清单快照加入离线 HTML，保留人工核对与未知/冲突状态、所选日期和分享字段边界；小红书登录继续暂停，无需用户补配置。

## HTML 行前核对快照附件（2026-10-27，本轮最新）

完成：导出内容显式选择只读行前核对快照，同一已保存状态读取、离线类别/日期/未核对筛选、原日期与分享选项裁剪、打印/JS 关闭可读、人工状态变化时旧预览失效且保留选项；记录本身仍在工作台修改。
主要文件：backend/app/schemas/export.py、services/exports.py/preflight.py、api/routes/exports.py；frontend/lib/trip-export/preflight.ts/preflight-runtime.ts/document.ts/styles.ts/options.ts、types.ts/api.ts、TripExport/TripExportFields/PreflightChecklist 与工作台；后端 test_exports.py、前端 trip-export/API 测试及相关文档。
接口：GET export 增加 include_preflight=false，新增可空 preflight DTO，schema_version 仍 1。明确开启才从当前 Session 的同一显式 SQLite BEGIN 读取人工记录，复用 report_from_snapshot，详情和费用各只读取一次；两个选项都关闭不读费用/人工记录，费用附件关闭但需要清单时只在内部读取费用。
安全与数据边界：DTO 排除原文 message、项 key、activity_key、写入状态摘要/指纹，文件不嵌入原始 JSON；动态标题转义，脚本均固定 DOM 筛选，无网络/存储/写回或动态执行。清单与行程版本不一致、请求清单缺失时明确失败，不生成静默缺项文件。
状态：保留 unknown/conflict/reference 与人工 checked/checked_at/needs_recheck，过期记录不计有效勾选；文字明确只读、不代表独立核实/已预约/就绪，不能把人工记录当事实或取消实际问题。
范围与分享：仅所选日期和整趟项进入 DOM，费用类别须费用总开关及分类附件均开启；默认与精简预设关闭清单，手动重开也不能恢复已关闭的费用。计数仅针对附带项，整趟提示仍为原行程口径，不按天分摊。
交互：类别/原日期/未核对筛选独立于活动筛选，明确结果数与空状态；打印显示所有已输出项，结束后屏幕筛选保留，无 JS 时完整只读清单可见。未输出项不能被筛选/打印恢复。
预览失效：页面核对状态通过内部 preflightState 传入，源变化立即隐藏/清除旧 artifact、释放 Blob URL，保留面板与内容选择；生成序号拒绝晚到响应，避免清单刷新期间的旧请求重新出现下载链接。原费用/版本失效规则保留。
验证：610 后端 passed、6 live deselected（新增导出 6 项），前端 97 项（新增快照/过滤/状态/安全 6 项与 API 1 项），类型/Lint/隔离生产构建/git diff --check 均通过。原有 Starlette/httpx 弃用提示 1 条，未在本轮安装新依赖。
后端覆盖：默认不读、显式附件及元数据排除、勾选未知保留/无写库、费用附件独立、资料变化需重核、SQLite 并发提交时清单仍同一快照、详情/费用各读一次、无效查询；原核对与六种冷启动回归仍通过。
最终生产构建 /tmp/travel-preflight-export-final-skfc8lmd/frontend：新附件 173 + 工作台核对 151 + 分享 188 + 范围 122 + 原 HTML 146 = 780 项浏览器断言通过，360/768/1440px 双主题无未捕获错误/横向溢出，离线页面无外部 http(s) 请求，审看 360px 筛选清单截图。
新增交互覆盖默认关闭/单快照参数、真实下载原文无令牌、只读行与核对时间、原事实/过期状态、离线三种筛选/空状态、打印全部已附带项与返回视图、范围和费用裁剪、精简默认及手动附带、旧后端/版本不符失败、刷新/保存保留选择但清除文件、晚到响应不可恢复旧文件、无 JS 与恶意标题。
资料 /workspace/preflight-export-audit/（ui.json 173，regressions/workbench/ui.json 151，其内 share 188、range 122、export 146 的 ui.json；fixtures.py/json、实际下载 HTML 和截图）。全部隔离示例/外部替身，不代表实际 POI/预约或价格，未把更早其他浏览器模块结果重复计入。
另起隔离 Uvicorn 8035，显式使用该目录 http.db，经实际 HTTP 验证 include_budget=false&include_preflight=true 返回同版本只读 DTO/no-store，费用不附带且内部键/原文均无。未改用户数据库，未调用真实厂商或恢复小红书登录。
限制：离线只读，不保存或同步人工变更，不抓第三方页面/订单/报价。file:// 浏览器策略不变，使用实际下载字节生成独立 Blob、offline=true 验收，未绕过策略或声称本机直接双击实测。无新表、迁移、环境变量或配置。
下一步可做出行执行视图和下一站导航入口；真实数据源验收/独立核价/汇率及完整预算优化仍待后续条件。


## 出行执行视图与下一站导航（2026-10-28，本轮最新）

完成：已规划工作台新增「打开出行视图」→ /trips/[id]/go；按原日期查看当天非交通活动、已保存计划时间/地址/路段、下一项未完成安排。逐项自报完成/撤销，成功后更新下一项，刷新/重开保留；全部完成不跳日，未知日期不补日历。错误/空/加载状态齐全，保留原校验提示。
主要文件：backend/app/{schemas,repositories,services,api/routes}/execution.py、db/models.py、repositories/trips.py/preflight.py、main.py、tests/test_execution.py；frontend/app/trips/[id]/go/page.tsx、components/trip/execution-day.tsx/navigation-links.tsx、lib/execution.ts/place-navigation.ts/types.ts/api.ts、工作台入口及 tests/execution.test.cjs/API 测试。同步 README、PROJECT_CONTEXT、AGENTS 和架构/前端/需求/路线图。
存储与一致性：新增 trip_execution_progress（trip_id 主键/级联外键、revision、completions JSON），启动 create_all 只建缺失表，无旧表列迁移。GET 首查前 SQLite BEGIN，同一快照读取 detail/进度；PUT 复用 mutation_guard 和通用 lock_saved_trip 数据库锁，保留 Trip.updated_at/版本，再验证 state_token。事务回滚、同状态幂等、严格布尔/整数/有界活动键/64 位摘要，拒绝额外字段及伪造/交通段活动。成功仅改独立进度，无外部调用。
有效期：方案/需求/日期或版本变化使旧记录 needs_recheck，保留上次时间且不计完成；恢复历史另存新版本不能复活完成。独立费用写入不改安排，忽略 usage/planning_budget/generated_at，避免误清完成。保存裁掉已移除活动键，进度与行前核对/事实 verified/费用/原校验完全独立。
前端：页面经 lib/api.ts 读取和保存，组件仅展示与局部选择；无乐观成功，保存失败/409 后要求刷新并禁用完成/导航，请求序号防晚到响应。日期手选，下一项按保存顺序，无 GPS/时钟推断或目的地时区猜测。展示已保存到达路段不冒充从用户当前位置出发的实时路线，未知量不补零；示例地点/路线明确标记。全局 navigation.ts 曾发生同名 helper 冲突，已恢复原文件并改用 place-navigation.ts，最终该全局文件无 diff。
导航：真实 source/provider 匹配、confidence=verified 且坐标/坐标系合法才提供固定高德 HTTPS marker/navigation URI；GCJ02 直用，BD09/WGS84 复用已有转换并提示近似误差。样例/来源冲突/未知/无效坐标阻止导航。仅传目的地名称/坐标及 URI 选项，无起点、行程 ID/预算/需求/密钥，外链 noopener/noreferrer/no-referrer，选择交通方式不改需求。电脑需自己选择起点，手机可能由高德请求定位；本应用不定位。
协议核对：读取高德官方 [路线规划](https://lbs.amap.com/api/uri-api/guide/travel/route) 与 [地图标注](https://lbs.amap.com/api/uri-api/guide/mobile-web/point) 文档，核对 longitude,latitude、to、mode、policy、callnative、coordinate。省略起点仅移动端可用当前位置，PC 需选起点；ride 仅移动端支持。浏览器测试拦截 URI 并核对参数/请求头，没有向真实地图发送测试坐标，也未验证具体高德 App/手机兼容性。
验证：629 后端 passed、6 live deselected、原有 Starlette/httpx 弃用警告 1 条；新增后端 19 项；前端 106 项全通过（新增进度/导航纯逻辑 8 项及 API 1 项），npm run typecheck / npm run lint 通过。既有隔离生产构建 /tmp/travel-execution-nf2asa8z/frontend 成功，最终逐字节核对 app/components/lib/tests 与当前源码一致，路由产物含 /trips/[id]/go；未在提供预览的 .next 上重建。git diff --check 通过。
新增后端覆盖：只读无副作用、原行程/费用/核对/版本/updated_at 不变、手动乱序/撤销/幂等/旧标签页、日期及恢复失效、费用独立、严格输入、缺失/草稿/跨行程/伪造及交通项、失败回滚、规划锁、SQLite WAL 并发读取一致快照、级联删除。
最终同一构建浏览器：出行新增 146 + HTML 行前附件 173 + 工作台核对 151 + 分享 188 + 范围 122 + 原 HTML 146 = 926 项通过。覆盖 360/768/1440px 明暗主题、无未捕获异常、长名称/地址无横向溢出；审看 360px 页面截图。新测试覆盖入口、GET 错误重试、未来安排不自动完成、交通段不计数、方式/安全链接/无起点/无 referrer、写失败不伪成功、409/刷新、成功切换下一项、全部完成/重开/撤销/跨日、变更重核、新摘要、示例阻止、百度坐标转换、未知日期、空日及草稿。
测试脚本曾将 Alert 误作 role=alert（实际为 status），并在刷新完成前读取旧 DOM；已修正选择器和同步等待后全量重跑通过，未削弱断言或修改产品行为以迎合脚本。
HTTP：显式使用隔离 /workspace/execution-audit/http.db 的独立 Uvicorn，经真实 GET/PUT/readback/撤销恢复检查 no-store、进度持久化和原详情不变。仅测试替身数据，无用户数据库初始化/修改、无真实地图/模型/小红书调用。新表创建沿用既有启动，无新增配置或依赖，小红书登录继续暂停。
资料：[本轮验收报告](/workspace/execution-audit/REPORT.md)、ui.json（146 项）、regressions/html 及其嵌套 workbench/share/range/export 的 ui.json（共 780 项）、fixtures.py/json、http-smoke.json、build-verification.json、测试日志/截图/实际下载文件。测试源均为隔离示例或外部替身，不代表实际 POI/到访/价格；导航正例使用来源字段契约，不据此宣称真实地图已核实。
限制：导航需联网，无本应用实时路况/自动到访、离线进度写入/同步、完成证据或 HTML 执行进度附件。原 HTML 离线只读；file:// 环境策略沿用真实下载字节 Blob 断网验收，未绕过策略或宣称本机双击实测。下一步可选只读出行进度快照，离线可写同步需另行设计冲突处理。


## HTML 出行进度只读附件（2026-10-28，本轮最新）

完成：工作台及出行视图均可选择「附带出行进度快照（自报完成，只读）」，默认/精简预设关闭；同一快照读已保存详情/可选费用/行前核对/出行进度，日期范围过滤、未完成筛选、打印、无 JS 阅读与变更失效验证完成。文件仅表示导出时用户自报状态，不代表实际到访、已预约、独立核实或问题解决。
主要文件：backend/app/schemas/export.py、services/exports.py/execution.py、api/routes/exports.py、tests/test_exports.py/test_execution.py；frontend/lib/trip-export/execution.ts/execution-runtime.ts/options.ts/document.ts/styles.ts、lib/types.ts/api.ts、components/trip/trip-export.tsx/trip-export-fields.tsx、工作台与出行页面，以及 trip-export/API 测试。同步 README、PROJECT_CONTEXT、AGENTS、架构/前端/契约/路线图。
服务端：GET export 新增 include_execution=false，schema_version 保持 1，新增可空 execution={plan_version,items}；items 仅 day_index/title/start_time/end_time/completed/completed_at/needs_recheck，没有活动键、revision、指纹、令牌或自由说明。execution.report_from_snapshot 供原进度接口和导出共用，避免二次读详情。首次查询前 SQLite BEGIN，所有附件/详情同一读取快照，即使 WAL 并发提交也保持原状态。未选择不读进度，独选进度且关闭费用/核对不读费用，三附件同时开启详情与费用各取一次。no-store、无写库/文件/厂商调用。
有效期与展示：旧进度 needs_recheck 优先于 completed，保留上次时间且不计完成；只统计已输出非交通活动。不额外输出地址/费用/需求/规则原文。原分享选项控制原行程字段，精简后只重开进度不恢复费用、需求、核对或其他天数。时间是已保存计划时间，记录时间标香港时间，不推断时区或当前位置。
离线：selectExportExecution 验证请求附件存在和方案版本相同，按原 day_index 范围裁剪；省略项不进入 DOM/JSON，筛选和打印不能恢复。独立日期/仅未完成筛选、结果数/空状态，和活动/核对筛选互不影响；打印恢复所有已附带行，返回屏幕恢复原筛选。无 JS 时控制隐藏，完整进度可读。动态字段转义，固定脚本无网络、存储、定位或写回。
出行页：复用 TripExport 和页面级 lib/api.ts 获取服务端快照，导出/保存/刷新串行保护。新增内部 executionState 失效标识，保存开始/失败、刷新、有效摘要变化即隐藏并清除旧 artifact、释放 Blob URL，保留打开状态及选择；请求序号拒绝晚到结果。文件是固定导出时状态，没有跨标签页推送或服务器变更后的自动更新，再生成才读最新数据。
复查补充：初版在保存失败时仍保留旧预览，已改为保存开始或错误状态就失效；增加浏览器失败保存检查，确认旧下载消失且完成未伪成功。修正后重新隔离构建并在同一最终构建全量跑完下列相关浏览器回归。原 test_execution 默认导出断言从键不存在更新为 execution=null，适配可空新增契约，仍禁止泄出内部 completions。
测试：634 后端 passed（新增导出 5 项）、6 live deselected、1 条既有 Starlette/httpx 弃用警告；113 前端（新增快照 6 项/API 1 项），类型/Lint/隔离生产构建/git diff --check 通过。后端覆盖显式附件/准确字段集合、只读/无费用及其他状态改变、默认不读、独选不读费用、改期失效、SQLite 并发一致、三附件单次详情/费用读取及无效查询。前端覆盖缺失/版本不符、原对象不变、元数据不渲染、过期完成优先、范围与精简、两个附件独立、未知日期、空记录及恶意标题/无网络脚本。
最终构建 /tmp/travel-execution-export-final-ty2dgvne/frontend（build-final.log，当前 app/components/lib/tests 逐字节相同，build-verification.json）；新附件 167 + 出行 146 + HTML 行前附件 173 + 工作台核对 151 + 分享 188 + 范围 122 + 原 HTML 146 = 1093 项浏览器断言全通过。360/768/1440px 明暗主题、无未捕获异常/横向溢出，离线无 http(s) 请求；审看 360px 明暗进度附件截图。新测试实测两个入口、默认/精简/单快照参数、预览及实际下载字节、状态/时间/只读/无令牌、筛选独立/打印恢复/无 JS/注入保护、完成与失败保存失效、刷新保留选项、重新生成的新记录、范围原文排除、缺失/版本不符/空附件。
HTTP：独立 Uvicorn 显式使用 /workspace/execution-export-audit/http.db，实际 GET include_budget=false&include_preflight=true&include_execution=true 检查 no-store、两个只读附件同版本、费用不附带、字段集合严格、默认不附进度。仅隔离替身数据，无用户库操作、真实厂商调用或小红书登录。
证据：[本轮验收报告](/workspace/execution-export-audit/REPORT.md)、ui.json（167）、regressions/execution（146）、regressions/html（173）及其嵌套 workbench（151）、share（188）、range（122）、export（146）；browser-summary.json、fixtures.py/json、build-final.log、http-smoke.json、测试日志/截图/真实下载 HTML。全部示例合约或外部替身，非真实 POI/到访/预约/价格。未把不相关更早模块的浏览器结果计入。
限制：无离线修改/同步、定位到访证据、实际花费、第三方地图/手机实际验收。环境 file:// 限制不变，使用下载字节独立 Blob 页面且 offline=true 测试，未绕过策略或宣称本机直接双击实测。无新表、迁移、配置或依赖，小红书登录继续暂停。下一步可做出行复盘/实际开销记录，保持计划费用与用户实付独立。


## 出行复盘与实付账本（2026-10-28，本轮最新）

完成：/trips/[id]/recap，工作台/出行视图入口；整笔实付与已收退款新增/编辑/确认移除，币种及五类别筛选、按币种支出/退款/净额、与当前分类估算对照、独立复盘备注、当前自报完成/待重核摘要，以及加载/错误/空状态/刷新持久化。草稿也能记提前支付，不把自报完成当旅行已结束。
主要文件：backend/app/{schemas,repositories,services,api/routes}/expenses.py、db/models.py/main.py、tests/test_expenses.py；frontend/app/trips/[id]/recap/page.tsx、components/trip/expense-form.tsx/expense-list.tsx/recap-summary.tsx、lib/expenses.ts/types.ts/api.ts、工作台/出行页入口、tests/expenses.test.cjs/API 测试；同步 README/PROJECT_CONTEXT/AGENTS/架构/前端/契约/数据源/路线图。
数据：新增 trip_expense_ledgers（trip_id 主键/级联外键、revision、entries JSON、reflection），现有 create_all 创建缺失表，无旧表列迁移。Entry 由服务端生成 UUID/UTC created_at/updated_at，source 始终 user_reported；客户端只收 category/title/kind/amount/currency/occurred_on/note。每趟最多 200 笔，每笔金额 0–1000000、严格 JSON 数字/有限/精确两位小数校验，名称 1–120 字、备注 500、复盘 1000；币种只校验三位大写格式，不代表认证币种或最小单位支持。发生日仅日历日期/空，不接受时间戳或时区字符串，可在当前出行范围外。
接口：GET /api/trips/{id}/recap；POST /expenses、PUT/DELETE /expenses/{entry_id}、PUT /recap（同一旅行前缀），写入均带 64 位 state_token，拒绝额外字段。缺失旅行/记录或跨行程记录 404，旧摘要 409，规划中 409 PLAN_IN_PROGRESS，字段/上限 422。返回完整新报告/no-store，编辑及备注同内容幂等，不自动重试 POST。
一致性：GET 首查前 SQLite BEGIN，详情/估算/自报进度/账本同一快照；写入 mutation_guard + lock_saved_trip 数据库锁，保留 Trip.updated_at/版本后重读、比包含需求/安排/估算/完成/账本的摘要，再单项更新并原子提交，失败回滚。账本不改估算/报价/排程/校验/核对/完成/历史版本；改期/恢复保留原日期、币种、所有记录和备注。
汇总：Decimal 按分运算，每币种独立支出减退款，可为负（提示原支付可能漏记）；退款输入正数，只有人工声称已收，不自动关联支付或认定平台已核实。不叠加 POI、估算或人数；空账本/类别无记录返回 null，明确 0 及退款抵消的零仍已知。同币种分类差额只表示已记录部分减当前整类估算，不声称最终偏差/完整旅费/可用余额。总预算比较只含当前预算币种、需求纳入类别；排除类别/其他币种保留在账本总览，估算币种不符保持未知。
前端：页层 lib/api.ts 读取/写入，组件管理表单/筛选展示；请求序号隔离晚到响应，保存禁用重复和刷新，写失败保留旧数据/输入、提示刷新，不乐观伪成功。新增与编辑后才清空实付输入，实付修改不丢未保存复盘草稿；刷新明确不自动保存输入。删除有确认/保留取消，不隐藏未成功移除项。发生日未知/超出当前范围显式提示，记录不随改期移动；时间显示香港时间。
视觉复核补修：初版点击编辑 scrollIntoView 可能将表单标题置于固定顶栏下面，已增加 scroll-mt-20，并加真实浏览器检查表单顶部始终落在导航栏下；修复后重新隔离构建并在同一最终构建跑完所有下列相关回归。长名称/备注/操作按钮换行，无横向溢出，审看 360px 明暗摘要与长记录截图。
测试：669 后端 passed（新增账本 35 项）、6 live deselected，1 条既有 Starlette/httpx 弃用警告；120 前端全通过（新增输入/过滤/日期 6 项及 API 1 项），typecheck/Lint/最终隔离 next build/git diff --check 通过。针对性测试 36 passed 是追加预算/币种/复盘边界用例前的账本与冷启动组合结果，最终全量已包含新增全部用例。
后端覆盖只读无副作用、空/零/Decimal 舍入、退款与多币种/排除类别、编辑/同内容/旧标签页/删除/缺失/跨行程、日期及恢复保留、当前估算/币种变化拒绝旧请求且不换算、超预算、21 种严格实付输入与 4 种复盘边界、200 笔上限仍可编辑删除、失败回滚、规划锁、WAL 并发快照与删除级联。前端纯逻辑覆盖空/零/退款、允许字段输出、金额/date/code/类别/备注错误、编辑保留原日期/币种、无副作用筛选和未知日期；API 验证路径编码、方法与摘要。
最终构建 /tmp/travel-recap-final-8ldprmgz/frontend（build-final.log，app/components/lib/tests 与当前源码逐字节一致）；新复盘 176 + 出行进度附件 167 + 出行视图 146 + 行前附件 173 + 工作台核对 151 + 分享 188 + 范围 122 + 原 HTML 146 = 1269 项浏览器断言全通过。360/768/1440px 明暗主题，无未捕获异常/横向溢出。新测试覆盖两个入口、GET 错误重试、无记录未知、输入前拦截、保存失败/409/并发保护、正确摘要及重置、恶意文本转义、提前支付日期提示、多币种/退款/当前估算、筛选空/汇总不变、编辑定位/保留复盘草稿、备注保存、移除取消与确认、重开、改期、明确零、长文本、上限仍编辑、草稿提前支付及无自动写入。
HTTP：显式使用隔离 /workspace/recap-audit/http.db 的 Uvicorn，实际 GET/POST/PUT/DELETE/复盘写入，验证 no-store、零/正退款、读回持久化、原详情不变；临时记录移除、原备注和账本内容恢复。浏览器页面使用隔离接口合约/外部替身，HTTP 冒烟另走真实本地后端；没有真实地图、支付、模型或小红书调用，也未初始化/修改用户数据库。
资料：[本轮验收报告](/workspace/recap-audit/REPORT.md)、ui.json（176）、regressions/progress（167）、regressions/prior/execution（146）和 prior/html（173）及其嵌套 workbench/share/range/export（151/188/122/146）；browser-summary.json、fixtures.py/json、build-verification.json、http-smoke.json、测试日志/截图及实际下载 HTML。所有金额和地点均为示例/测试替身，不是真实用户财务、支付、POI 或到访。
限制：实付/复盘不进入现有 HTML，无支付/票据核验、图片上传/OCR、自动复盘、离线修改/同步或换汇。既有离线导出仍使用实际下载字节的独立 Blob + offline=true，未绕过 file:// 策略或宣称本机直接双击实测。无新依赖/配置；小红书登录暂停。后续可增加显式选择的只读实付/复盘 HTML 附件，保持默认不分享、原日期范围与币种语义。


## HTML 实付账本与整趟复盘附件（2026-10-28，本轮最新）

完成：工作台、出行页及复盘页共用导出组件，新增「附带实付账本（金额与记账备注，只读）」与「附带旅行复盘备注（整趟个人原文）」，默认/精简关闭。实付受费用父开关，关闭时取消并禁用，再开费用不恢复财务分享；复盘为独立主动选择的个人原文，可能包含其他已关闭信息，不自动匿名化。
主要文件：backend/app/schemas/export.py、services/exports.py、api/routes/exports.py、tests/test_exports.py/test_expenses.py；frontend/lib/trip-export/expenses.ts/expenses-runtime.ts/options.ts/document.ts/styles.ts、lib/types.ts/api.ts、TripExport/TripExportFields、工作台/出行/复盘页面和导出/API 测试；同步项目上下文、README、AGENTS、架构/前端/需求/数据源/路线图。
后端：GET export 增加 include_expenses/include_reflection=false，schema_version=1 保持，新增可空 expenses={plan_version,entries}、reflection={plan_version,text}。账本仅 category/title/kind/amount/currency/occurred_on/note；无 ID、source 原始字段、保存时间、revision、令牌/指纹；显示层明确来源是用户自报。未选不读取账本，选任一共用一次 ledger 行，单独复盘不解析明细，单独账本不附复盘；无关费用关闭时不查询费用。
一致性：沿用首查前 SQLite BEGIN，详情、当前费用、行前清单、出行进度和财务/复盘均同一快照，所有附件组合时详情/费用/账本各读一次；WAL 并发修改后仍返回读取时账本和备注。接口 no-store、无写入/文件/厂商请求，不调用完整 RecapReport 避免重复详情或摘要泄露。原默认导出账本测试改为校验两个新字段均 null，继续禁止泄露 entries 到 detail。
范围：整趟附全部记录，包含未知发生日和提前支付/后续退款。部分日期按原 day_index 对应的实际日期集合匹配 occurred_on，只有明确匹配的记录入文件；未知或范围外记录及其总计不渲染、不嵌 JSON。小计只按输出项使用整数分分币种计算，支出减正数退款，可为负，不换汇或叠加估算。整笔支付不按活动/入住日期分摊，退款按自身发生日，可能与原支付落在不同范围。选定日期未定时拒绝部分账本，整趟允许。API 返回完整已请求账本，范围裁剪在生成文件前完成，不把此机制描述为 API 字段级授权或跨用户隔离。
复盘范围：整趟个人原文无法按日拆分，部分范围与 includeReflection=true 同时选择时请求前报错，要求取消复盘或整趟导出；文件生成时用新快照再次检查。默认未选不输出，明确选择才输出；与其他自由文本一样，关闭费用/联系方式不会自动清理复盘原文中的重复内容，界面/文件均提醒检查。
离线：币种/支出退款类型筛选有明确标签、计数和空状态；筛选只影响列表，小计始终代表本文件已附带记录，和活动/核对/进度筛选独立。打印显示全部已附财务行，结束后保留筛选；无 JS 保留完整记录和小计，隐藏控制。动态正文/属性转义，固定脚本无网络/定位/存储/动态执行/写回。记录未知不补零，明确 0 保持已知，空附件及空复盘有说明。
复盘页新增导出，和记账/复盘保存串行保护。recapState 只用于文件失效，不进文件；保存开始/失败、刷新或摘要变化清除旧 artifact/释放 URL，保留面板/范围/内容选择，生成序号防晚到响应。不包含未保存实付或复盘草稿。文件保留导出时状态，无跨标签页实时推送/离线更新或同步。
测试：676 后端 passed（新增财务导出 7 项）、6 live deselected、1 条既有 Starlette/httpx 弃用警告；128 前端（新增导出/金额/范围/安全 7 项与 API 1 项）、类型/Lint/隔离 next build/git diff --check 通过。针对性导出/账本/冷启动 65 项通过；全量包含其全部用例。
后端覆盖明确选择、精确输出字段和只读/其他数据不变、未选不读/独立开关/空记录、SQLite 并发更新快照、所有附件详情/费用/账本各读一次、改期保留未知日期/原币种/零/退款、两个无效查询。前端覆盖默认原文缺席/不含元数据/原对象不变、整数分计算/币种独立/空零负值、实际日期范围裁剪/未知日期与整趟复盘保护、费用父子冲突/独立原文、附件缺失/版本不符/空值/恶意内容/打印/无网络脚本，以及同一 API 请求参数。
最终构建 /tmp/travel-recap-export-0s77_jvm/frontend（build.log，当前 app/components/lib/tests 逐字节一致，build-verification.json）；新财务导出 210 + 原复盘 176 + 原进度附件 167 + 原出行 146 + 原行前附件 173 + 原工作台核对 151 + 原分享 188 + 原范围 122 + 原 HTML 146 = 1479 项浏览器断言同构建通过。360/768/1440px 明暗主题，无未捕获异常/横向溢出；离线页面无外部 HTTP 请求，审看 360px 明暗账本附件截图。
新浏览器覆盖三个入口、默认不读财务/新选项使旧文件失效、单快照参数、沙箱/真实下载原文字节/无内部键、未知及行程外记录保留、分币种小计、筛选独立/空/打印恢复/无 JS、费用父子开关及重新开启、部分复盘请求前拦截、部分账本原文排除和小计重算、未知日期部分失败/整趟成功、精简仅复盘、缺失/版本不符/空附件、账本保存/失败失效与刷新保留选择、最新金额、未保存原文排除、复盘保存后旧内容清除、长文本/注入。
HTTP：隔离 Uvicorn 显式使用 /workspace/recap-export-audit/http.db，真实 GET include_budget=false&include_expenses=true&include_reflection=true，验证 no-store、同版本两附件、费用不附、精确字段、默认二者关闭及导出前后 RecapReport 完全不变。浏览器使用隔离 API 合约/外部替身，HTTP 另用真实本地后端；无用户库操作、真实支付/地图/模型/小红书调用。
环境检查：按 [cloud-environment-runtime](skill://plugin_connector_1p_c5b7d5df5d7081918f2c4be5a633ed5d/cloud-environment-runtime/SKILL.md) 读取网络策略与 environment_status，当前配置观察有效、运行中、HTTP 策略 enforced/unrestricted、VPN 未配置、无声明的秘密/身份绑定；未打印凭据值、改代理或环境配置，未使用 Docker/VPN。
证据：[验收报告](/workspace/recap-export-audit/REPORT.md)、ui.json（210）、regressions/recap（176）、regressions/prior/progress（167）及其 prior/execution（146）、prior/html（173）、嵌套 workbench/share/range/export（151/188/122/146）；browser-summary.json、fixtures.py/json、build-verification.json、http-smoke.json、日志、截图及真实下载 HTML。所有财务和地点均为明确示例/外部替身，非真实用户财务/支付/到访。
边界：离线只读，无支付/票据核验、自动复盘、汇率或跨设备同步。file:// 策略保持，使用真实下载字节独立 Blob + offline=true 验收，未绕过策略或宣称双击实测。无新表、迁移、依赖或配置，小红书登录继续暂停。后续可考虑整趟数据备份与恢复。


## 已有活动的指定日期与计划时段编辑（2026-10-29，本轮最新）

阶段范围：根据待开发路线先完成可验证的已有活动跨日与时间窗编辑，结构化与自然语言共用执行器；不是“室内新地点替换”，也没有把交通预约、备份、多城、协作或实时数据标成完成。真实源联调未开展，小红书登录继续暂停；下阶段交通/预约记录与衔接，再做备份恢复。
主要文件：backend/app/schemas/place.py/plan.py/schedule.py、db/models.py/session.py、repositories/trips.py、services/planner/scoped_schedule.py/reschedule.py/instructions.py/versions.py、services/llm/prompts.py、api/routes/schedule.py/trips.py/main.py、tests/test_scoped_schedule.py；frontend/components/trip/schedule-editor.tsx、lib/schedule.ts/types.ts/api.ts、工作台/时间轴/出行页/版本比较/HTML生成和相关测试，同步项目文档。
模型/迁移：ScheduleWindow 严格同日 HH:MM，开始早于结束；Activity.schedule_window 可空 JSON，旧活动/历史快照默认 null。启动 _ensure_activity_schedule_window 只补可空列，幂等 ALTER ADD，无重建/回填，旧记录/索引保留；测试仅隔离旧表/库，未在用户库初始化或修改。窗口保存在当前活动和版本快照，刷新、本地编辑、改期、恢复都遵守；版本对比包含窗，卡片/出行页/精简 HTML 标用户计划，并非营业或预约证明。
接口：GET /api/trips/{id}/schedule 返回 {current_version,state_token,days}、no-store，首查前 SQLite BEGIN。POST /activities/{key}/schedule 接收 source_day_index/target_day_index（严格0–13整数）、expected_current_version（严格正整数）、64位state_token；time_window/start_at/clear_window 三选一，均无则保留原窗。拒绝额外字段/跨午夜，精确开始按已有停留时长由代码计算结束，模型不加时间。
事务：共享 mutation_guard，写前 lock_saved_trip 保留更新时间后重读、校验版本+versions.state_token，过期409，无法定位/重复/锁定/分段/无法排入/已知营业冲突422，原行程不替换。先在内存重排受影响日期并全量校验，未影响日保持安排原值；新增严重问题拒绝，不缩短活动或省略不支持部分。bump_version 另存版本及 SCHEDULE_ACTIVITY 修订，同一日期/窗请求不生成空版本，异常整体回滚。财务估算/实付内容不改，自报记录因新版本需重核。
路线：只复用该日原端点/方向一致的已保存路线；新方向为 RULE/UNKNOWN、空耗时/距离/轨迹，provider/坐标系沿用对应地点，不逆用缓存或估零。已排入窗口只表示计划时间满足，不是实际通勤或预约可行保证；未知/未核实项仍显示规则提示。整体建议和受影响主题不再冒充新安排描述，其他日期保持原值。
自然语言：LLMInstructionResult 新增 schedule_activity，activity_key 必须来自骨架，跨日重复key需明确来源，目标日可沿用来源。只解析一个已有活动，混合增删点、整体节奏/费用/偏好或室内替换拒绝；未知输出字段不被静默吞掉。解析后直接局部执行，不进入检索/选点，不需要地图配置；自然语言仍需模型，结构化入口完全不需 Key。仍是固定编排分支，没有自主工具循环或 RAG。
运行控制：沿用 PlanningRun 的预算/期限、释放旧读事务后解析、提交前重比状态；apply 后 commit 前再 set_phase 检查 deadline。新增测试在版本数据已 flush 后强制过期，返回504并整笔回滚，原安排/版本不变。已有窗时完整重新规划拒绝，须在局部入口明确清除，避免全局调度器忽略人工约束。
前端：主动读取当前安排、来源/目标日/活动和具体时段选择，来源切换默认目标同日；交通段不提供选择，锁定禁用，全锁/空日明确。上午08–12/下午12–18/晚上18–21窗口是显示给用户的计划约定，支持自定义/精确开始/清除。页层经 lib/api.ts 取数/写入，ref+busy 防重复，错误保留旧安排/输入并要求重新读取；版本不符禁用且可刷新工作台。成功更新详情、版本、地图/时间轴和目标日选择。
验证：703 后端 passed（新增局部编辑27项）、6 live deselected、1 条原有 Starlette/httpx 弃用警告；134 前端（新增局部输入4、API1、HTML1）、类型/Lint/隔离生产构建/git diff --check 通过。早期针对性原编辑/架构/冷启动51项通过，新增26项后全量702项，再补提交前超时回滚用例后最终703项。
后端覆盖跨日+窗、未影响日逐字段一致、地点事实/财务不变、未知路线、不漏必去、持久化与旧状态拒绝；本地编辑/改期/恢复/导出保留窗；精确开始/清除/幂等、12类严格输入、6类不存在/不可能时段、锁定/重复/分段/规划锁、自然解析不选点/不需地图/混合拒绝/全局阻止、兼容迁移索引数据保留、写失败回滚、缺失/草稿、歧义及提交前期限。前端覆盖原日索引/摘要、预设与开始不算终点、显式清除、无效窗/锁定/交通/缺日期拦截，API编码与守卫，以及精简HTML保留结构化计划窗并区分预约事实。
最终构建 /tmp/travel-scoped-schedule-lq1w4hwd/frontend（build.log，app/components/lib/tests 与当前源码逐字节一致）。新局部编辑121 + 财务导出210 + 复盘176 + 进度附件167 + 出行146 + 行前附件173 + 工作台核对151 + 分享188 + 范围122 + 原HTML146 = 1600项浏览器断言通过；360/768/1440px 双主题，无未捕获异常/横向溢出，审看360px表单截图。
浏览器覆盖显式读/错误恢复/无自动写入、非交通选项和版本、反向窗前置拦截、保存失败/409不伪成功、并发禁用/正确摘要、成功目标日与窗显示、刷新保留、显式清窗、新自然语言请求/版本更新、完整重规划错误不丢窗、全锁/空日、报告版本冲突和刷新恢复、未知日历、预设具体时钟、长标题与手机布局。刷新工作台会重建折叠面板，脚本已等待实际GET完成/加载结束再重新展开，保留原断言，最终完整重跑通过；不是为了脚本修改产品行为。
HTTP：独立 Uvicorn 使用 /workspace/scoped-schedule-audit/http.db，实际 GET schedule、POST A跨日14–17窗、读取当前详情，验证 no-store/版本+1/窗持久化/未影响日不变/新读回一致/旧摘要409。只操作隔离示例；自然语言使用确定性解析器替身，未调用真实模型、地图、小红书或用户数据库。仅结构化端点作真实HTTP冒烟，未声称真实模型已理解所有表达。
证据：[本轮报告](/workspace/scoped-schedule-audit/REPORT.md)、ui.json（121）及 regressions 下9份旧功能ui.json（1479）、browser-summary.json、fixtures.py/json、http-smoke.json、build-verification.json、测试日志/截图和原导出下载文件。全部测试样例/模拟接口，非真实POI/预约/到访或用户财务。环境沿 cloud-environment-runtime 只读检查、HTTP策略enforced/unrestricted，未改配置、读取凭据值或恢复小红书登录。
仍待：室内新地点替换/局部搜索、一次批量多活动、真实模型/地图/设备验收、交通/住宿订单与预约衔接、备份恢复及其余路线。无新依赖或环境变量，新增活动可空列在后端正常启动时兼容补齐；用户库本轮未操作。旧HTML离线回归仍使用实际下载字节Blob断网，不绕过file://策略或宣称双击实测。


## 交通、住宿与预约登记及时间对照（2026-10-29，本轮最新）

完成的功能：新增交通/住宿/门票/餐饮/其他手工记录工作台入口及独立页面，可新增/编辑/移除、自报确认/取消，按记录所在地IANA时区保存可空起止时间，支持跨日与唯一已有活动关联。行程时区默认未指定，用户主动填写才对照计划；记录时区有可改的Asia/Shanghai明确输入默认，不使用设备时区。
模型与存储：TripReservation（trip_reservations）按行存字段，TripReservationRegister（trip_reservation_registers）保存revision/可空plan_timezone。create_all仅创建缺失表，无重建/新依赖/环境变量；两表trip_id外键级联。改期、全局规划和历史恢复保留记录原日期及旧关联，时间不随方案漂移。未初始化或改写用户数据库，实际HTTP只操作本轮隔离库。备注是用户自由原文，无自动脱敏；界面提示不填证件/密码/取票凭证。
契约：GET/POST /api/trips/{id}/reservations，PUT/DELETE /reservations/{entry_id}，PUT /reservations/timezone；全部no-store。输入extra=forbid，名称120/地点160/备注500上限、100条上限，HH:MM具体日期、IANA时区、来源日严格整数及活动成对关联。交通/住宿不绑定游览活动；开始结束同时空或完整填写，结束晚于开始。ZoneInfo转换UTC比较，重复/不存在的夏令时输入拒绝，不默认选fold；SQLite审计时间读回补UTC，响应摘要与新GET一致。
事务：沿用mutation_guard与保留updated_at的lock_saved_trip，拿写锁后重读方案/记录/时区及摘要，旧状态409、记录不存在404、非法关联/容量上限422；同内容和相同时区无修订变化，flush后失败整次回滚。创建/编辑/删除只更新登记册，不增加方案版本或改费用/实付/完成状态，跨行程ID不可写。GET在首查前显式BEGIN，读取期间并发写入不能混成两个提交。补齐CORS允许PUT，覆盖既有及新增更新接口。
确定性规则：待确认记录也比较，已取消不比较；预约间实际时刻重叠、交通与计划非交通活动重叠、关联活动缺失/整段未被预约窗覆盖、预约完全在出行范围外均提示。住宿跨度允许外出，只与住宿比较。未知时间/未指定行程时区/不完整日历不猜可行，计划夏令时歧义提示未完成比较。交通接驳/候车/安检/延误始终待核实，无重叠不是可行保证；不估时、不调用地图/模型、不自动调排程。
行前衔接：同一快照读取手工记录并追加整趟预约核对项；自报已确认仍unknown，已有时间冲突为conflict，人工勾选不改变记录状态。手工项指纹含登记册摘要，记录/时区/方案变化需重核；费用/地点/路线项仍沿用原规则，原文不推断预约的测试保留。默认HTML不附完整预约。主动附核对清单时，只含标题/事实状态/人工核对状态等既有允许字段，不含记录ID/摘要/完整地点备注或规则原文；整趟项在部分日导出时也保留，需取消附清单才不分享这些标题。
前端：新增 /trips/[id]/reservations，工作台/出行/复盘均有真实入口。页层lib/api.ts统一取数写入，组件只展示及输入；加载/失败/空/上限/失效关联齐全，ref和请求序号防重复与晚响应。保存错误保留输入及旧列表，禁用后续写入直到刷新；刷新明确放弃草稿。移除需本地确认，并明确不会取消真实订单；状态标签始终用户自报。
主要文件：backend/app/schemas/reservations.py、repositories/reservations.py、services/reservations.py/reservation_rules.py、api/routes/reservations.py、db/models.py、main.py、services/preflight.py/preflight_rules.py、tests/test_reservations.py；frontend/app/trips/[id]/reservations/page.tsx、components/trip/reservation-form.tsx/reservation-list.tsx、lib/reservations.ts/api.ts/types.ts、工作台/出行/复盘入口、tests/reservations.test.cjs；同步上下文/架构/契约/前端/路线/使用文档。
最终验证：739 后端 passed（本阶段新增36项）、6 live deselected、1条既有 Starlette/httpx 弃用警告；140 前端（新增6项）、类型/Lint/隔离生产构建/实际HTTP通过。新预约页139 + 既有相关1600 + 真实代理读写隔离库12 = 1751项浏览器断言通过。证据 /workspace/reservations-audit/。
后端36项覆盖空/草稿只读、持久化读回、幂等、stale写/状态编辑/删除、跨行程/规划锁、真实时区换算/相邻边界/跨日住宿/取消、计划窗/交通/缺关联、改期及恢复保留、未知和部分日历、DST输入与计划歧义、25类严格字段、核对需重核/安全导出、容量上限/写失败回滚/级联删除/CORS/并发快照，以及已存在估算/实付/完成状态完全不变。最终另跑36项预约定向回归，新增HTML断言通过；原预检/导出与新模块定向80项也通过。
前端新增6项覆盖默认未知日期/自报状态、跨日不转设备时区、输入/枚举/日期/时区校验、唯一活动关联、编辑不携服务端字段、API编码/方法/摘要；最终源码app/components/lib/tests的135个文件与隔离构建逐字节一致，build-verification.json记录。构建 /tmp/travel-reservations-agy75l58/frontend；未重建仓库正在运行的.next。
浏览器139项新页面覆盖360/768/1440双主题、读取失败与重试、无自动写入、明确时区、无效/不完整/反向时间前置拦截、保存失败保留输入/禁写、请求摘要/禁重复、刷新持久化、自报确认、显式关联与时段冲突、删除本地确认/取消/409/成功、未知时间/已取消/长标题/跨日住宿/无横向溢出，无未捕获异常。首版脚本把全局Alert的role=status当作alert，已按既有语义修正脚本并全量重跑，未为脚本改变组件行为。
同最终构建重新运行既有日期窗121、财务HTML210、出行146、原HTML146、范围122、分享188、工作台核对151、行前HTML173、进度HTML167、复盘176，共1600项均通过。离线文件仍使用实际下载字节在独立Blob页断网测试，未绕过file://限制，不声称设备双击验收。
实际服务：8044 Uvicorn 使用显式 /workspace/reservations-audit/http.db、空地图/模型Key；3044 Next生产代理指向该服务。HTTP冒烟真实创建隔离草稿，跨午夜记录新增/修改/时区/删除/新GET一致/no-store/stale409、自报确认仍unknown、原行程及账本不变。另12项浏览器通过真实Next代理读写同隔离库：住宿跨日新增/刷新/取消标记/本地移除确认/删除/360px/原行程账本不变；没有接口mock或外部订单操作。
证据：[本轮报告](/workspace/reservations-audit/REPORT.md)、backend-tests.log、focused-final.log、frontend-tests.log、typecheck.log、lint.log、build.log/build-verification.json、ui.json及10份regressions/*/ui.json、browser-summary.json、fixtures.py/json、http-smoke.py/json、e2e.cjs/json及截图。真实地图/模型/订单/设备/小红书账号未验收，小红书登录继续暂停；没有读取凭据值或修改云环境配置。
仍待：真实厂商订单核验/订购/取消/支付、接驳路线与实时延误、提醒推送、完整预约交互HTML附件、票据/OCR导入。下一优先项整趟数据备份/导入恢复，需覆盖独立记录与事务保护；其余Agent/实时价格/汇率/账号/多城市路线未完成。


## 单趟JSON备份、摘要预览与导入新副本（2026-10-29，本轮最新）

完成的功能：工作台 /trips/[id]/backup 生成及下载完整支持的单趟JSON，行程库新增导入入口 /trips/backup，无现有行程也可选择文件。下载文件名清理路径/脚本字符并包含目的地和源行程短ID，避免多份备份无法区分。导入分为本地选择、服务端只读摘要、明确选择创建新行程及打开结果；这属于产品内恢复流程，没有额外向用户申请开发许可。
范围：文件包含TravelRequest、当前Itinerary/日历/锁定/计划窗、全部支持的历史版本/修订/用量分项、分类费用与出处/明细、实付/退款/原发生日、复盘、预约/记录所在地与行程时区、人工核对及完成历史、源ID和原创建/更新时间。不含未保存输入、全局经验库、孤立缓存/图片缓存、服务配置、API认证或小红书登录；用户自由原文不自动脱敏。不是SQLite整库镜像，HTML仍为只读分享且不能恢复。
契约：GET /api/trips/{id}/backup 返回attachment/no-store/nosniff JSON。envelope={format:travel-copilot-backup,schema_version:1,exported_at,data,checksum}，SHA256基于规范化模型JSON，仅检测一致性、不认证来源。POST /trips/backups/preview 有界解码和完整一致性校验，无Session/写入；POST /trips/backups/import 相同正文加X-Backup-Preview（checksum）及X-Import-Key（32位hex）创建副本。导入头绑定当前文件和重试操作，不充当授权认证。
校验：16 MiB正文，200个连续完整版本、每日期200活动、2000修订、200实付、100预约、每类人工历史2000项；严格顶层/快照允许字段、版本整数、完整需求/日期/天数/行程身份、唯一活动键与顺序、钟表/时长一致、计划窗覆盖、路线端点、非未来修订、独立记录ID唯一、有效IANA时区和费用出处汇总。空白地点名/ID或住宿保留占位符拒绝；实际生成的长交通key可保留。重复JSON键、非有限数、空字符、深度40/每集合20000/文本10000等边界拒绝。损坏/不兼容/超限整份拒绝，不猜旧需求、不截断历史。旧快照若缺完整request等，导出会明确拒绝，而不是宣称部分数据可完整恢复。
事务与并发：GET首个SELECT前显式BEGIN，当前行、历史及独立表同一只读快照。正文有界收取后线程池解析，同步导入在线程池写库，避免大文件处理阻塞事件循环。mutation_guard按import_key串行；新Trip/行表/历史/独立记录/来源元信息一次commit，flush或保存失败全部回滚。TripBackupImport（trip_backup_imports）新增trip_id级联主键、import_key唯一、checksum/source_trip_id/exported_at/imported_at，create_all建缺失表，不重建旧表或读取用户数据库文件。相同key/checksum重试找回同一副本，不再次创建/覆盖；不同文件复用key返回409；跨worker唯一键竞争时回滚失败副本并查询已提交副本。
数据恢复：新行程和实付/预约条目均生成新ID，稳定活动键、日序、版本编号及修订引用保留；改期前发生的金额/预约日期与备注原样保留，不按当前天数换算。新副本自己的修订/状态摘要独立，不能沿用旧行程写令牌。原行程、账本、预约、核对及完成状态不被写入。原创建/更新时间保留在文件，新行程本身以导入时间创建。
来源边界：文件可被用户修改，即使重算checksum也不能恢复已核实声明。导入工作副本的地点source=backup/confidence=unknown，营业verified=false；报价金额保留为CostSource.BACKUP未重新核价参考；照片不恢复为可用图片，路线耗时/距离/轨迹为空、verified=false，经验来源数归零并标文件。计划钟表/原交通占用保留为计划参考，汇总不说它是已知交通。全部历史快照同步降级，恢复旧版不能绕回verified。原始声明仍在原文件，界面明确要求留存。
历史用量分项保留，cost_note明示来自文件且未经独立核验，本次导入不重放ApiUsage或外部请求。build_trip_detail从独立来源表持续追加backup_imported提示，即使本地编辑/历史恢复也保留；collect_existing_places排除backup来源，完整重规划需重新取得地图候选。前端导航对来源不匹配/unknown拒绝，时间轴/地图详情不自动为backup地点检索图片，HTML/费用标签也明确文件未核实。
人工记录：核对与完成的原历史时间保留，写入backup前缀指纹强制needs_recheck，不自动恢复checked/completed；预约核对键按新条目ID重映射。新副本原预约状态/实付仍user_reported，不证明厂商确认、支付或到访。日期未定、草稿、费用币种与当前预算不匹配等状态保留，不猜日历、不换汇。
前端：BackupWorkspace为页面状态层，BackupDownload/BackupImport为展示；所有服务端通信走lib/api.ts。request新增原文请求/文本响应模式，不JSON重序列化下载或上传，避免JS数字变化破坏校验和及丢重复键；正常JSON请求/错误分类回归保持。首次不自动读备份/上传，文件选择只做本地检查；预览成功再勾选创建。写入ref/请求序号防重复和晚响应，保存中禁并发输入；失败保留文件、清旧摘要/确认，重查后用同key重试；换文件才生成新key。Blob在重读开始/失败/收起/卸载释放，生成文件是固定快照，不跨标签页自动跟随保存。
真实代理问题与修复：初始小文件及单测通过后，实际11 MiB正文经Next默认10 MiB代理被截断，出现500。没有缩小测试或把16 MiB标示改成虚假成功；next.config.mjs新增experimental.middlewareClientMaxBodySize=17 MiB作为转发余量，后端保持16 MiB。最终隔离生产构建实际11 MiB预览200且checksum一致、16 MiB+1返回413；框架升级需复验此项。无新环境变量或依赖。
主要文件：backend/app/schemas/backup.py、repositories/backups.py、services/backups.py/backup_validation.py/backup_copy.py、api/routes/backups.py、db/models.py、schemas/enums.py、repositories/trips.py、services/planner/editor.py、main.py、tests/test_backups.py；frontend/app/trips/backup-workspace.tsx、backup/page.tsx、[id]/backup/page.tsx、components/trip/backup-panel.tsx、lib/backup.ts/api.ts/types.ts/activity-kinds.ts/format.ts/planning-notices.ts、工作台/行程库入口、地图/时间轴图源和HTML来源标签、next.config.mjs及相关测试。
最终验证：780 后端 passed（新增备份41项）、6 live deselected、1条既有 Starlette/httpx 弃用警告；150 前端（新增10项）、类型/Lint/隔离生产构建/实际HTTP通过。新备份页面128 + 既有相关1739 + 真实代理完整恢复19 = 1886项浏览器断言通过。证据 /workspace/backup-audit/。
后端41项新测试覆盖完整历史/版本恢复/费用出处/账本/复盘/预约/人工记录复制、源数据不变、草稿/日期未定/草稿改期修订、幂等重试/不同文件同key、实际流水线产物、10类坏校验和/结构、7类非法JSON、15类重算checksum仍拒绝的结构、16 MiB边界/缺头/预览冲突、源损坏历史拒绝、写失败全回滚、并发快照、级联及新表重复初始化/CORS、预算币种不匹配、照片/报价/经验来源降级、长交通key及二次备份不升级来源、历史用量计数保留且标文件。未删改既有断言；首次自写回滚测试误把共享测试库已有来源行数当零，已改为断言导入前后不变。最终全量780项通过。
前端新增10项：有界基本文件/错误格式版本/UTF8大小/随机key、下载原文字节不改变数值或重复键、预览/导入原文与头、API错误分类、安全文件名、HTML备份来源和报价、导航拒绝；全量150通过。类型/Lint及最终隔离构建通过，142个app/components/lib/tests/config文件与最终构建逐字节一致。最终构建 /tmp/travel-backup-proxy-pcytpj3f/frontend，未重建仓库或旧服务器的.next。
浏览器新128项覆盖360/768/1440双主题、无自动读写、生成失败无旧下载、加载禁并发、实际下载字节与文件名/完整记录、收起、HTML/超大文件前置拒绝、选择不自动上传、预览加载及摘要/确认、未知写入结果保留文件/清确认、同key重试找回、日期未定草稿、服务端checksum拒绝、长文件名无溢出和无原行程导入页，均无未捕获异常。最终构建重跑既有预约139、日期窗121、财务HTML210、出行146、原HTML146、范围122、分享188、工作台核对151、行前HTML173、进度HTML167、复盘176，共1739项通过。旧离线HTML仍用实际下载字节在独立Blob页断网验证，不绕过file://限制或宣称设备双击实测。
实际HTTP：8045 Uvicorn只使用 /workspace/backup-audit/http.db、空地图/模型凭据；3047最终Next代理指向它。真实预览/新ID复制/同key找回/再次下载和导入/所有源报告逐字段不变/各独立页面读取、坏checksum及重复键422、预览头过期409、11 MiB代理200/超限413通过。没有备份接口mock，没有调用真实厂商。
真实浏览器19项通过最终Next代理：下载JSON→用实际下载文件选择→真实摘要→确认导入→新ID和相同原文字节/摘要→需求/窗口/记录保留→外部来源未知/人工历史需重核→相同key找回→所有源报告完全不变→打开真实工作台持久来源提示→不自动取图→出行视图不提供未核实导航→360px无溢出。仅阻止外部网络及暂停的经验来源接口，备份和恢复/工作台/出行数据均来自本轮隔离后端；不代表真实地图/订单/支付/设备验收。
证据：[本轮报告](/workspace/backup-audit/REPORT.md)、backend-tests.log、frontend-tests.log、typecheck.log、lint.log、build.log/build-path/build-verification.json、ui.json与11份regressions/*/ui.json、browser-summary.json、fixtures.py/json、各实际下载JSON、http-smoke.py/json、e2e.cjs/json和截图。全部样例明确隔离示例，原用户库未初始化或修改；未提交/push，云环境仅只读检查未变更配置。
仍待：加密/整库备份、全局经验资料迁移、覆盖或合并恢复、不兼容旧历史格式升级、在线协作同步、真实服务/设备验收；完整预约HTML附件也尚未实现。下一优先补后者，继续显式选择/范围/精简与隐私边界，小红书登录继续暂停。


## 预约记录的可选交互HTML附件（2026-10-29，本轮最新）

完成：工作台/出行/复盘/预约页可主动附带交通、住宿与预约快照及独立预约备注原文，两项默认/精简关闭。支持原始地点/起讫、所在地时区/原时间、自报确认或取消、安全关联标题、按行程时区筛选日期范围，以及离线类别/状态/日期/未归属筛选、展开、主题和打印。编辑/刷新/读取或保存失败清旧预览并保留导出选择；无JS也可完整阅读。
接口与快照：GET /api/trips/{id}/export 新增include_reservations=false/include_reservation_notes=false，notes需父项，否则422，schema_version保持1。新services/reservation_exports.py只在主动选择时读取新附件，复用同一TripDetail/SQLite显式BEGIN，不调地图/模型/订单、不写任何记录。记录DTO仅kind/title/status/timezone/starts_at/ends_at/location/note、day_indices/scope_status、linked_day_index/linked_activity_title/link_status；附件仅plan_version/plan_timezone/scope_day_indices/notes_included/entries。无记录ID/活动键/创建或修改时间/revision/令牌/指纹，也不附含其他记录名称的跨条目问题原文。未选择备注时返回null，已选空备注保留空字符串。
范围：服务端以记录IANA时区转UTC，对明确行程时区的各日00:00至次日00:00半开区间求交；午夜结束不算次日，东京Nov2零点可能对应上海Nov1。行程时区未知不猜设备时区，日历未知/DST午夜重复或不存在时不生成安全范围日。整趟保留所有记录（含未知、范围外、已取消）；部分文件需全部选定日期有明确日历/时区/安全边界，仅附相交项，未知/范围外不附。关联活动不代替预约日期；部分文件裁未选关联名称，跨日住宿/交通仍保留完整原始起止和地点，不裁成新的预约。
隐私：预约为独立主动选择，包含名称/地点/原起止/自报状态，不受费用或地点电话/坐标字段开关伪脱敏；备注需二次选择原文，可能含个人信息或其他已关闭字段，不自动匿名化。关闭父项清子项，再开不自动恢复。既有行前核对是整趟独立项，部分日期若主动附核对清单，仍可能带其他日预约标题，界面已明确提示。完整API快照仅供页面读取，不可把未裁剪JSON当精简分享文件。
离线：新reservations.ts按原day_index选范围、检查附件/版本/备注取得、裁记录和关联标题，再只渲染允许字段并转义；无原始JSON或用户内容入脚本。reservations-runtime.ts仅筛DOM，空状态不说无需预约，无网络/存储/定位/下单/取消/写回。打印CSS恢复全部已附行，beforeprint展开备注，afterprint恢复原详情/筛选；被省略记录无法通过筛选/打印恢复。文件状态固定为导出时，所有确认/取消均用户自报，不是厂商/支付/到访核验；接驳、安检、延误及可行性仍未知。
页面：lib/api.ts透传两个新参数且仅显式true追加，旧调用URL不变，notes无父项时客户端也不发送。TripExport新增reservationState失效标识，预约页持有服务端状态/导出busy/错误与请求序号，保存开始/失败/刷新清artifact、释放URL但保留选项；只导出已保存数据，不带输入草稿。检查发现读取失败时原条件会卸载组件丢选择，已保持组件挂载、失败时禁生成，并补读取失败与重试浏览器回归。其他三个页面同样透传新字段，仍不承诺跨标签页同步。
主要文件：backend/app/schemas/export.py、api/routes/exports.py、services/exports.py、新services/reservation_exports.py、tests/test_reservation_exports.py；frontend/lib/types.ts/api.ts、trip-export/options.ts/document.ts/styles.ts、新reservations.ts/reservations-runtime.ts、components/trip/trip-export.tsx/trip-export-fields.tsx、工作台/出行/复盘/预约页和相关测试；同步上下文/架构/契约/前端/路线/Agent审查/README/规范。无新表/迁移/依赖/环境变量，用户库未初始化/修改，未提交或push，小红书登录继续暂停。
验证：788后端passed（新增8项）、6 live deselected、1条既有Starlette/httpx弃用警告；157前端（新增7项）、类型/Lint/最终隔离生产构建/git diff --check通过。最终构建 /tmp/travel-reservation-export-final-5lgfo12a/frontend，144个app/components/lib/tests/config文件与源码逐字节一致，未重建仓库或其他运行服务器的.next。
后端新增8项覆盖：显式附件/备注/严格允许字段和所有原报告不变，跨时区/午夜退房/已取消/未知/范围外归属，未知行程时区/日期，当前及失效关联名称，不选附件不读/非法子开关，读取期间并发修改时区/备注仍同快照，DST缺失午夜不伪安全边界，空记录及所有附件组合。新模块+原导出定向32项、最终全量788项通过。前端新增6项生成/范围/隐私/失败/XSS/打印纯逻辑与1项API父子标志测试，全量157通过。
浏览器177项（三种宽度360/768/1440×明暗主题及无JS）覆盖默认不开/不读、精简后独立选择与子开关清除、实际下载中备注/ID排除和恶意文本转义、部分范围只剩相交项/完整跨日时间/未选关联名称不出现、未知时区/HTTP失败不发布旧文件且保留选择、保存开始/成功/失败/刷新/读取失败及重试的失效与选择保持、无未保存草稿入文件、长页面无横向溢出；离线7记录分类/状态/日期/未归属/空状态、打印全部7项/返回恢复3项筛选，部分文件只能打印3项，无JS全部可读、零网络与零未捕获异常。
脚本首次模拟响应遗漏默认分类费用（请求include_budget=true却给null），正确触发生成失败；已补真实隔离budget DTO再完整重跑，未弱化产品校验或改实现迎合脚本。截图审看360px独立HTML及表单。旧HTML仍以实际下载字节独立Blob页断网验证，不绕过file://限制，不宣称真实设备双击实测。
最终构建另重跑原功能12份脚本共1867项：备份128、预约页139、日期窗121、复盘176、财务HTML210、出行146、原HTML146、范围122、分享188、工作台核对151、行前HTML173、进度HTML167，全通过。
实际HTTP：8048 Uvicorn仅用 /workspace/reservation-export-audit/http.db及空地图/模型Key，3049最终Next代理到它。通过已有备份API导入隔离示例，来源unknown非真实vendor数据，再手工创建7种预约。默认无附件、主动记录/备注、notes无父项422、no-store、跨时区归属和无写字段、所有源行程/账本/预约/核对/完成报告逐字段不变均通过；无模型/地图/订单请求或真实用户数据操作。
真实代理浏览器17项：真实读取预约→选择记录→下载无备注文件→另选备注并转义→下载仅首日3记录/完整跨日时间/不含未选记录和关联名→所有保存报告不变→真实保存标题后旧文件消失/选择保留→重新导出已保存标题→行程/财务/完成不变→360px→实际下载文件独立Blob断网7记录/筛选取消1项/打印7项/恢复筛选/部分文件3项/无注入/零HTTP及异常。预约导出和保存接口无mock，仅阻止外部网络，不代表真实厂商验收。
总计177新附件+1867既有功能+17实际代理=2061项浏览器断言，均通过。证据：[本轮报告](/workspace/reservation-export-audit/REPORT.md)、backend-tests.log/backend-focused.log、frontend-tests.log、typecheck.log、lint.log、build.log/build-verification.json、ui.json/12份regressions/*/ui.json/browser-summary.json、fixtures.py/json、实际下载HTML、http-smoke.py/json、e2e.cjs/json及截图。
仍待：真实订单核验/订购/取消/支付、实时接驳/安检信息、提醒推送与同步、真实设备/厂商/账号验收；后续转向Agent多轮澄清及运行恢复，当前仍为固定编排与有界规则澄清，不能描述为已完成自主多轮Agent。其他路线（室内替换/实时价格/汇率/OCR/多用户/多城市/加密合并备份）仍保留。
