"""生成可独立打开的审查图集，只嵌入已存在的截图，不访问网络。"""
from pathlib import Path
from html import escape
import base64
import json
import sys

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'docs/frontend-design-fixes/2026-10-30'
BEFORE = ROOT / 'docs/frontend-design-audit/2026-10-30'
SHOTS = [
    ('before-light', '修复前 · 桌面浅色', BEFORE / 'mock-1536-light-initial.png'),
    ('after-light', '修复后 · 桌面浅色', EVIDENCE / 'mock-1536-light-initial.png'),
    ('before-dark', '修复前 · 桌面深色', BEFORE / 'mock-1536-dark-initial.png'),
    ('after-dark', '修复后 · 桌面深色', EVIDENCE / 'mock-1536-dark-initial.png'),
    ('detail-light', '浅色 · 上下文详情', EVIDENCE / 'mock-1536-light-detail.png'),
    ('detail-dark', '深色 · 上下文详情', EVIDENCE / 'mock-1536-dark-detail.png'),
    ('collapsed', '桌面 · 行程收起', EVIDENCE / 'mock-1536-light-collapsed.png'),
    ('tablet', '768px · 详情覆盖，行程暂收', EVIDENCE / 'mock-768-light-detail.png'),
    ('phone-itinerary', '手机 · 行程首屏', EVIDENCE / 'mock-390-light-initial.png'),
    ('phone-map', '手机 · 地图', EVIDENCE / 'mock-390-light-map.png'),
    ('phone-detail', '手机 · 地点详情', EVIDENCE / 'mock-390-light-detail.png'),
    ('phone-map-detail', '手机深色 · 地图详情避让', EVIDENCE / 'mock-390-dark-map-detail.png'),
]
results = json.loads((EVIDENCE / 'results.json').read_text())
assert results['checks'] and all(row['passed'] for row in results['checks'])
assert not results['errors']
items = []
for key, title, filename in SHOTS:
    encoded = base64.b64encode(filename.read_bytes()).decode('ascii')
    items.append(f'<figure id="{key}"><figcaption>{escape(title)} <a href="#{key}">放大</a> <a href="#top">返回图集</a></figcaption><a href="#{key}"><img src="data:image/png;base64,{encoded}" alt="{escape(title)}"></a></figure>')
html = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Travel Copilot · 前端修复图集</title>
<style>:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;padding:24px;background:light-dark(#f5f8fc,#0b1120);color:light-dark(#0f172a,#f1f5f9)}main{max-width:1600px;margin:auto}h1{font-size:24px}p{line-height:1.8;max-width:1100px}a{color:light-dark(#1d4ed8,#abc9ff)}nav{display:flex;flex-wrap:wrap;gap:8px 16px;line-height:1.8}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:24px}figure{margin:0;padding:12px;border:1px solid light-dark(#c3d2e4,#334155);border-radius:16px;background:light-dark(#fff,#111827);scroll-margin-top:12px}figcaption{margin-bottom:12px;font-weight:600;display:flex;flex-wrap:wrap;gap:12px}img{display:block;width:100%;height:auto;border-radius:10px}figure:target{grid-column:1/-1;outline:2px solid #7aa7ff}figure[id^=phone] img{max-width:390px;margin:auto}@media(max-width:850px){body{padding:12px}.grid{grid-template-columns:1fr}}</style>
<main id="top"><h1>Travel Copilot 前端修复 · 2026-10-30</h1>
<p>截图由真实生产前端与MapLibre生成，所有行程、POI、评分、费用、游客经验与AI响应均为受控模拟数据，非真实旅行或厂商验收。公开底图资源经会话代理及CA验证后原样转发。没有使用设计图的示例天气、头像、日期或评价量填充产品。</p>
<p>先看桌面明暗的修复前后对比，再看详情、收起状态与手机。点击图片或“放大”可展开；图片均已内嵌，单个HTML离线打开即可，无需localhost或外部图片链接。右键图片可另存。</p>
'''
html += f'<p>六种宽度 × 双主题；本轮 {len(results["checks"])} 项浏览器检查通过，{len(results["files"])} 张截图。浏览器模拟不代替真实设备、真实模型和厂商验收。</p>'
html += '<nav>' + ''.join(f'<a href="#{key}">{escape(title)}</a>' for key,title,_ in SHOTS) + '</nav><div class="grid">' + ''.join(items) + '</div></main></html>'
(EVIDENCE / 'gallery.html').write_text(html)
print(json.dumps({'embedded_images':len(SHOTS), 'bytes':len(html.encode()), 'file':str(EVIDENCE/'gallery.html')}))
