// Vercel serverless function: POST /api/law  { text, laws }
// Turns a free-text law into an enforceable law using a free OpenAI-compatible AI (Groq by default).
// The API key lives ONLY in Vercel env vars (LLM_API_KEY), never in the game.
import {
  sanitizeLaw, findConflict, isFrozen, targetsButton, isOffensive, keywordParse, judgePrompt,
} from '../public/laws.js';

const BASE_URL = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';
// Free models change over time: the first one that works is remembered.
const MODELS = (process.env.LLM_MODEL ? [process.env.LLM_MODEL] : [])
  .concat(['openai/gpt-oss-20b', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct']);
let workingModel = null;
let lastAiError = '';

function extractJson(content) {
  if (!content) return null;
  try { return JSON.parse(content); } catch { /* try to find the JSON inside */ }
  const m = String(content).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function callModel(key, model, text, laws, jsonMode) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const body = {
      model,
      temperature: 0.2,
      max_tokens: 700,
      messages: [
        { role: 'system', content: judgePrompt(laws) },
        { role: 'user', content: text },
      ],
    };
    if (jsonMode) body.response_format = { type: 'json_object' };
    if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
    const r = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      return { status: r.status, error: String(err?.error?.message || '').slice(0, 120) };
    }
    const data = await r.json();
    return { status: 200, json: extractJson(data?.choices?.[0]?.message?.content) };
  } catch (e) {
    return { status: 0, error: String(e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

async function askAI(text, laws) {
  const key = (process.env.LLM_API_KEY || '').trim();
  if (!key) { lastAiError = 'no LLM_API_KEY'; return null; }
  const list = workingModel ? [workingModel, ...MODELS.filter((m) => m !== workingModel)] : MODELS;
  for (const model of list) {
    let res = await callModel(key, model, text, laws, true);
    if (res.status === 400) res = await callModel(key, model, text, laws, false); // no JSON mode
    if (res.status === 200 && res.json) { workingModel = model; lastAiError = ''; return res.json; }
    lastAiError = `${model}: AI status ${res.status} ${res.error || 'no JSON'}`;
    console.log(lastAiError);
    if (res.status === 401 || res.status === 429) return null; // wrong key or free limit: stop
  }
  return null;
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
