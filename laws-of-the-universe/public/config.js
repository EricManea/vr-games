// Fill these in from Supabase: Project Settings -> API.
// They are PUBLIC keys (safe to be in the game). Leave as is to test offline with bots.
// NEVER put the Groq / AI key here — it goes only in Vercel -> Settings -> Environment Variables (LLM_API_KEY).
export const CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-PUBLIC-KEY',
  ROOM: 'laws-of-the-universe-room-1',
};
