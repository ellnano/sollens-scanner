import http.server, json, os, socketserver, time, urllib.request, urllib.error, urllib.parse

PORT = 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
RPC_UPSTREAMS = [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
    "https://api.mainnet.solana.com",
]
CACHE = {}  # url -> (timestamp, body_bytes, content_type)
TTL = 75


def load_dotenv():
    env_path = os.path.join(ROOT, ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


load_dotenv()


class SolLensHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def _send_bytes(self, code, data_bytes, ctype="application/json", extra_headers=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data_bytes)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data_bytes)

    def _proxy_cached_get(self, url, hdrs, tier="public", fallback_url=None):
        now = time.time()
        cached = CACHE.get(url)
        if cached and (now - cached[0]) < TTL:
            self._send_bytes(200, cached[1], cached[2], {"X-Cg-Tier": tier})
            return
        try:
            req = urllib.request.Request(url, headers=hdrs, method="GET")
            with urllib.request.urlopen(req, timeout=10) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "application/json")
                CACHE[url] = (now, raw, ctype)
                self._send_bytes(200, raw, ctype, {"X-Cg-Tier": tier})
        except urllib.error.HTTPError as e:
            if fallback_url and e.code in (400, 401, 402, 403, 429):
                try:
                    fb_req = urllib.request.Request(
                        fallback_url,
                        headers={"Accept": "application/json", "User-Agent": "SolLens/2.7"},
                        method="GET",
                    )
                    with urllib.request.urlopen(fb_req, timeout=10) as resp:
                        raw = resp.read()
                        ctype = resp.headers.get("Content-Type", "application/json")
                        CACHE[fallback_url] = (now, raw, ctype)
                        self._send_bytes(200, raw, ctype, {"X-Cg-Tier": "public-fallback"})
                        return
                except Exception:
                    pass
            if cached:
                self._send_bytes(200, cached[1], cached[2], {"X-Cg-Tier": tier})
            else:
                self._send_bytes(e.code, json.dumps({"error": f"Upstream HTTP {e.code}"}).encode())
        except Exception as e:
            if cached:
                self._send_bytes(200, cached[1], cached[2], {"X-Cg-Tier": tier})
            else:
                self._send_bytes(502, json.dumps({"error": str(e)}).encode())

    def do_POST(self):
        if self.path != "/api/solana-rpc":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        custom_rpc = (self.headers.get("X-Solana-Rpc") or os.environ.get("SOLANA_RPC_URL") or "").strip()
        urls = ([custom_rpc] if custom_rpc.startswith("https://") else []) + [
            u for u in RPC_UPSTREAMS if u != custom_rpc
        ]
        last_err = b'{"error":{"message":"All upstream RPCs failed"}}'
        for url in urls:
            try:
                is_publicnode = "publicnode.com" in url
                hdrs = (
                    {
                        "Content-Type": "application/json",
                        "User-Agent": "Mozilla/5.0 (compatible; SolLens/2.6)",
                        "Origin": "https://sollens-scanner.vercel.app",
                    }
                    if is_publicnode
                    else {
                        "Content-Type": "application/json",
                        "User-Agent": "SolLens/2.6",
                    }
                )
                req = urllib.request.Request(
                    url,
                    data=body,
                    headers=hdrs,
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=10) as resp:
                    raw = resp.read()
                    parsed = json.loads(raw)
                    if "error" in parsed:
                        err_obj = parsed.get("error") or {}
                        if isinstance(err_obj, dict) and err_obj.get("code") == -32602:
                            self._send_bytes(
                                200, raw, "application/json",
                                {"X-Rpc-Upstream": urllib.parse.urlparse(url).hostname or "solana-rpc"},
                            )
                            return
                        last_err = raw
                        continue
                    self._send_bytes(
                        200, raw, "application/json",
                        {"X-Rpc-Upstream": urllib.parse.urlparse(url).hostname or "solana-rpc"},
                    )
                    return
            except Exception as e:
                last_err = json.dumps({"error": {"message": str(e)}}).encode()

        try:
            req_obj = json.loads(body)
            if req_obj.get("method") in ("getTokenLargestAccounts", "getTokenAccountsByOwner"):
                self._send_bytes(200, b'{"jsonrpc":"2.0","id":1,"result":{"value":[]}}')
                return
        except Exception:
            pass
        self._send_bytes(502, last_err)

    def do_GET(self):
        user_key = (self.headers.get("X-Cg-Key") or "").strip()
        key = user_key or (os.environ.get("COINGECKO_API_KEY") or "").strip()
        plan = ((self.headers.get("X-Cg-Plan") or "demo") if user_key else (os.environ.get("COINGECKO_PLAN") or "demo")).strip()

        if self.path.startswith("/api/cg/"):
            rest = self.path[len("/api/cg"):]
            use_pro = plan == "pro" and bool(key)
            public_url = "https://api.coingecko.com/api/v3" + rest
            base = "https://pro-api.coingecko.com/api/v3" if use_pro else "https://api.coingecko.com/api/v3"
            hdrs = {"Accept": "application/json", "User-Agent": "SolLens/2.7"}
            if key:
                hdrs["x-cg-pro-api-key" if use_pro else "x-cg-demo-api-key"] = key
            self._proxy_cached_get(
                base + rest,
                hdrs,
                "pro" if use_pro else ("demo" if key else "public"),
                fallback_url=public_url if key else None,
            )
            return

        if self.path.startswith("/api/onchain/"):
            rest = self.path[len("/api/onchain"):]
            use_pro = plan == "pro" and bool(key)
            public_url = "https://api.geckoterminal.com/api/v2" + rest
            base = "https://pro-api.coingecko.com/api/v3/onchain" if use_pro else "https://api.geckoterminal.com/api/v2"
            hdrs = {"Accept": "application/json", "User-Agent": "SolLens/2.7"}
            if use_pro:
                hdrs["x-cg-pro-api-key"] = key
            self._proxy_cached_get(
                base + rest,
                hdrs,
                "pro" if use_pro else "public",
                fallback_url=public_url if use_pro else None,
            )
            return

        super().do_GET()


if __name__ == "__main__":
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), SolLensHandler) as httpd:
        print(f"SolLens v2 server running at http://127.0.0.1:{PORT}", flush=True)
        httpd.serve_forever()
