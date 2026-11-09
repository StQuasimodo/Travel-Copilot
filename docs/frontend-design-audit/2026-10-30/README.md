# 2026-10-30 前端设计审查证据

主报告：[FRONTEND_DESIGN_AUDIT.md](../../FRONTEND_DESIGN_AUDIT.md)。
离线浏览：[gallery.html](gallery.html)，内嵌8个必需截图，无需localhost或网络。

## 证据范围

- 当前源码对应的生产前端；137个应用/组件/库/资源文件比对记录见`source-match.json`。
- 所有行程、地点、评分、价格、经验和AI响应均为受控Mock，没有写入用户数据库，也没有真实模型、检索、路线规划或小红书验收。
- 真实MapLibre渲染公开OpenFreeMap资源。浏览器直连证书失败另存`probe.json`；审查通过本地只读资源转发器沿用会话代理及CA验证，不关闭TLS、不替换底图。
- 参考附件只有四图的文字说明，没有原图；暂不包含像素相似度结论。

## 文件索引

| 文件 | 用途 |
|---|---|
| `results.json` | 12组宽度/主题、5组边界状态、32项观察；部分观察确认缺陷存在 |
| `short-viewports.json` | 4组较矮桌面视口，补充地图遮挡与画布高度 |
| `interaction-details.json` | 键盘焦点、resize、平板详情与图片切换复现 |
| `contrast.json` | 数字标记前景与背景的WCAG对比度计算 |
| `validation.json` | 单元测试、类型、Lint、证据文件一致性摘要 |
| `unit-tests.log`、`typecheck.log`、`lint.log` | 本轮前端检查输出 |
| `mock-*.png` | 42张受控数据界面截图，文件名标明状态/宽度/主题 |
| `probe.png` | 浏览器直连图源失败现场；与转发后的主截图区分 |
| `fixture.json` | 既有测试行程与无Key地图配置的审查副本 |
| `audit.cjs` | 主审查矩阵与交互观察 |
| `interactions.cjs`、`short-viewports.cjs` | 补充交互及短视口复现 |
| `long-only.cjs` | 修正审查样本日期后，单独重取长行程截图/测量 |
| `probe.cjs` | 直接网络环境与布局探测 |
| `map_resources.py` | 仅限公开OpenFreeMap HTTPS资源的本地只读转发器 |

## 复现说明

这些脚本是审查工具，不是生产业务实现或通用测试框架。当前环境使用系统Chromium及环境提供的Playwright，没有新增项目依赖。

1. 在隔离目录构建并运行与当前源码一致的前端，端口3051。不要覆盖正在服务的`.next`目录。
2. 从仓库根目录运行以下命令，资源转发器单独占一个终端：

   ```bash
   backend/.venv/bin/python docs/frontend-design-audit/2026-10-30/map_resources.py
   ```

3. 在另一个终端依次运行：

   ```bash
   node docs/frontend-design-audit/2026-10-30/audit.cjs
   node docs/frontend-design-audit/2026-10-30/interactions.cjs
   node docs/frontend-design-audit/2026-10-30/short-viewports.cjs
   ```

换环境时需调整Playwright、Chromium、缓存和端口路径，保留TLS校验与网络策略。主脚本已经修正长行程样本日期，无需再运行`long-only.cjs`。重跑会覆盖原始JSON和对应PNG；图集内嵌的是本次审查快照，不会自动同步。

本次没有验证真实移动设备软键盘/安全区、真实厂商返回、模型规划质量或性能指标；单元测试通过不等于设计问题已修复。
