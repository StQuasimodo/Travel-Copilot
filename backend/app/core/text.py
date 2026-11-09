"""用户地点名的统一比较方式；不作模糊地理匹配。"""
import unicodedata


def normalized_name(value: str) -> str:
    return ''.join(unicodedata.normalize('NFKC', value).casefold().split())
