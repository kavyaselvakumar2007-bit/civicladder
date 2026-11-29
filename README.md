# CivicLadder

Voice-first civic complaint registration and tracking for Chennai, India.
Built for the Scaler x Flow "Build for Bharat" hackathon.

Residents speak a complaint about **potholes, garbage accumulation, or
non-functioning streetlights**. The app extracts the category and location,
registers the complaint with a unique ID (CL-1001 onwards), tracks a resolution
deadline, escalates overdue complaints through a simulated 4-level officer
hierarchy (the "Officer Ladder"), and answers status questions by voice.

No login, no registration, no paid APIs, no API keys, no real government
integration. This is a hackathon prototype.

## How to run

### In Bolt / locally

```bash
npm install
npm run dev      # Express API on :3000, Vite dev server with /api proxy
```

For production:

```bash
npm run build    # Vite build -> dist/
npm start        # Express serves the API and dist/ on one port (PORT, default 3000)
```

### Docker

```bash
docker compose up    # service on localhost:3000, database persisted in ./data
```

## Browser requirement

Voice input uses the browser Web Speech API, which requires **Chrome or Edge**
and microphone permission. Firefox/Safari users get a friendly banner and the
typed-input fallback, which uses the exact same pipeline.

## Demo script

1. Open the app in Chrome, tap the large microphone, and say:
   "There is a large pothole on Anna Nagar 5th Street in Chennai".
2. The confirm card shows POTHOLE / Anna Nagar 5th Street / Chennai / High.
   Correct anything, then press "Confirm and register".
3. The app speaks your complaint ID (e.g. C L 1001) and shows the Officer
   Ladder with the deadline.
4. Open "Demo controls" and press "+1 day" — a HIGH complaint escalates from
   Level 1 (Junction Engineer) to Level 2 (Assistant Engineer) with a logged
   timestamp. "+7 days" walks it up to Level 4 (Zonal Officer) step by step.
5. Tap the mic again and say "What is the status of my complaint?" — the app
   speaks and shows the current level and deadline.
6. "Simulate officer resolves" (via an ID's status view or the demo panel)
   marks a complaint RESOLVED and stops escalation. "Reset demo" sets the
   simulated clock back to real time.

## Architecture (bilingual-ready)

- Frontend: React + Vite, all user-facing text from `src/i18n/en.json` and
  `src/i18n/ta.json` (Tamil placeholder — Phase 2). Every API request carries
  `lang`.
- Voice: one module, `src/voice/voiceAdapter.js`, maps `en` -> `en-IN` and
  `ta` -> `ta-IN`.
- Backend: Node.js + Express. All storage in `server/db.js` (sql.js /
  WebAssembly SQLite, persisted to `DB_PATH`). Extraction is rule-based and
  language-agnostic: `server/nlp/extract.js` loads per-language packs from
  `server/nlp/packs/` (`en.js` full, `ta.js` stub).
- Escalation: `server/escalation.js` runs on every read endpoint and every
  30 seconds, driven by a simulated clock (clock offset stored in the
  `settings` table).

## Limitations

- Hackathon prototype: no auth, no real government integration, no SMS.
- Voice recognition quality depends on the browser and microphone.
- Extraction is keyword-based; unusual phrasings may need correction in the
  confirm card (by design — the user always confirms).
- Tamil is a visible-but-disabled placeholder in Phase 1.


## Testing

```bash
npm run build && npm start          # terminal 1 (http://localhost:3000)
npm run test:nlp                    # extractor unit tests (22 cases, incl. "Part hole in Anna Nagar")
npm run smoke                       # end-to-end API test: register, unique IDs, status, escalation, 404s
```

## Deployment (important)

CivicLadder is a **Node/Express server** (API + SQLite + the built frontend on one port).
It must run on a host that runs Node or Docker (Render, Railway, Fly.io, a VPS, or your laptop via
`docker compose up`). **Static hosts such as Netlify "drag and drop" or GitHub Pages cannot run the
backend**: they answer `/api/*` with `index.html`, so registration cannot work there. If the backend is
unreachable, the app now shows a "Can't reach the CivicLadder server" banner instead of failing silently.

Free hosts with ephemeral disks reset the SQLite file on redeploy; for the demo video use
`docker compose up` locally, where `./data` is a persistent volume.
