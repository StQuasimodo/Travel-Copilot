"""审查专用：通过会话代理与CA读取公开地图资源，保持TLS验证，不更改地图数据。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from pathlib import Path
import hashlib
import json
import httpx

CACHE=Path('/workspace/frontend-design-audit-20261030-resource-cache')
CACHE.mkdir(exist_ok=True)
CLIENT=httpx.Client(timeout=20,follow_redirects=False)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url=parse_qs(urlsplit(self.path).query).get('url',[''])[0]
        parsed=urlsplit(url)
        if parsed.scheme!='https' or parsed.hostname!='tiles.openfreemap.org' or parsed.username or parsed.password:
            self.send_error(403);return
        identity=hashlib.sha256(url.encode()).hexdigest();content_path=CACHE/(identity+'.bin');metadata_path=CACHE/(identity+'.json')
        try:
            if metadata_path.exists():
                metadata=json.loads(metadata_path.read_text());content=content_path.read_bytes()
            else:
                response=CLIENT.get(url);content=response.content
                if len(content)>16*1024*1024:raise ValueError('resource too large')
                metadata={'status':response.status_code,'content_type':response.headers.get('content-type','application/octet-stream'),'url':url,'tls_verified':True}
                content_path.write_bytes(content);metadata_path.write_text(json.dumps(metadata))
            self.send_response(metadata['status']);self.send_header('Content-Type',metadata['content_type']);self.send_header('Content-Length',str(len(content)));self.end_headers();self.wfile.write(content)
        except (httpx.HTTPError,ValueError,OSError):
            self.send_error(502,'Public map resource unavailable')

    def log_message(self,*args):pass


if __name__=='__main__':ThreadingHTTPServer(('127.0.0.1',8053),Handler).serve_forever()
