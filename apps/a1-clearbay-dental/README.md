# Clearbay Dental Studio — AI Support Chatbot (A1)

Fictional dental clinic in Tacoma, WA with an embedded AI assistant:
suggested questions, service/price/insurance answers, an in-chat booking flow,
and lead capture. Falls back to scripted demo mode when no AI key is present.

- `site/` — static site (deployed as-is)
- `functions/chat.mjs` — Netlify Function → DeepSeek V4 Flash (max-token cap,
  per-IP rate limit, answer cache)

Set `DEEPSEEK_API_KEY` in Netlify env vars for live AI mode.

Concept build by Lirevon — fictional brand for demonstration.
