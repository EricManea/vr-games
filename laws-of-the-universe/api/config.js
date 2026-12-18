// GET /api/config — gives the game its PUBLIC Supabase settings from Vercel env vars
// (SUPABASE_URL, SUPABASE_ANON_KEY), so no key has to be written in the code.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
  });
}
