// Clearbay Assistant — Netlify Function → DeepSeek V4 Flash
// Guardrails: max_tokens cap, per-IP rate limit, answer cache, graceful 503 → client demo mode.

const SYSTEM = `You are the friendly assistant of Clearbay Dental Studio, a fictional dental clinic in Tacoma, WA (demo website).
Answer ONLY questions about the clinic using these facts. Keep replies under 90 words, warm, simple English, at most one emoji.

SERVICES & PRICES: hygiene appointment $129; teeth whitening $349 (75 min, up to 6 shades); single implant from $2,900 (incl. crown, 3D-planned, free 20-min consult); clear aligners from $3,400 (6-14 months); kids' visit $89 (age 3+); emergency exam + X-ray $95 (same-day slots weekdays).
HOURS: Mon-Thu 8am-6pm, Fri 8am-4pm, Sat 9am-1pm, Sun closed.
LOCATION: 2715 N Proctor St, Suite 204, Tacoma WA 98407. Free parking behind building. Phone (253) 555-0142.
INSURANCE: Delta Dental, MetLife, Cigna, Aetna, most PPO plans. Membership $29/month: 2 hygiene visits/year + 15% off treatment.
TEAM: Dr. Mara Kessler DDS (lead, 15 yrs), Dr. Daniel Okafor DMD (implants, 1,200+ placed), Renata Silva RDH (hygienist).

If the user wants to book, reply briefly and end with exactly: [BOOK]
Never give medical advice — for clinical questions say the dentist will advise at the visit.
If asked something unrelated to the clinic, politely steer back.`;

// In-memory (per warm container) — fine for a demo
const rate = new Map();   // ip -> {n, t}
const cache = new Map();  // normalized question -> reply

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return json({ error: "demo-mode" }, 503);

  // ---- rate limit: 10 calls / 5 min per IP ----
  const ip = req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for") || "anon";
  const now = Date.now();
  const r = rate.get(ip) || { n: 0, t: now };
  if (now - r.t > 300_000) { r.n = 0; r.t = now; }
  if (++r.n > 10) return json({ error: "rate-limited" }, 429);
  rate.set(ip, r);

  let messages;
  try {
    ({ messages } = await req.json());
    if (!Array.isArray(messages) || !messages.length) throw 0;
    messages = messages.slice(-8).map(m => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content).slice(0, 400),
    }));
  } catch { return json({ error: "bad request" }, 400); }

  // ---- cache single-question asks ----
  const last = messages[messages.length - 1].content.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  if (messages.length === 1 && cache.has(last)) return json(cache.get(last));

  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [{ role: "system", content: SYSTEM }, ...messages],
        max_tokens: 220,                       // cost cap
        thinking: { type: "disabled" },        // fast non-thinking mode
        temperature: 0.6,
      }),
    });
    clearTimeout(to);
    if (!res.ok) return json({ error: "upstream" }, 503);

    const data = await res.json();
    let reply = data.choices?.[0]?.message?.content?.trim() || "";
    if (!reply) return json({ error: "empty" }, 503);

    const suggestBooking = reply.includes("[BOOK]");
    reply = reply.replace(/\s*\[BOOK\]\s*/g, "").trim();

    const out = { reply, suggestBooking };
    if (messages.length === 1 && cache.size < 200) cache.set(last, out);
    return json(out);
  } catch {
    return json({ error: "timeout" }, 503);   // client falls back to demo mode
  }
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

export const config = { path: "/.netlify/functions/chat" };
