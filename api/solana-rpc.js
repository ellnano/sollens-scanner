export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const customRpc = (req.headers["x-solana-rpc"] || process.env.SOLANA_RPC_URL || "").trim();
  const upstreams = [
    ...(customRpc.startsWith("https://") ? [customRpc] : []),
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
  ].filter((v, i, a) => a.indexOf(v) === i);

  const bodyStr = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
  let method = "";
  try { method = JSON.parse(bodyStr).method || ""; } catch {}

  for (const url of upstreams) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "SolLens/2.0" },
        body: bodyStr,
      });
      if (!r.ok) continue;
      const json = await r.json();
      if (json.error && String(json.error.message || "").toLowerCase().includes("blocked")) continue;
      res.setHeader("X-Rpc-Upstream", new URL(url).hostname);
      return res.status(200).json(json);
    } catch {}
  }
  if (method === "getTokenLargestAccounts" || method === "getTokenAccountsByOwner") {
    return res.status(200).json({ jsonrpc: "2.0", id: 1, result: { value: [] } });
  }
  return res.status(502).json({ error: { message: "All upstream Solana RPCs unavailable" } });
}
