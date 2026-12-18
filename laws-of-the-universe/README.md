# Laws of the Universe

Joc VR gratuit (WebXR) pentru Meta Quest 3 și alte căști. Jocul e în engleză.

## Fișiere
- `public/index.html` – pagina de start (nume, Enter VR, test pe desktop)
- `public/main.js` – jocul (lume, mâini/controlere, tastatura 3D, buton GIVE UP, runde)
- `public/laws.js` – tipurile de legi și cum sunt aplicate
- `public/net.js` – online (Supabase) sau offline cu 4 boți
- `public/config.js` – AICI pui adresa și cheia publică Supabase
- `api/law.js` – serverul Vercel care trimite legea la AI (Groq)
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` – pentru Meta Horizon Store

## Test rapid pe calculator
Fără chei în `config.js`, jocul pornește offline cu 4 boți.
`npx serve public` → deschizi http://localhost:3000 → „Play on desktop”.
Taste: W A S D mers, mouse (ține apăsat) privire, Q/E rotire, Space săritură, G ținut 1 s = GIVE UP.

## Publicare
1. Supabase: proiect nou → Project Settings → API → copiezi URL și anon key în `public/config.js`.
2. Groq: creezi o cheie pe console.groq.com.
3. Vercel: importi folderul ca proiect, apoi Settings → Environment Variables → `LLM_API_KEY` = cheia Groq. (Opțional: `LLM_MODEL`, `LLM_BASE_URL` pentru alt AI compatibil OpenAI.)
4. Test pe Quest 3: deschizi linkul Vercel în browserul căștii → Enter VR.
5. Meta Horizon Store: Bubblewrap varianta Meta
   `bubblewrap init --manifest=https://LINKUL-TAU/manifest.webmanifest --metaquest`, apoi `bubblewrap build`.
   `bubblewrap fingerprint add <sha256>` → pui `assetlinks.json` în `public/.well-known/` → republici.
   Pe developers.meta.com/vr → Developer Dashboard → aplicație nouă Meta Horizon Store → urci APK-ul, preț 0.

## Teste
`npm test` verifică legile și serverul de legi (fără cheie AI).
