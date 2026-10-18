"""地名检索词别名表。

**为什么需要它**：Unsplash 的检索语料以英文为主。实测同一批景点，
中文查询 5 个里只有 1 个吻合，英文查询 4 个全部吻合
（详见 docs/IMAGE_SOURCES.md 的抽查记录）。

**这不是伪造数据**：别名只是把「西湖」这个中文地名翻译成图库能理解的检索词，
不改变任何地点信息。地点本身的名称、坐标、地址仍然全部来自高德 POI。

**覆盖范围**：只收录已知的、常见的地名。未收录的地点仍走原关键词，
效果可能一般 —— 这是已知限制，不是静默降级。
"""

from __future__ import annotations

from typing import Final

# 键为中文地名（会做包含匹配），值为更适合图库检索的英文词。
# 添加时只写确定的地点，不要为了"让某张图出现"而编造别名。
PLACE_QUERY_ALIASES: Final[dict[str, str]] = {
    # 杭州
    "西湖": "West Lake Hangzhou",
    "灵隐寺": "Lingyin Temple Hangzhou",
    "楼外楼": "Hangzhou cuisine",
    "雷峰塔": "Leifeng Pagoda Hangzhou",
    "断桥": "Broken Bridge West Lake Hangzhou",
    "苏堤": "Su Causeway West Lake Hangzhou",
    "河坊街": "Hefang Street Hangzhou",
    "西溪湿地": "Xixi Wetland Hangzhou",
    "千岛湖": "Qiandao Lake China",
    "宋城": "Songcheng Hangzhou",
    # 北京
    "故宫": "Forbidden City Beijing",
    "天安门": "Tiananmen Beijing",
    "长城": "Great Wall China",
    "八达岭": "Badaling Great Wall",
    "颐和园": "Summer Palace Beijing",
    "天坛": "Temple of Heaven Beijing",
    "南锣鼓巷": "Nanluoguxiang Beijing",
    "什刹海": "Shichahai Beijing",
    # 上海
    "外滩": "The Bund Shanghai",
    "东方明珠": "Oriental Pearl Tower Shanghai",
    "豫园": "Yu Garden Shanghai",
    "南京路": "Nanjing Road Shanghai",
    "田子坊": "Tianzifang Shanghai",
    "武康路": "Wukang Road Shanghai",
    # 其他常见
    "兵马俑": "Terracotta Army Xi'an",
    "大雁塔": "Giant Wild Goose Pagoda Xi'an",
    "拙政园": "Humble Administrator Garden Suzhou",
    "平江路": "Pingjiang Road Suzhou",
    "鼓浪屿": "Gulangyu Xiamen",
    "宽窄巷子": "Kuanzhai Alley Chengdu",
    "大熊猫": "Giant Panda Chengdu",
    "洱海": "Erhai Lake Dali",
    "丽江古城": "Lijiang Old Town",
    "张家界": "Zhangjiajie China",
    "九寨沟": "Jiuzhaigou China",
    "布达拉宫": "Potala Palace Lhasa",
}

# 类别补充词：让图库知道要找"什么类型的场所"，
# 避免「楼外楼」被理解成一座楼。
KIND_QUERY_SUFFIX: Final[dict[str, str]] = {
    "meal": "restaurant food",
    "lodging": "hotel",
    "shopping": "market shop",
    "entertainment": "performance show",
}


def resolve_query(name: str, city: str | None = None, kind: str | None = None) -> str:
    """把中文地点名解析成更适合图库检索的关键词。

    匹配策略：先看是否有地名的别名（包含匹配，取最长命中），
    再按地点类别补一个类型词。
    """
    cleaned = (name or "").strip()
    if not cleaned:
        return ""

    # 取最长命中的别名，避免「西湖」抢先于「西湖文化广场」
    hit: str | None = None
    hit_key = ""
    for key, alias in PLACE_QUERY_ALIASES.items():
        if key in cleaned and len(key) > len(hit_key):
            hit = alias
            hit_key = key

    if hit is None:
        # 没有别名：沿用原名 + 城市，虽然效果一般，但比丢掉城市好
        return f"{cleaned} {city}".strip() if city else cleaned

    suffix = KIND_QUERY_SUFFIX.get(kind or "", "")
    return _dedupe_words(f"{hit} {suffix}")


def _dedupe_words(text: str) -> str:
    """去掉重复词（保序）。

    别名表与类别补词可能都含 "restaurant"，拼起来会变成
    "Hangzhou cuisine restaurant restaurant food" —— 图库对这种重复
    通常能容忍，但检索质量会下降，且日志里看着像 bug。
    """
    seen: set[str] = set()
    words: list[str] = []
    for word in text.split():
        lowered = word.lower()
        if lowered in seen:
            continue
        seen.add(lowered)
        words.append(word)
    return " ".join(words)
