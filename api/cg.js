export default async function handler(req, res) {
  const rawPath = req.query.path;
  const subPath = Array.isArray(rawPath) ? rawPath.join("/") : (rawPath || "");
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === "path") continue;
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
    else if (v !== undefined) qs.append(k, String(v));
  }
  const userKey = (req.headers["x-cg-key"] || "").trim();
  const key = userKey || (process.env.COINGECKO_API_KEY || "").trim();
  const plan = (userKey ? (req.headers["x-cg-plan"] || "demo") : (process.env.COINGECKO_PLAN || "demo")).trim();
  const base = plan === "pro" && key ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const url = `${base}/${subPath}${qs.toString() ? `?${qs.toString()}` : ""}`;

  const headers = { Accept: "application/json", "User-Agent": "SolLens/2.0" };
  if (key) headers[plan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = key;

  try {
    const r = await fetch(url, { headers });
    const text = await r.text();
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.setHeader("X-Cg-Tier", plan === "pro" && key ? "pro" : key ? "demo" : "public");
    res.setHeader("Content-Type", r.headers.get("content-type") || "application/json");
    return res.status(r.status).send(text);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}
