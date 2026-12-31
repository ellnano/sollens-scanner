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
  const usePro = plan === "pro" && Boolean(key);
  const querySuffix = qs.toString() ? `?${qs.toString()}` : "";
  const publicUrl = `https://api.coingecko.com/api/v3/${subPath}${querySuffix}`;
  const primaryUrl = usePro ? `https://pro-api.coingecko.com/api/v3/${subPath}${querySuffix}` : publicUrl;

  const primaryHeaders = { Accept: "application/json", "User-Agent": "SolLens/2.7" };
  if (key) primaryHeaders[usePro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = key;

  try {
    let r = await fetch(primaryUrl, { headers: primaryHeaders });
    let tier = usePro ? "pro" : key ? "demo" : "public";

    // Automatic graceful fallback if Analyst/Pro or Demo key expires (400/401/402/403/429)
    if (key && [400, 401, 402, 403, 429].includes(r.status)) {
      const fb = await fetch(publicUrl, { headers: { Accept: "application/json", "User-Agent": "SolLens/2.7" } });
      if (fb.ok) {
        r = fb;
        tier = "public-fallback";
      }
    }

    const text = await r.text();
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.setHeader("X-Cg-Tier", tier);
    res.setHeader("Content-Type", r.headers.get("content-type") || "application/json");
    return res.status(r.status).send(text);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}
