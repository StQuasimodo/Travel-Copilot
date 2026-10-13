# 安全策略

## 支持范围

本项目处于 MVP 阶段（0.x），仅对最新的 `main` 分支提供安全修复。

| 版本 | 支持 |
|---|---|
| 0.x（main） | ✅ |

## 报告漏洞

**请不要在公开 Issue 中披露安全问题。** 请通过 GitHub 的
[Private vulnerability reporting](../../security/advisories/new) 提交，
或先开一个不含细节的 Issue 说明"有一个安全问题需要私下沟通"。

我们会在确认后尽快回复，并在修复发布后于 CHANGELOG 中致谢（如你愿意署名）。

## 凭证处理约定（本项目的核心安全边界）

这个应用会代表使用者调用多个付费 API，因此**密钥泄漏 = 直接经济损失**。
以下是代码层面的硬性约定，任何改动都必须遵守（同时见 `AGENTS.md` §3.6）：

### 服务端密钥

`DEEPSEEK_API_KEY`、`AMAP_WEB_SERVICE_KEY`、`AMAP_WEB_SERVICE_SECRET`、`BAIDU_MAP_AK`
**只在后端进程内读取**，永远不会出现在：

- 任何 API 响应体（`/api/health`、`/api/map/capabilities` 等只返回 `configured: true/false`）
- 日志（日志格式化器会按 key 名脱敏 `secret` / `token` / `api_key` 等字段）
- 前端 bundle
- Git 历史（`.env` 已在 `.gitignore` 中）

`tests/test_config.py` 与 `tests/test_map_providers.py` 中有测试锁住这些行为，
断言密钥内容不会出现在 `dependency_status()` 或能力概览的序列化结果中。

### 浏览器端密钥

只有 `NEXT_PUBLIC_*` 前缀的变量会进入浏览器，这是 Next.js 的机制而非本项目的选择。
高德 JS API 的安全密钥**没有**写成 `NEXT_PUBLIC_` 并由前端直接读取，
而是通过后端同源接口 `/api/config/map/script` 在运行时注入，
避免明文出现在前端源码与构建产物中。

> ⚠ **你仍然必须做的一件事**：在高德控制台为该 Key 配置**域名白名单**。
> 浏览器端 Key 按设计就是公开的，白名单是唯一能防止他人盗用的手段。
>
> 说明：高德官方文档确认了安全密钥（`securityJsCode`）为强制要求，
> 但截至本项目核验时**未找到可读的"域名白名单"官方说明页**，
> 因此这一条按业界通行做法配置，标记为待验证。

### 密钥轮换

若怀疑密钥泄漏：立即在对应控制台**吊销并重建**（而不是只改配置文件），
然后检查账单与用量是否有异常调用。

## 已知的部署注意事项

| 事项 | 说明 |
|---|---|
| **不要把 `.env` 打进镜像或提交** | `.gitignore` 已覆盖，但自制 Dockerfile 时需自行确认 |
| **SQLite 文件含用户行程数据** | `backend/travel.db` 已在 `.gitignore` 中；共享部署时注意文件权限 |
| **无账号体系** | MVP 面向单用户/匿名会话。**直接暴露到公网等于任何人都能用你的 API 配额**，请只在本地或受信网络中使用 |
| **无内置限流中间件** | 仅有"同一行程 60 秒内不可重复规划"的请求级节流，面向公网的部署需自行加反向代理限流 |
| **CORS 只允许配置的来源** | 通过 `CORS_ORIGINS` 控制，默认仅本机 |

## 第三方服务的合规提醒

- **高德协议 3.5 禁止缓存/存储其服务数据**，而本项目会把 POI 持久化进 SQLite
  以支持行程恢复。公开部署或商业使用前请先取得授权，详见
  [`docs/MAP_PROVIDERS.md`](docs/MAP_PROVIDERS.md) §7。
- 高德个人认证的免费配额**有有效期**且限定个人研究学习用途。
- 本项目**不包含**任何未经授权的内容抓取。游客经验数据当前为明确标注的示例数据。

## 依赖安全

- 前端依赖锁定在 `package-lock.json`，后端锁定在 `requirements.txt` 的范围约束内。
- 建议定期运行 `npm audit` 与 `uv pip list --outdated` 检查已知漏洞。
