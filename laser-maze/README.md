# Laser Maze

Joc mixed reality gratuit (WebXR) pentru Meta Quest 3 și alte căști. Jocul e în engleză.

## Cum se joacă
1. Atingi un perete și pui senzorul A, apoi peretele opus pentru B (1,5–10 m, podea liberă între ei).
2. Scanezi mâna pe A → treci printre lasere la B → scanezi → lasere noi → înapoi la A → scanezi = o tură.
3. Nivelul are 3–10 ture. Orice parte a corpului atinge un laser = reiei doar tura curentă.
4. 50 de niveluri, 10 secțiuni de câte 5; fiecare secțiune adaugă un tip nou de laser.

## Fișiere
- `public/main.js` – jocul (senzori, scanare, lasere, corp, meniu, recorduri)
- `public/levels.js` – cele 50 de niveluri și cele 10 tipuri de lasere
- `public/ui.js` – panouri text
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/` – pentru Meta Horizon Store

## Test fără cască
`npx serve public` → http://localhost:3000 → „Test on desktop”.
W A S D mers, trage cu mouse-ul pentru privire, C ghemuit, E ținut = scanare, N = nivelul următor, R = reia.
Sau extensia Meta Immersive Web Emulator în Chrome.

## Publicare
Vercel: importi folderul (nu are nevoie de chei). Apoi Meta Horizon Store cu Bubblewrap, ca la Laws of the Universe:
`bubblewrap init --manifest=https://LINKUL-TAU/manifest.webmanifest --metaquest` → `bubblewrap build` → assetlinks.json în `public/.well-known/` → APK în Developer Dashboard (developers.meta.com/vr).

## Teste
`npm test` verifică toate cele 50 de niveluri.
