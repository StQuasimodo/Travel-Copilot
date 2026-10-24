# AGENTS.md — Travel Copilot 项目开发规范

本文件是给所有在本仓库工作的 AI Agent 与人类开发者的**强制约定**。开始任何改动前先读完。

## 1. 项目一句话

AI 原生旅行规划 Web 应用：真实地图数据 + 确定性约束校验 + 结构化交互界面。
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
5. **模拟数据必须标注。** fixture / 示例数据要在字段和 UI 上明确写"示例数据，非真实小红书数据"。
6. **密钥永不进代码、日志、响应体、Git 历史。** 服务端 Key（`DEEPSEEK_API_KEY`、`AMAP_WEB_SERVICE_KEY`、`AMAP_WEB_SERVICE_SECRET`）只在后端进程环境变量中读取。前端只能拿到 `NEXT_PUBLIC_*`，且 JS API Key 必须在高德控制台配置域名白名单。
7. **缺失 Key 必须明确报错**（稳定错误码），不得静默返回伪造的成功结果，也不得让页面崩溃。
8. **模型不做排程。** 时间计算、加总、序列化、冲突判断全部在确定性代码里完成，且必须有测试。
9. **修改行程后必须重跑排程与校验。** 不允许只改显示文本。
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
- 桌面优先，手机浏览器可用（≥360px 不出现横向滚动或元素重叠）。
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

## 7. 安全边界与需确认的操作

**禁止在没有用户明确许可的情况下执行：**
- 删除或覆盖用户已有的文件/目录/数据库
- `git push`、`git reset --hard`、`git clean -fd`、改写已推送历史
- 购买任何 API 套餐、开通付费服务、部署到云平台
- 安装全局系统级软件或修改系统配置
- 把任何真实密钥写入文件

**允许自主执行：**
- 在工作区内创建/修改项目文件
- 安装项目级依赖（npm install / uv pip install 到项目 venv）
- 启动本地开发服务器、跑测试与 lint
- `git add` / `git commit` 本地提交

## 8. 环境特殊情况（本机）

- DSH `workspace-write` 沙箱在本机不可用（ACL 授权被系统拒绝），shell 命令需逐条提权。**因此请把多个命令合并成一次执行**，减少往返。
- 本机无 pnpm/yarn，统一 npm。
- 后端固定 Python 3.13（uv 托管），不要用系统 3.14 建 venv。

## 9. 汇报格式

每个阶段完成后按以下结构汇报：完成的功能 / 修改的主要文件 / 测试结果 / 仍然存在的问题 / 需要用户提供的配置 / 下一步计划。
**不要把未实现的功能描述为已完成。**
