"""Local interactive demo server for NightOwl Chrome Extension.
Serves the project root on http://127.0.0.1:8765 without modifying extension files.
Only injects /demo/iframe-bridge.js when /popup/popup.html?demo=1 or /options/options.html?demo=1 is requested.
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import os
import sys

ROOT = Path(__file__).resolve().parent.parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765


class NightOwlDemoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        if parsed.path in ("/", "/demo"):
            self.send_response(302)
            self.send_header("Location", "/demo/index.html")
            self.end_headers()
            return

        if qs.get("demo") == ["1"] and parsed.path in ("/popup/popup.html", "/options/options.html"):
            target = ROOT / parsed.path.lstrip("/")
            if target.is_file():
                html = target.read_text(encoding="utf-8")
                inject = '<script src="/demo/iframe-bridge.js"></script>\n</head>'
                html = html.replace("</head>", inject, 1)
                data = html.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

        super().do_GET()

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    os.chdir(ROOT)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), NightOwlDemoHandler)
    print(f"NightOwl interactive demo running at http://127.0.0.1:{PORT}/demo/index.html", flush=True)
    server.serve_forever()
