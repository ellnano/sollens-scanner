import http.server, json, os, socketserver, time, urllib.request, urllib.error

PORT = 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
RPC_UPSTREAMS = [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
]
CG_CACHE = {}  # url -> (timestamp, body_bytes, content_type)
CG_TTL = 90


class SolLensHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass  # keep daemon log clean

    def _send_json(self, code, data_bytes, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data_bytes)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data_bytes)

    def do_POST(self):
        if self.path != "/api/solana-rpc":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        custom_rpc = self.headers.get("X-Solana-Rpc", "").strip()
        urls = ([custom_rpc] if custom_rpc.startswith("https://") else []) + [
            u for u in RPC_UPSTREAMS if u != custom_rpc
        ]
        last_err = b'{"error":{"message":"All upstream RPCs failed"}}'
        for url in urls:
            try:
                req = urllib.request.Request(
                    url,
                    data=body,
                    headers={
                        "Content-Type": "application/json",
                        "User-Agent": "SolLens/1.0",
                    },
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=10) as resp:
                    raw = resp.read()
                    parsed = json.loads(raw)
                    if "error" in parsed and "blocked" in str(parsed["error"]).lower():
                        last_err = raw
                        continue
                    # Attach upstream hostname header for UI transparency
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("X-Rpc-Upstream", urllib.parse.urlparse(url).hostname or "solana-rpc")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
            except Exception as e:
                last_err = json.dumps({"error": {"message": str(e)}}).encode()
        # Graceful empty result for heavy methods (like getTokenLargestAccounts) blocked on free public RPC tiers
        try:
            req_obj = json.loads(body)
            if req_obj.get("method") in ("getTokenLargestAccounts", "getTokenAccountsByOwner"):
                self._send_json(200, b'{"jsonrpc":"2.0","id":1,"result":{"value":[]}}')
                return
        except Exception:
            pass
        self._send_json(502, last_err)

    def do_GET(self):
        if self.path.startswith("/api/cg/"):
            rest = self.path[len("/api/cg"):]
            plan = self.headers.get("X-Cg-Plan", "demo")
            key = self.headers.get("X-Cg-Key", "").strip()
            base = "https://pro-api.coingecko.com/api/v3" if (plan == "pro" and key) else "https://api.coingecko.com/api/v3"
            url = base + rest
            now = time.time()
            cached = CG_CACHE.get(url)
            if cached and (now - cached[0]) < CG_TTL:
                self._send_json(200, cached[1], cached[2])
                return
            hdrs = {"Accept": "application/json", "User-Agent": "SolLens/1.0"}
            if key:
                hdrs["x-cg-pro-api-key" if plan == "pro" else "x-cg-demo-api-key"] = key
            try:
                req = urllib.request.Request(url, headers=hdrs, method="GET")
                with urllib.request.urlopen(req, timeout=10) as resp:
                    raw = resp.read()
                    ctype = resp.headers.get("Content-Type", "application/json")
                    CG_CACHE[url] = (now, raw, ctype)
                    self._send_json(200, raw, ctype)
            except urllib.error.HTTPError as e:
                # If rate-limited and we have stale cache, serve stale cache cleanly
                if cached:
                    self._send_json(200, cached[1], cached[2])
                else:
                    self._send_json(e.code, json.dumps({"error": f"CoinGecko HTTP {e.code}"}).encode())
            except Exception as e:
                self._send_json(502, json.dumps({"error": str(e)}).encode())
            return
        super().do_GET()


if __name__ == "__main__":
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), SolLensHandler) as httpd:
        print(f"SolLens server running at http://127.0.0.1:{PORT}", flush=True)
        httpd.serve_forever()
