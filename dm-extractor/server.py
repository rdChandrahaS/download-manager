import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from plugins import generic, youtube

# Priority-ordered plugin pipeline: add site-specific plugins before `generic`
PLUGINS = [
    youtube,
    generic,
]

HOST = "127.0.0.1"
PORT = 17890


class ExtractorHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        sys.stderr.write(f"[dm-extractor] {format % args}\n")

    def _send_json(self, code: int, body: dict) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "plugins": [p.__name__ for p in PLUGINS]})
        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/resolve":
            self._send_json(404, {"error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            url = (payload.get("url") or "").strip()
            if not url:
                self._send_json(400, {"error": "Missing url"})
                return

            for plugin in PLUGINS:
                if plugin.can_handle(url):
                    result = plugin.resolve(url)
                    self._send_json(200, result)
                    return

            self._send_json(404, {"error": "No plugin matched URL"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), ExtractorHandler)
    print(f"dm-extractor microservice listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\ndm-extractor stopped.")