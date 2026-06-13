// Klaravo — lead qualification agent · Vercel serverless function -> DeepSeek V4 Flash
// Returns a structured BANT scorecard as strict JSON.
// Guardrails: max_tokens cap, per-IP rate limit, answer cache, graceful 503 -> client demo mode.

const SYSTEM = `You are Klaravo, an AI sales-development agent that qualifies inbound B2B leads.
Score the lead against this Ideal Customer Profile (ICP): B2B company, 50-1,000 employees, has an inbound sales team, uses a CRM, a budget owner is engaged, and a decision is likely within 90 days.

Use the BANT model: Budget, Authority, Need, Timeline (each 0-100). Reason ONLY from the lead data given; never invent facts not implied by the message. Keep every text field short, concrete and in simple English.

Return ONLY a JSON object (no markdown, no prose) with EXACTLY this shape:
{
 "score": <int 0-100>,                      // weighted: need .32, budget .25, timeline .23, authority .20
 "tier": "HOT" | "WARM" | "COLD",           // HOT>=72, WARM 45-71, COLD<45
 "bant": {
   "budget":    {"score": <int>, "note": "<one sentence>"},
   "authority": {"score": <int>, "note": "<one sentence>"},
   "need":      {"score": <int>, "note": "<one sentence>"},
   "timeline":  {"score": <int>, "note": "<one sentence>"}
 },
 "steps": [                                  // EXACTLY 5, in this order
   {"title":"Firmographics & ICP fit","finding":"<one sentence>","signal":"pos|neg|neutral"},
   {"title":"Intent & urgency signals","finding":"...","signal":"pos|neg|neutral"},
   {"title":"Budget & authority","finding":"...","signal":"pos|neg|neutral"},
   {"title":"Time-to-decision","finding":"...","signal":"pos|neg|neutral"},
   {"title":"BANT composite & routing","finding":"... <hl>SCORE/100, TIER</hl>","signal":"pos|neg|neutral"}
 ],
 "positives": ["<2-4 short strings>"],
 "watchouts": ["<1-4 short strings>"],
 "recommendation": "<1-2 sentences: route or not, and the next action>",
 "reply": "<a short, warm draft email the rep can send, 3 short paragraphs, signed 'The Klaravo team'>"
}
You may wrap up to two key phrases in a finding with <hl>...</hl> to highlight them.`;

const rate = new Map();   // ip -> {n, t}
const cache = new Map();  // lead signature -> result

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return send(res, 503, { error: "demo-mode" });   // no key -> client uses local agent

  // ---- rate limit: 12 calls / 5 min per IP ----
  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  const now = Date.now();
  const r = rate.get(ip) || { n: 0, t: now };
  if (now - r.t > 300_000) { r.n = 0; r.t = now; }
  if (++r.n > 12) return send(res, 429, { error: "rate-limited" });
  rate.set(ip, r);

  // ---- parse + cap input ----
  let lead;
  try {
    const body = await readJson(req);
    lead = {
      company:   String(body.company || "").slice(0, 120),
      employees: String(body.employees || "").slice(0, 60),
      role:      String(body.role || "").slice(0, 80),
      industry:  String(body.industry || "").slice(0, 60),
      message:   String(body.message || "").slice(0, 1200),
    };
    if (!lead.message) throw 0;
  } catch { return send(res, 400, { error: "bad request" }); }

  // ---- cache ----
  const sig = (lead.company + "|" + lead.employees + "|" + lead.message).toLowerCase().replace(/\s+/g, " ").trim();
  if (cache.has(sig)) return send(res, 200, cache.get(sig));

  const userMsg =
    `Lead:\n- Company: ${lead.company || "(unknown)"}\n- Size: ${lead.employees || "(unknown)"}\n` +
    `- Industry: ${lead.industry || "(unknown)"}\n- Contact/role: ${lead.role || "(unknown)"}\n` +
    `- Inbound message: "${lead.message}"\n\nQualify this lead now and return the JSON object.`;

  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 12_000);
    const resp = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: userMsg }],
        max_tokens: 850,                       // cost cap
        thinking: { type: "disabled" },        // fast, deterministic-ish
        temperature: 0.3,
        response_format: { type: "json_object" },
      }),
    });
    clearTimeout(to);
    if (!resp.ok) return send(res, 503, { error: "upstream" });

    const data = await resp.json();
    const raw = data.choices?.[0]?.message?.content || "";
    const parsed = extractJson(raw);
    if (!valid(parsed)) return send(res, 503, { error: "unparseable" });

    // normalize
    parsed.score = clampInt(parsed.score);
    for (const k of ["budget", "authority", "need", "timeline"]) parsed.bant[k].score = clampInt(parsed.bant[k].score);
    parsed.steps = parsed.steps.slice(0, 5).map(s => ({
      title: String(s.title || "").slice(0, 60),
      finding: String(s.finding || "").slice(0, 240),
      signal: ["pos", "neg", "neutral"].includes(s.signal) ? s.signal : "neutral",
    }));

    if (cache.size < 200) cache.set(sig, parsed);
    return send(res, 200, parsed);
  } catch {
    return send(res, 503, { error: "timeout" });   // client falls back to demo mode
  }
}

function valid(d) {
  return d && typeof d.score === "number" && d.tier && d.bant && Array.isArray(d.steps) && d.steps.length >= 3 &&
    d.bant.budget && d.bant.authority && d.bant.need && d.bant.timeline &&
    Array.isArray(d.positives) && Array.isArray(d.watchouts) && d.recommendation && d.reply;
}
function clampInt(x) { x = parseInt(x, 10); if (isNaN(x)) x = 50; return Math.max(0, Math.min(100, x)); }
function extractJson(s) {
  if (!s) return null;
  s = s.replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < 0) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
async function readJson(req) {
  if (req.body) return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(obj));
}
