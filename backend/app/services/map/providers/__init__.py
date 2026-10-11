"""厂商适配器实现。

每个模块对应一家地图服务商，互不依赖；新增供应商只需在此新增模块并注册到 registry。
"""

from app.services.map.providers.amap_provider import AmapProvider
from app.services.map.providers.baidu_provider import BaiduProvider

__all__ = ["AmapProvider", "BaiduProvider"]
