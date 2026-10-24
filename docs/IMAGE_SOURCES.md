# 图片图源

## 图源优先级（重要）

实际有两条来源，**高德 POI 自带图片优先**：

| 优先级 | 来源 | 匹配度 | 触发条件 |
|---|---|---|---|
| 1 | 高德 POI 自带图（`show_fields=photos`） | **高** —— 图片就属于这个 POI | POI 有配图时自动使用 |
| 2 | Unsplash 关键词检索 | **低** —— 只是"与关键词相关"的照片 | 上一条没有图时兜底 |
| 3 | 类型色渐变占位 | — | 前两条都没有 |

实测（`backend/scripts/check_amap_photos.py`）：
西湖 / 灵隐寺 / 楼外楼 / 杭州东站 / 外婆家 共 **50 个 POI 全部带图**，
每个通常 3 张；图片内容与地点吻合（西湖返回的是世界遗产石碑、雷峰塔湖景、湖心亭、苏堤樱花）。

热链与防盗链也已验证：带 `localhost` Referer 与无 Referer 均返回完整图片，
浏览器实测 4/4 张成功渲染。

**因此 Unsplash 现在是兜底，不是主力。** 下文关于 Unsplash 匹配度的记录仍然有效，
用来说明"什么时候不该依赖关键词检索"。

## Unsplash 兜底的实现

| 项 | 值 |
|---|---|
| 图源 | Unsplash 官方 API（`api.unsplash.com/search/photos`） |
| 认证 | `Authorization: Client-ID <UNSPLASH_ACCESS_KEY>` |
| 配置 | `.env` 中的 `UNSPLASH_ACCESS_KEY`（**仅服务端**） |
| 降级 | 未配置 Key 时返回 `unconfigured`，前端用类型色渐变占位 |
| 缓存 | 内存 TTL（24h）+ SQLite `place_images` 持久映射 |
| 替换 | 新增一个 `ImageProvider` 实现 + 在 `build_image_service` 加分支 |

不使用 `source.unsplash.com`（已停止服务）、`picsum.photos` 或任何随机图片 URL。

## 许可与使用条款

- **热链**：直接使用图源返回的 `urls.*` 地址，不下载、不代理、不二次分发。
- **署名**：`ImageAsset.attribution` 字段承载署名，由 `PlaceImage` 组件强制渲染，
  不依赖调用方「记得加」。
- **归属链接**：`source_page_url` 指向图片在 Unsplash 的页面。
- **配额**：Demo 应用 50 次/小时。持久映射让同一地点无论访问多少次只消耗一次配额。
- **热链已验证**：`frontend/scripts/hotlink-check.mjs` 在真实浏览器中加载接口返回的
  URL，确认可渲染（实测 1080×735、无防盗链拦截）。后端 HEAD 200 不足以证明这一点 ——
  防盗链与 CORS 只有真浏览器能验。

## ⚠️ 匹配度实测（重要）

Unsplash 是**按关键词检索的通用图库**，返回的是与关键词相关的照片，
**不保证是该地点的实拍**。

用 `backend/scripts/check_image_matching.py` 做了一次抽查。判据是 Unsplash 在
`source_page_url` slug 里对图片内容的英文命名 —— 这是它自己的描述，不是本项目的猜测。

### 中文关键词：5 个里只有 1 个吻合

| 关键词 | 图源对图片的描述 | 判断 |
|---|---|---|
| 西湖 杭州 | 湖上小船 + 旁边高楼 | 存疑（西湖边没有贴湖高楼） |
| 灵隐寺 杭州 | 游客参观中国寺庙群 | **吻合** |
| 楼外楼 杭州 | 森林中一座红色高楼 | **明显错配**（楼外楼是西湖边餐馆） |
| 外滩 上海 | 城市边的水域 | 泛化 |
| 故宫 北京 | 一座大建筑 | 过度泛化 |

### 英文关键词：4 个全部吻合

| 关键词 | 图源对图片的描述 |
|---|---|
| West Lake Hangzhou | 绿草间的灰色凉亭 |
| Lingyin Temple Hangzhou | 树木环绕的宝塔 |
| Forbidden City Beijing | 太和殿前的守护狮 |
| The Bund Shanghai | 灯光城市天际线 |

### 结论

**英文查询显著更准**（4/4 vs 1/5）。Unsplash 的检索语料以英文为主，
中文关键词的语义匹配能力弱。但本项目的地点名来自高德 POI，是中文的，
项目里没有人维护地点的英文名，所以**当前实际使用的是效果较差的中文查询**。

### 由此产生的设计约束

1. UI 文案写「参考图」而不是「图片」，并在详情浮层显式说明
   「上方为按关键词检索的参考图，不保证是该地点实拍」。
   不这样做，一张森林里的红楼就会被理解成"楼外楼长这样"。
2. 演示数据（`provider === 'none'`）**不请求图片** —— 没有真实地点对应，
   搜出来的图与它无关。
3. 卡片缩略图不展示署名（尺寸放不下），署名在详情浮层呈现。

### 已实施的改进：地名别名表

`backend/app/services/images/aliases.py` 把常见中文地名映射成图库更容易命中的
外文检索词。**这不是伪造数据** —— 别名只是把「西湖」翻译成 "West Lake Hangzhou"，
地点本身的名称、坐标、地址仍全部来自高德 POI。

实测对比（同一批地点，别名前后的图源描述）：

| 地点 | 别名前（中文查询） | 别名后 | 变化 |
|---|---|---|---|
| 西湖 | 湖上小船 + 旁边高楼（存疑） | 绿草间的灰色凉亭 | **明显改善** |
| 灵隐寺 | 游客参观中国寺庙群（吻合） | 树木环绕的宝塔 | 保持吻合 |
| 楼外楼 | 森林中一座红色高楼（**错配**） | 一群人站在店前 | **从错配变为餐饮场景** |

类别补词还会给检索加类型限定（`meal` → `restaurant food`），
避免「楼外楼」被理解成一座楼。

**仍然不是保证**：别名表只覆盖已知常见地名。未收录的地点会沿用原中文查询，
效果可能一般 —— 这是已知限制，不做静默降级（`resolved_query` 字段会回显
实际发给图源的检索词，便于排查）。

### 如果要进一步提高匹配度

1. **为地点补英文名**（`Place` 增加 `name_en` 字段），覆盖别名表之外的任意地点。
2. **人工确认图**：把确认过的 `place_images` 记录固定下来，不再走自动检索。
3. 扩充别名表 —— 成本最低，但只能覆盖已知地名。

**不要**用「查询成功」当作「匹配准确」。这两个是不同的事，本项目只保证前者。

## 相关文件

| 文件 | 作用 |
|---|---|
| `backend/app/services/images/provider.py` | 数据契约与 Provider 协议 |
| `backend/app/services/images/unsplash.py` | Unsplash 适配器 |
| `backend/app/services/images/service.py` | 缓存与持久映射 |
| `backend/app/api/routes/images.py` | `GET /api/images/search` |
| `backend/scripts/check_image_matching.py` | 匹配度抽查工具 |
| `frontend/lib/use-place-image.ts` | 前端请求 hook（配额保护） |
| `frontend/components/ui/place-image.tsx` | 统一图片组件 |
