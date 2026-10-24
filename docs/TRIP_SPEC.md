# TripSpec — 行程需求的统一契约

> 本文描述"一次旅行的完整需求"在代码里的落地形式。
> 契约定义在 `backend/app/schemas/travel.py` 的 `TravelRequest`，
> 前端由 `frontend/components/trip-form/types.ts` 的 `TripFormState` 与之对齐。

## 1. 为什么需要它

只靠一句自然语言描述旅行需求，用户很容易漏掉日期、节奏、预算、交通偏好，
而这些恰恰决定行程是否可行。TripSpec 的作用是：

- **结构化字段负责明确、可校验的条件**；
- **自然语言（`notes`）负责补充结构化选项覆盖不到的个性化需求**；
- 两者同时保留，互不覆盖。

## 2. 字段清单

| 字段 | 类型 | 缺省语义 | 是否影响规划 |
|---|---|---|---|
| `destination` | `str`，必填 | — | 决定 POI 检索地域 |
| `start_date` | `date`，必填 | — | 排程基准 |
| `end_date` / `duration_days` | 二选一 | — | 二选一，同时给必须一致 |
| `departure_location` | `str \| None` | **未知**，不假定当前位置 | 仅提示词（城际交通未实现） |
| `adults` / `children` | `int` | 1 / 0 | 用餐与门票估算 |
| `budget_mode` | 枚举 | `unknown` | 决定是否做超支校验 |
| `total_budget` | `float \| None` | 仅 `specified` 时非空 | 超支校验 |
| `interests` | 枚举列表，1–5 项 | 必填 | 决定候选 POI 类型分布 |
| `pace` | 枚举 | `moderate` | **硬性限制每天活动数** |
| `walking_tolerance` | 枚举 | `medium` | 步行上限（米） |
| `wake_up_time` / `daily_end_time` | `time` | 08:00 / 21:00 | 每日时间窗 |
| `transport_modes` | 枚举列表 | 空 = 没选 | 仅提示词（见 §5） |
| `travel_preferences` | 枚举列表 | 空 = 没选 | 仅提示词（见 §5） |
| `must_visit_places` | `list[str]`，≤10 | 空 | **候选检索 + 落地校验** |
| `excluded_places` | `list[str]`，≤10 | 空 | 仅提示词（未见排除逻辑） |
| `dietary_preferences` | `str \| None` | 未知 | 仅提示词 |
| `notes` | `str \| None` | 未知 | 提示词 |
| `queue_tolerance` / `crowd_tolerance` / `transfer_tolerance` | 枚举 | `medium` | 停留时长系数 / 换乘上限 |

## 3. 三条"空值不等于默认值"的规则

这三处最容易写错，所以单独说明：

### 3.1 预算三态

```
unknown    —— 用户还没想好。不做超支校验，也不假定预算充足
unlimited  —— 明确不限预算。不做超支校验
specified  —— 有具体金额。做超支校验
```

**只用 `total_budget` 是否为 `null` 无法区分 `unknown` 与 `unlimited`**，
而这两者的语义完全相反。所以必须有独立的 `budget_mode`。

校验规则：
- 选了 `specified` 却没填金额 → 报错
- 没选 `specified` 却填了金额 → **纠正为 `specified`**（不丢用户填的数字）
- 选了 `unknown` / `unlimited` → 金额强制为 `null`

### 3.2 出发地

`departure_location` 为空表示**用户没说**，不是"从当前位置出发"。
把它当当前位置会在用户不知情时引入一个假设。

### 3.3 必去 / 排除

`must_visit_places` 是**硬约束**，不是"尽量"。落地机制见 §4。

## 4. 必去地点如何做到"不静默丢弃"

三道环节，缺一不可：

1. **进入候选** — `planner/pipeline.py` 的 `gather_candidates` 逐个按名称精确检索，
   结果并入候选集（名称完全匹配优先，其次取长度最接近的）。
2. **按位置回填** — `must_visit_poi_ids` 与 `must_visit_names` **索引对齐**。
   查不到的名字留空串占位，否则后面全部错位，校验器会拿着 A 的 ID 检查 B。
3. **两条校验分开报**：

   | 情况 | 规则码 | 用户该做什么 |
   |---|---|---|
   | 检索阶段就没找到 | `MUST_VISIT_NOT_FOUND` | 改地名 |
   | 找到了但排不进 | `MUST_VISIT_MISSING` | 改条件（加天数、放慢节奏） |

   合成一条会让用户不知道改哪边。

## 5. 只进提示词、尚未影响算法的字段

如实列出，避免高估当前能力：

| 字段 | 现状 | 要真正生效需要什么 |
|---|---|---|
| `transport_modes` | 写进提示词 | 需要改路线检索的 mode 选择逻辑 |
| `travel_preferences` | 写进提示词 | "避开人流"需要 POI 的热度数据，高德未返回 |
| `excluded_places` | 写进提示词 | 需要一条排除校验或候选过滤 |
| `dietary_preferences` | 写进提示词 | 需要菜系标签数据 |

## 6. 持久化

- 表：`trip_preferences`（一列一字段，列表用 JSON）
- 补列迁移：`backend/app/db/session.py` 的 `_ensure_trip_preference_columns`
  —— `create_all` 只建缺失的表，不会给已有表加列
- 读取容错：`_parse_clock` 遇到坏格式回退默认值，一条坏数据不让整次读取失败

## 7. 已知限制

1. **没有追问闭环**。需求完整度检查目前只产出确定性的校验结果
   （`MUST_VISIT_*`、`DAILY_WINDOW_EXCEEDED` 等），没有多轮对话式追问。
2. **没有三态摘要**。表单复核步骤只罗列已填值，
   未区分"已确认 / 未填写 / AI 可能需要确认"。
3. **`schema_version` 未加**。现有表结构与枚举已承担版本语义，再加一个字段是空转；
   等契约真正分叉时再引入。
