# 参考图视觉重做 V3 · 2026-10-30

用户明确反馈上一版与参考图的视觉差距大。V2 功能检查通过只能说明交互没有回归，不能证明视觉达到要求。本次重新调整工作台比例、信息密度、封面、搜索和详情；V2 证据保留用于追溯。

先查看[离线 HTML 图集](frontend-reference-v3/2026-10-30/gallery.html)，或直接打开[浅色截图](frontend-reference-v3/2026-10-30/mock-lake-1536-566-light-detail.png)、[深色截图](frontend-reference-v3/2026-10-30/mock-lake-1536-566-dark-detail.png)。两张均为 1536×566，便于对照用户提供的上下组合图。

## 实际变化

| 部位 | V3 行为与尺寸 |
|---|---|
| 顶部 | 56px；飞机标志、行内标语、居中搜索、目的地及紧凑主题菜单 |
| 左导航 | ≥1280px 为 128px 图标加文字；768–1279px 为 80px；账号设置链接到现有账号页 |
| 行程浮层 | ≥1280px 宽 430px、距导航 20px、顶部 56px、底部 8px；1024px 段 370px，平板 326px |
| 封面 | 全幅配图、日期、人数、整趟总预算；来源图优先，目的地图库参考图有署名；无图用抽象背景 |
| 时间轴 | 日期按钮压缩、当日主题直接显示；来源、汇总、工具原生折叠；桌面缩略图宽 60px |
| AI 输入 | 空草稿约 57.5px；随输入增长，发送规则、逐日草稿和失败保留继续有效 |
| 详情 | 桌面宽 312px；80px 方图与标题并排，理由及完整来源折叠；营业时间未知和参考图说明保留 |
| 地图 | 全览最多 14 级；清除选择遗留的 padding 后再 fitBounds，修复重新全览偏右 |
| 类型颜色 | 用餐橙色、休闲绿色；地图编号和时间轴共用令牌 |

含四个地点的受控样例在浅/深 1536×566 首屏均显示四张完整活动缩略图。长名称、更多活动和当前错误提示仍可使时间轴滚动，不保证任意内容都塞进四行。

顶栏搜索支持已有行程的标题、地点名与地址，归一化 Unicode、大小写和空白；方向键、Enter、Escape 与点击选择可跨日定位已保存活动。搜索不写数据、不调用外部 POI 检索。服务端请求继续经 `lib/api.ts`。

日期、预算、导出、历史、经验和饮食集中折叠，手机经验模式会打开相应区域；折叠保持组件挂载，不清空表单。当前请求错误、规划状态、示例标识和地图失败提示保留。备份地点继续禁止导航，也不会因新封面自动检索图片。

## 截图与图片边界

截图由同一份隔离生产构建在 Chromium 实际生成，截图文件未经拼接或重绘。所有行程、POI 身份、评分、预算、经验和 API 配置均为受控 Mock；测试中的 `amap` 来源和 `verified` 是接口替身，不是高德核验。湖区场景是虚构停靠点，连线明确标为示意路线。

含图测试复用现有图片 API 契约，使用四张有作者和许可的 Commons 参考照片，界面有参考图说明，不证明示例 POI 实拍。源文件原样保存，CSS 展示有裁切，相应照片部分沿用原许可；作者、作品、来源与许可见[图片清单](frontend-reference-v3/2026-10-30/photos/credits.json)和图集末尾。未增加生产 Commons 提供商，实际配图仍依赖既有图片服务配置。

无图源时的浅/深降级截图同样放入图集。OpenFreeMap 资源通过审查工具经会话代理和 CA 验证后原样转发，TLS 验证保持开启，生产前端未接入审查转发器。未修改用户数据库或调用付费地图、模型。

## 验证

最终源码与运行目录的 `app/components/lib` 共 147 个文件逐字节一致，见[源码核对](frontend-reference-v3/2026-10-30/source-match.json)。机器结果见[验证清单](frontend-reference-v3/2026-10-30/validation.json)。

- 类型、Lint、隔离生产构建通过；178 项前端单元测试通过。
- 后端 818 项通过、6 项跳过；本次无后端业务改动，有既有 Starlette 测试客户端弃用提示。
- 功能矩阵：六种宽度 × 双主题，加错误、权限、备份、长内容、图片恢复和 AI 回写等状态；156 项检查、52 张截图。
- 含图布局：1536×566、1536×900、1280×800、390×844 × 双主题；55 项检查、22 张截图，含短窗口四图完整可见、紧凑输入及跨日搜索不写数据。
- 湖区构图：1536×566 × 双主题；19 项检查、6 张截图。上述浏览器检查无未捕获异常。
- 六类编号标记 × 双主题共 12 个实色前景/背景对比检查，最低 4.76，不是全页 WCAG 认证。
- 图集验证断网图片解码、桌面/手机无横向溢出和锚点展开，见 `gallery-validation.json`。

检查用于发现布局和交互回归，最终视觉以实际截图和用户反馈为准。未宣称像素级复刻。真实厂商/模型、生产图片匹配、手机软键盘/安全区和设备导航仍需实际环境验收。未新增假天气、头像和评价数量；未实现全局外部 POI 搜索、独立 POI 收藏和完整设置中心。

## 复现

在隔离目录构建并启动前端，启动既有 `docs/frontend-design-audit/2026-10-30/map_resources.py`。创建新的证据目录并复制本目录的 `photos/`（含许可清单），从仓库根目录执行：

```bash
UI_BASE_URL=http://127.0.0.1:3060 UI_ARTIFACT_DIR=/tmp/travel-v3-evidence \
AUDIT_RESOURCE_PROXY=http://127.0.0.1:8053/resource node frontend/scripts/design-regression.cjs

UI_BASE_URL=http://127.0.0.1:3060 UI_ARTIFACT_DIR=/tmp/travel-v3-evidence \
AUDIT_RESOURCE_PROXY=http://127.0.0.1:8053/resource node frontend/scripts/reference-visual-check.cjs

REFERENCE_LAKE=1 UI_BASE_URL=http://127.0.0.1:3060 UI_ARTIFACT_DIR=/tmp/travel-v3-evidence \
AUDIT_RESOURCE_PROXY=http://127.0.0.1:8053/resource node frontend/scripts/reference-visual-check.cjs

python frontend/scripts/reference-gallery.py /tmp/travel-v3-evidence
```

端口按实际运行值调整。浏览器脚本使用现有 Playwright 与 Chromium，可通过 `PLAYWRIGHT_MODULE`、`UI_BROWSER` 配置。`REFERENCE_FOCUS=1` 仅跑一组浅色短窗口，不能替代完整检查。用户查看图集无需本地服务器。
