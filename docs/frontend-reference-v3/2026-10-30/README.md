# V3 实际运行与视觉证据

打开 [gallery.html](gallery.html) 查看内嵌的 14 张代表截图。建议先对照 [1536×566 浅色](mock-lake-1536-566-light-detail.png)和[深色](mock-lake-1536-566-dark-detail.png)。图集离线可用，无需 localhost；每张截图可独立查看，展开锚点用于放大。

完整说明见 [FRONTEND_REFERENCE_V3.md](../../FRONTEND_REFERENCE_V3.md)。本目录保留 80 张原始截图：功能矩阵 52、含图布局 22、湖区构图 6。所有旅行、POI、评分、费用、经验和接口配置均为受控 Mock；底图真实加载，未进行真实地图/模型/设备验收。湖区测试坐标不代表真实 POI，虚线明确标为非道路示意线。

- `results.json`：六宽度双主题及专项交互，156 项检查。
- `reference-results.json`：四种窗口尺寸双主题，55 项含图布局检查。
- `lake-results.json`：参考图同尺寸双主题，19 项构图检查。
- `source-match.json`：最终应用源码与隔离生产运行目录，147 个文件一致。
- `contrast.json`：六类编号标记双主题前景/背景对比；不等同整页 WCAG 审计。
- `validation.json` 与日志：类型、Lint、178 前端测试、818 后端通过/6 跳过、生产构建和浏览器结果。
- `gallery-validation.json`：图集断网解码、无横向溢出、署名和锚点验证。

`photos/` 含四张 Commons 参考照片的原样下载文件和 `credits.json`，其中完整列出作品、作者、来源和许可。照片展示有 CSS 裁切，相应部分沿用各自许可。照片仅用于受控图片 API 替身，不证明测试地点实拍，也没有新增生产 Commons 提供商。实际配图仍需配置既有图源；无图片服务的实际降级界面也在图集中。

V2 证据位于 `docs/frontend-design-fixes/2026-10-30/`，本轮没有覆盖。功能检查与视觉验收分别记录；是否达到参考图要求以实际截图和用户反馈为准。
