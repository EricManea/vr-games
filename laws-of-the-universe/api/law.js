// Vercel serverless function: POST /api/law  { text, laws }
// Turns a free-text law into an enforceable law using a free OpenAI-compatible AI (Groq by default).
// The API key lives ONLY in Vercel env vars (LLM_API_KEY), never in the game.
import {
  sanitizeLaw, findConflict, isFrozen, targetsButton, isOffensive, keywordParse, judgePrompt,
} from '../public/laws.js';

const BASE_URL = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';
const MODEL = process.env.LLM_MODEL || 'llama-3.3-70b-versatile';

let lastAiError = '';
async function askAI(text, laws) {
  const key = (process.env.LLM_API_KEY || '').trim();
  if (!key) { lastAiError = 'no LLM_API_KEY'; return null; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: judgePrompt(laws) },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!r.ok) {
      // e.g. 401 = wrong key, 429 = free limit reached -> keyword backup
      const err = await r.json().catch(() => ({}));
      lastAiError = `AI status ${r.status}: ${String(err?.error?.message || '').slice(0, 120)}`;
      console.log(lastAiError);
      return null;
    }
    const data = await r.json();
    const content = data?.choices?.[0]?.message?.content;
    return content ? JSON.parse(content) : null;
  } catch (e) {
    lastAiError = `AI request failed: ${String(e).slice(0, 80)}`;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, reason: 'POST only' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const text = String(body?.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const laws = Array.isArray(body?.laws) ? body.laws.slice(0, 40).map((l) => sanitizeLaw(l, l?.text)).filter(Boolean) : [];

  if (text.length < 3) return res.status(200).json({ ok: false, reason: 'The law is too short.' });
  if (isFrozen(laws)) return res.status(200).json({ ok: false, reason: 'Laws are frozen. No new law can exist.' });
  if (isOffensive(text)) return res.status(200).json({ ok: false, reason: 'The universe refuses that law.' });
  if (targetsButton(text)) return res.status(200).json({ ok: false, reason: 'No law can touch the GIVE UP button.' });

  const ai = await askAI(text, laws);
  let law;
  let source = 'ai';
  if (ai && ai.ok === false) {
    return res.status(200).json({ ok: false, reason: String(ai.reason || 'The universe refuses.').slice(0, 80) });
  }
  if (ai && ai.ok) law = sanitizeLaw(ai, text);
  if (!law) { law = keywordParse(text); source = 'keywords'; }
  const note = source === 'keywords' ? lastAiError : undefined;

  const conflict = findConflict(law, laws);
  if (conflict) {
    const n = laws.indexOf(conflict) + 1;
    return res.status(200).json({ ok: false, reason: `The universe refuses: contradicts LAW #${n}.` });
  }
  return res.status(200).json({ ok: true, law, source, note });
}
