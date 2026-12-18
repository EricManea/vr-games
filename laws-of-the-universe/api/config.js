// GET /api/config — gives the game its PUBLIC Supabase settings from Vercel env vars
// (SUPABASE_URL, SUPABASE_ANON_KEY), so no key has to be written in the code.
// Safety: only a Supabase publishable/anon key is ever sent; anything else (e.g. an AI key
// pasted into the wrong field) is refused and never leaves the server.
function publicSupabaseKey(v) {
  const k = String(v || '').trim();
  if (k.startsWith('sb_publishable_')) return k;
  if (k.startsWith('eyJ')) {
    try {
      const payload = JSON.parse(Buffer.from(k.split('.')[1], 'base64').toString('utf8'));
      if (payload.role === 'anon') return k;
    } catch { /* not a valid anon key */ }
  }
  return '';
}

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const key = publicSupabaseKey(process.env.SUPABASE_ANON_KEY);
  res.status(200).json({
    SUPABASE_URL: key ? String(process.env.SUPABASE_URL || '').trim() : '',
    SUPABASE_ANON_KEY: key,
    warning: key || !process.env.SUPABASE_ANON_KEY ? undefined : 'SUPABASE_ANON_KEY is not a Supabase publishable key',
  });
}
