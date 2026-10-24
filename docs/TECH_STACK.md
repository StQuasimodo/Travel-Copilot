# Travel Copilot — 技术栈

> 版本以实际安装后 `package-lock.json` / `requirements.lock.txt` 为准；下表为选型时的目标版本与理由。

## 1. 运行环境（已在本机验证）

| 项 | 版本 | 说明 |
|---|---|---|
| 操作系统 | Windows 11 (26100 级别) | 开发机 |
| Node.js | v24.16.0 | Next.js 15 要求 ≥ 18.18，v24 满足 |
| npm | 11.16.0 | 本机**无 pnpm/yarn**，统一使用 npm + `package-lock.json` |
| Python | 3.14.3（系统）/ 3.13.3（uv 缓存） | 后端固定使用 **uv 托管的 CPython 3.13** |
| uv | 0.11.2 | 创建 venv 与锁依赖 |
| Git | 2.47.1 | 版本控制 |

### 为什么后端固定 Python 3.13 而不是系统 3.14

系统 3.14.3 上已装 fastapi 0.135.2 / pydantic 2.12.5 / uvicorn 0.42.0，但 `pydantic-core`、`greenlet` 等 C 扩展在 3.14 上的 wheel 覆盖仍不完整，容易出现源码编译失败或运行期告警。**3.13 是当前 FastAPI + SQLAlchemy 生态最稳的组合**，且 uv 已在本机缓存 `cpython-3.13.3`，无需额外下载。`pyproject.toml` 中 `requires-python = ">=3.11,<3.14"`，由 uv 保证解释器一致性。

## 2. 前端

| 技术 | 目标版本 | 选择理由 |
|---|---|---|
| Next.js | 15.x (App Router) | 文件路由 + 服务端渲染开箱可用；`next.config.mjs` 支持 API 重写代理，便于把 `/api/*` 转发到 FastAPI，规避跨域 |
| React | 19.x | Next 15 默认搭配，避免版本错配 |
| TypeScript | 5.x | 前后端契约靠类型对齐；`strict: true` |
| Tailwind CSS | 4.x | 官方 PostCSS 插件、零配置起步，适合快速建立统一设计 token |
| shadcn/ui 风格组件 | 手写（不跑 CLI） | 组件源码进仓库，可控可改；避免 CLI 在受限环境下的交互问题。首批：Button / Card / Input / Select / Slider / Badge / Tabs / Collapsible / Progress / Alert |
| 图标 | lucide-react | 与 shadcn 生态一致，线条风格统一 |
| 状态 | React state + URL 查询参数 | MVP 无需 Redux/Zustand；行程数据由服务端持有，前端缓存单份 |
| 地图渲染 | **MapLibre GL JS 5.x** + OpenFreeMap 矢量瓦片 | 默认渲染器，零配置可用（无需任何 Key）。BSD-3-Clause 许可，底图为 OpenStreetMap 数据 |
| 地图（可选） | 高德 JS API 2.0 | 仅在 `MAP_RENDERER=amap` 且配置 `NEXT_PUBLIC_AMAP_JS_KEY` 时启用；**不是默认路径** |

### 为什么默认用 MapLibre 而不是高德 JS

高德 JS API 需要浏览器端 Key + 安全密钥 + 域名白名单，缺任何一项地图就完全不显示；
而 POI 检索与路径规划走的是**服务端** Web 服务 API，与前端渲染器无关。
把两者解耦后，没有前端 Key 也能看到真实底图与已检索到的地点，
配置成本明显降低。需要高德原生底图时再切 `MAP_RENDERER=amap` 即可。

**明确不引入**：Tailwind 之外的第二套 CSS 方案、重型 UI 框架（MUI/AntD）、Redux、GraphQL、i18n 框架。

## 3. 后端

| 技术 | 目标版本 | 选择理由 |
|---|---|---|
| Python | 3.13（uv 托管） | 见上 |
| FastAPI | 0.135.x | 自动生成 OpenAPI，前端契约与文档同源 |
| Pydantic | 2.12.x | 请求/响应校验 + 模型输出校验复用同一套模型 |
| pydantic-settings | 2.x | 环境变量集中管理，类型安全，缺失项启动即暴露 |
| SQLAlchemy | 2.0.x（同步 Session） | 成熟稳定；MVP 单机无需 async ORM 的复杂度 |
| SQLite | 内置 | 零运维；文件级备份；表结构可查询 |
| httpx | 0.28.x | 统一异步 HTTP 客户端，支持超时/连接池/并发限制 |
| uvicorn | 0.42.x | ASGI 服务器，`--reload` 开发友好 |
| pytest + pytest-asyncio | 最新兼容版 | 关键规则与适配器测试 |
| tenacity（或自实现） | — | 重试上限与退避；优先自实现以保持可控 |

**明确不引入**：Redis、Celery、向量数据库、消息队列、Docker（MVP 本地运行）、Alembic（首版用 `create_all` + 版本化说明，表结构稳定后再引入迁移）。

## 4. AI

| 项 | 配置 | 说明 |
|---|---|---|
| 提供商 | DeepSeek 官方 API | `https://api.deepseek.com` |
| 结构化输出 | JSON Output：`response_format={"type":"json_object"}` | 官方文档要求 prompt 中含 "json" 字样与格式样例 |
| 模型 | 由 `DEEPSEEK_MODEL` 环境变量决定 | **不硬编码**；MVP 默认使用官方文档示例中的低成本模型 `deepseek-flash`，可一行配置切换 |
| 客户端 | httpx 直连 OpenAI 兼容端点 | 不引入 `openai` SDK，减少依赖与隐式行为；请求/响应完全可控 |
| 校验 | Pydantic 二次校验 | 模型输出永远当作不可信输入 |

> 模型名称、价格与能力可能变化：**实施前必须核对当前官方文档**，不要假定 `deepseek-flash` 永久有效。

## 5. 外部服务

| 服务 | 用途 | 凭证 | 归前端/后端 |
|---|---|---|---|
| 高德 Web 服务 API | POI 搜索、地理编码、路径规划 2.0、静态地图 | `AMAP_WEB_SERVICE_KEY` + `AMAP_WEB_SERVICE_SECRET`（JS API 2.0 配套） | **仅后端** |
| 高德 JS API 2.0（可选） | 仅 `MAP_RENDERER=amap` 时的原生底图 | `NEXT_PUBLIC_AMAP_JS_KEY` + `NEXT_PUBLIC_AMAP_SECURITY_CODE` | 前端（需域名白名单） |
| DeepSeek API | 地点选择、理由生成、自然语言修改解析 | `DEEPSEEK_API_KEY` | **仅后端** |

注意：高德 **Web 服务 Key** 与 **Web 端(JS API) Key** 是两种不同类型的 Key，需分别申请；安全密钥（`securityJsCode`）仅用于 JS API 2.0。

## 6. 工程与质量

| 项 | 方案 |
|---|---|
| 版本控制 | Git，`main` 分支直接开发，阶段性提交 |
| 依赖锁定 | 前端 `package-lock.json`；后端 `requirements.lock.txt`（`uv pip compile` 产出） |
| 后端测试 | `pytest`：`tests/test_validators.py`、`test_scheduler.py`、`test_llm_service.py`、`test_amap_client.py`、`test_trips_api.py`（外部 HTTP 全部 mock） |
| 前端检查 | `npm run lint`（ESLint）+ `npx tsc --noEmit` |
| 日志 | Python `logging` + JSON 格式化器；前端关键错误上报到控制台（不含密钥） |
| 健康检查 | `GET /api/health` |

## 7. 本地运行方式

```bash
# 后端
cd backend
uv venv --python 3.13
uv pip install -r requirements.txt
uv run uvicorn app.main:app --reload --port 8000

# 前端
cd frontend
npm install
npm run dev            # http://localhost:3000
```

前端通过 `next.config.mjs` 的 `rewrites` 将 `/api/*` 代理到 `http://127.0.0.1:8000`，因此浏览器只需访问 3000 端口。

## 8. 环境适配说明（与默认方案的偏差）

| 偏差 | 原因 | 影响 |
|---|---|---|
| 使用 npm 而非 pnpm | 本机未安装 pnpm，安装额外包管理器属于不必要变更 | 无功能影响；锁文件为 `package-lock.json` |
| 后端锚定 Python 3.13 | 3.14 上 C 扩展 wheel 覆盖不足 | 无功能影响；由 uv 保证 |
| 未引入 Alembic | MVP 表结构尚未稳定，频繁迁移成本高于收益 | 表结构变更需手工处理；Phase 6 前引入 |
| 未使用 shadcn CLI | 受限环境下 CLI 交互不可靠 | 组件源码手写并入库，效果一致 |
