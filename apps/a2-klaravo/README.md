# A2 — Klaravo (AI Lead Qualification Agent)

A live demo of an **AI agent with visible reasoning**. Paste an inbound lead (or pick one
from the seeded inbox) and watch the agent **plan → execute steps → return a scored result**:
a BANT scorecard, a HOT/WARM/COLD tier, the reasons behind the score, a recommended next
move, and a draft reply.

Klaravo is a **fictional brand** — a concept build by Lirevon for demonstration. Every
company in the inbox is invented and the data is sample data.

## How it works

| Mode | When | Behaviour |
|------|------|-----------|
| **Live AI** | `DEEPSEEK_API_KEY` set on Vercel | `POST /api/qualify` → DeepSeek V4 Flash returns a structured JSON scorecard. |
| **Demo mode** | no key / error / timeout | A local heuristic agent reasons over the lead text and scores it. The plan→execute→score animation is identical. |

The app is fully functional with **no key** — demo mode runs real keyword logic, so even a
pasted custom lead gets a sensible, responsive score.

## Guardrails (in `api/qualify.mjs`)
- `max_tokens` cap (850) and low temperature for stable structured output
- per-IP rate limit (12 / 5 min) and an in-memory result cache
- strict JSON parse + schema validation; any failure returns `503` so the client falls back to demo mode
- no secret in the client bundle — the key lives only in the Vercel environment

## Deploy (Vercel)
- **Root directory:** `apps/a2-klaravo`
- Static `index.html` is served at `/`; `api/qualify.mjs` becomes the `/api/qualify` function automatically.
- Set `DEEPSEEK_API_KEY` in the Vercel project's Environment Variables to enable live mode.

## Stack
Vanilla HTML/CSS/JS single file · Vercel serverless function · DeepSeek V4 Flash.
