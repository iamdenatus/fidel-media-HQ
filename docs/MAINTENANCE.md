# Running it

**Daily flow:** Research > Write draft > check claims against sources > edit > Video & images > Approve > Publishing Centre.

- **Publishing** is always your click. "Scheduled" is a plan shown on the calendar; nothing posts on a timer.
- **Video** renders in your browser in real time. Use desktop Chrome or Edge and keep the tab in front.
  If the export is `.webm`, convert with `scripts/to-mp4.sh` where a platform needs MP4.
- **Voice:** use one provider consistently so the presenter sounds the same.
- **Corrections:** record them on the content item, and edit or comment on the live post yourself.
- **Backup:** Settings > Export backup, weekly. Media files are in Supabase Storage; download them separately.
- **Free limits:** Supabase pauses inactive free projects (restore from its dashboard) and storage is limited,
  so delete old video assets. Workers AI resets daily. Check current limits on each provider's pricing page.
- **Models change:** if AI or voice tests fail with "model not found", set `GEMINI_MODEL`,
  `GEMINI_TTS_MODEL` or `WORKERS_AI_MODEL` to a current model. No code change needed.
- **Add a teammate:** create the user in Supabase, then in SQL:
  `insert into members(user_id,email,role) select id,email,'editor' from auth.users where email='them@example.com';`
  Editors can draft; only admins approve.
- **Add a provider:** text AI in `server/ai.ts`, voice in `server/voice.ts`, search in `server/research.ts`,
  then list it in `integrationStatus` (`server/router.ts`).

**Local development:** `npm install`, copy `.dev.vars.example` to `.dev.vars`, `npm run pages:dev`.
(Workers AI locally needs `npx wrangler login`.)
