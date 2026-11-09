"""把 V3 已验收截图原样内嵌到单个离线 HTML；保留照片许可和 Mock 说明。"""
from pathlib import Path
from html import escape
import base64
import json
import sys

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'docs/frontend-reference-v3/2026-10-30'
SHOTS = [
    ('lake-light', '浅色 · 参考图同尺寸 1536 × 566', 'mock-lake-1536-566-light-detail.png', 'wide'),
    ('lake-dark', '深色 · 参考图同尺寸 1536 × 566', 'mock-lake-1536-566-dark-detail.png', 'wide'),
    ('desktop-light', '浅色 · 1536 × 900 完整工作台', 'mock-photos-1536-900-light-detail.png', ''),
    ('desktop-dark', '深色 · 1536 × 900 完整工作台', 'mock-photos-1536-900-dark-detail.png', ''),
    ('compact-light', '浅色 · 1280 × 800', 'mock-photos-1280-800-light-detail.png', ''),
    ('compact-dark', '深色 · 1280 × 800', 'mock-photos-1280-800-dark-detail.png', ''),
    ('phone-light', '手机浅色 · 行程', 'mock-photos-390-844-light-initial.png', 'phone'),
    ('phone-dark', '手机深色 · 行程', 'mock-photos-390-844-dark-initial.png', 'phone'),
    ('phone-detail', '手机 · 紧凑地点详情', 'mock-photos-390-844-light-detail.png', 'phone'),
    ('phone-map', '手机 · 地图点位避让详情', 'mock-390-dark-map-detail.png', 'phone'),
    ('search', '搜索已保存地点 · 跨日定位', 'mock-search-1536-566-light.png', 'wide'),
    ('fallback-light', '没有图片服务时 · 浅色', 'mock-1536-light-initial.png', ''),
    ('fallback-dark', '没有图片服务时 · 深色', 'mock-1536-dark-initial.png', ''),
    ('map-failure', '底图资源失败时 · 保留地点与操作', 'mock-state-map-failure.png', 'wide'),
]
groups = [json.loads((EVIDENCE / name).read_text()) for name in ('results.json', 'reference-results.json', 'lake-results.json')]
assert all(result['checks'] and all(row['passed'] for row in result['checks']) and not result['errors'] for result in groups)
figures = []
for key, title, filename, kind in SHOTS:
    encoded = base64.b64encode((EVIDENCE / filename).read_bytes()).decode('ascii')
    figures.append(f'<figure id="{key}" class="{kind}"><figcaption><strong>{escape(title)}</strong><a href="#{key}">展开查看</a><a href="#top">返回顶部</a></figcaption><a href="#{key}"><img src="data:image/png;base64,{encoded}" alt="{escape(title)}" decoding="async"></a></figure>')
credits = []
for asset in json.loads((EVIDENCE / 'photos/credits.json').read_text()):
    credits.append('<tr><td><a href="{source}">{title}</a></td><td>{author}</td><td><a href="{license_url}">{license}</a></td></tr>'.format(
        source=escape(asset['source_page_url'], quote=True), title=escape(asset['title']), author=escape(asset['author']),
        license_url=escape(asset['license_url'], quote=True), license=escape(asset['license'])))
html = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Travel Copilot · V3 实际运行截图</title>
<style>
:root{font-family:system-ui,-apple-system,sans-serif;color-scheme:light dark}*{box-sizing:border-box}body{margin:0;background:light-dark(#f1f6fb,#0b1120);color:light-dark(#0f172a,#f1f5f9)}main{max-width:1600px;margin:auto;padding:24px}h1{font-size:24px;margin:0 0 12px}p{line-height:1.8;max-width:1100px;margin:10px 0}a{color:light-dark(#1d4ed8,#abc9ff);text-underline-offset:3px}nav{display:flex;flex-wrap:wrap;gap:8px 18px;padding:12px 0;font-size:14px}.notice{padding:12px 16px;border:1px solid light-dark(#c3d2e4,#334155);border-radius:12px;background:light-dark(#fff,#111827)}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin:20px 0}figure{min-width:0;margin:0;padding:10px;border:1px solid light-dark(#c3d2e4,#334155);border-radius:16px;background:light-dark(#fff,#111827);scroll-margin-top:12px}figcaption{font-size:13px;display:flex;flex-wrap:wrap;gap:8px 14px;padding:4px 4px 12px}figcaption strong{margin-right:auto}img{display:block;width:100%;height:auto;border-radius:8px}.wide,figure:target{grid-column:1/-1}figure:target{outline:2px solid #7aa7ff}.phone img{max-width:390px;margin:auto}details{padding:12px 0}summary{cursor:pointer;font-weight:600}table{border-collapse:collapse;width:100%;font-size:13px;table-layout:fixed}th,td{text-align:left;vertical-align:top;padding:10px;border-bottom:1px solid light-dark(#c3d2e4,#334155);overflow-wrap:anywhere}th:first-child{width:55%}@media(max-width:800px){main{padding:12px}h1{font-size:20px}.grid{grid-template-columns:1fr;gap:12px}figure{padding:6px}figcaption{font-size:12px}th,td{padding:6px}}
</style></head><body><main id="top"><h1>Travel Copilot · V3 实际运行截图</h1>
<p>先看下方浅色、深色两张 1536 × 566 截图，与参考图逐项比较比例、图片、时间轴和底部 AI 输入。接着是较大桌面、手机、搜索和缺失服务状态。点击“展开查看”可将该图展开至整行。</p>
<div class="notice"><strong>受控演示说明</strong><p>以下均由当前前端的隔离生产构建在 Chromium 中截图。行程、POI、评分、费用、经验和接口响应是 Mock；湖区停靠点是布局测试坐标，虚线已标为示意连线。Commons 照片仅作有署名参考图，不证明示例活动的实拍或真实地图检索结果。</p><p>图片已内嵌，可保存本 HTML 后离线打开。实际产品图片仍依赖现有图源配置；本次没有新增 Commons 数据服务。照片作者与许可列于文末。</p></div>
'''
html += '<nav aria-label="截图导航">' + ''.join(f'<a href="#{key}">{escape(title)}</a>' for key,title,_,_ in SHOTS) + '<a href="#credits">照片署名与许可</a></nav>'
html += '<div class="grid">' + ''.join(figures) + '</div>'
html += '<details id="credits" open><summary>照片署名与许可</summary><p>照片源文件字节未经修改，界面展示时使用 CSS 裁切。相应照片及其裁切展示部分沿用各自许可；完整原图来源、作者、许可和参考图说明保存在 photos/credits.json。</p><table><thead><tr><th>作品与来源</th><th>作者</th><th>许可</th></tr></thead><tbody>' + ''.join(credits) + '</tbody></table></details>'
html += f'<p>功能浏览器检查 {len(groups[0]["checks"])} 项，含图布局检查 {len(groups[1]["checks"])} 项，湖区构图检查 {len(groups[2]["checks"])} 项均通过。这些检查用于发现回归，视觉是否达到要求请以上面的实际截图判断。</p></main></body></html>'
(EVIDENCE / 'gallery.html').write_text(html)
print(json.dumps({'embedded_images':len(SHOTS), 'bytes':len(html.encode()), 'file':str(EVIDENCE/'gallery.html')}))
