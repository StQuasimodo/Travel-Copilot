# xiaohongshu-mcp 接入与启动

本目录使用独立浏览器服务的 REST API，不需要安装 MCP 客户端框架。
上游为 [xpzouying/xiaohongshu-mcp](https://github.com/xpzouying/xiaohongshu-mcp)，代码许可 Apache-2.0。
compose.yaml 固定本轮验证的镜像摘要，避免 latest 更新改变接口。

## 1. 启动小红书服务

在项目根目录执行，令牌只放当前进程环境，不写入仓库文件：

```bash
export XHS_MCP_AUTH_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
docker compose -f deploy/xiaohongshu/compose.yaml up -d
```

服务仅绑定 `127.0.0.1:18060`，账号 Cookie 持久化在本目录 `data/`，该目录已被 Git 忽略。
如果同端口已有本轮启动的 `travel-copilot-xhs` 容器，请复用它或先停掉该独立容器再使用 compose；保留 data 目录即可保留登录状态。
已有容器的鉴权令牌需与后端一致；不要重新生成后只更新其中一侧。

## 2. 启用后端适配器

启动 FastAPI 的同一个终端设置：

```bash
export TRAVEL_NOTES_PROVIDER=xiaohongshu_mcp
export TRAVEL_NOTES_API_BASE_URL=http://127.0.0.1:18060
export TRAVEL_NOTES_API_KEY="$XHS_MCP_AUTH_TOKEN"
# 浏览器首次访问可能慢于普通 HTTP；云环境本轮采用 30 秒。
export TRAVEL_NOTES_TIMEOUT_SECONDS=30
export TRAVEL_NOTES_TOTAL_TIMEOUT_SECONDS=30
export TRAVEL_NOTES_CACHE_TTL_SECONDS=300
cd backend
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

如果后端也在容器内，API_BASE_URL 应使用内部服务名，不能把容器自己的 localhost 当作小红书服务。
正常启动 Next.js 后打开 `/experiences`，连接面板会检查实际服务和登录状态。
点击「获取登录二维码」，使用小红书 App 扫码并确认。二维码获取最多等待 60 秒；页面会自动检查登录结果。
Cookie、服务令牌和笔记访问 xsec_token 都不会下发给 Travel Copilot 前端。

仓库默认仍为 fixture，只有显式设置该来源才请求真实小红书服务。
无需配置地图或模型 Key 即可检查连接和扫码；生成真实旅行仍需原有地图和模型配置。

## 3. 可用能力与边界

- 搜索包含城市、地点名与「旅行攻略」，再获取正文，不把搜索卡片标题当作攻略。
- 只对正文/标题中明确包含地点名的记录挂接活动；这是文本关联，不能替代 POI 地理核实。
- 单条原文最多作为一个来源，不使用点赞/收藏/评论数计算独立来源数量；不自动判定多来源一致。
- 支持详情读取；第一版不额外采集评论，不支持发布、点赞、收藏和评论写入。
- 图片中的文字没有 OCR，不会猜测图片里的费用、预约或避坑内容。
- 发布日期缺失保持空；读取缓存保留最初获取时间。缓存短期保存访问引用与必要正文，不记录作者资料或互动计数。
- 持久记录使用不带 xsec_token 的原文 URL，访问原站可能需要登录或重新检索；短期 token 不进入快照。
- 规划的经验阶段共享总预算，超时/未登录/失联保留已完成部分并明确降级，不切回 fixture 冒充真实数据。

## 4. 状态接口

- `GET /api/travel-notes/status`：配置、连接、登录状态和稳定错误码，不返回用户名或服务地址。
- `POST /api/travel-notes/login/qrcode`：用户主动获取二维码，只返回 PNG 与有效期。

常见错误：`TRAVEL_NOTES_NOT_CONFIGURED`、`TRAVEL_NOTES_LOGIN_REQUIRED`、
`TRAVEL_NOTES_REFERENCE_EXPIRED`、`UPSTREAM_AUTH_FAILED`、`UPSTREAM_TIMEOUT`、`UPSTREAM_RATE_LIMITED`。
状态接口返回 200 并不表示可用，须查看 connected/logged_in/error_code。

## 5. 当前云环境的证书配置

本轮环境使用自己的受信任网络代理 CA，上游浏览器最初返回 ERR_CERT_AUTHORITY_INVALID。
已核实宿主访问小红书的证书链，并将环境已有 CA 导入**项目容器实际使用的 NSS 证书库**
`data/home/.pki/nssdb`，同时更新了该容器的 CA 集合；未修改宿主系统信任配置，未关闭 TLS 校验。

普通公网部署通常不需要此步骤。若运行环境也有可信代理 CA，应按该环境提供的 CA 配置容器与浏览器；
不要把忽略证书错误作为解决办法。不要把 data/ 中的浏览器状态提交或分发给其他用户。

该连接目前是一个服务实例共用一个登录账号，面向个人开发环境；多用户隔离不在本轮范围。
