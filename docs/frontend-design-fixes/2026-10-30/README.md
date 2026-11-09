# 前端设计修复证据

主报告：[FRONTEND_DESIGN_FIXES.md](../../FRONTEND_DESIGN_FIXES.md)。
单文件图集：[gallery.html](gallery.html)，内嵌12张修复前后/响应式截图，独立离线打开，无需localhost。

- `results.json`：12组宽度×主题，154项浏览器检查，52张本轮截图，未捕获异常0。
- `source-match.json`：当前应用/组件/库与运行的隔离生产构建逐文件对应，排除环境配置、缓存和开发脚本。
- `validation.json`：单元测试、类型、Lint、构建、后端及浏览器验收摘要。
- `contrast.json`：实际数字标记六种活动类型的明暗对比度；交通活动不产生数字标记。
- `unit-tests.log`、`typecheck.log`、`lint.log`、`build.log`、`backend-tests.log`、`browser.log`：本次检查输出。
- `mock-*.png`：当前前端、受控旅行数据的真实渲染截图。不是实际地点/评分/经验或真实模型输出的认证。

公开OpenFreeMap资源由本地只读转发器沿用会话代理及CA验证后原样读取，没有关闭TLS验证或换成静态假地图。转发器不是生产前端功能。真实厂商/设备/模型、全量可访问性和性能基准仍有验收边界。

复现浏览器检查见主报告；默认输出新临时目录，避免覆盖这里的快照。重新生成离线图集可运行：

```bash
python frontend/scripts/design-gallery.py docs/frontend-design-fixes/2026-10-30
```
