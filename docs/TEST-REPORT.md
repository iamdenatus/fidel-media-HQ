# Test report, 25 December 2026

## Passed
- Type check and production build.
- 11 unit tests: claim audit, quality gate, subtitles, schedule, address filtering, AI and voice adapters (mocked).
- 24 browser checks on the real UI, real SQL migration and PostgREST: sign-in, research, drafting, approval,
  voice upload, video render and export (1080x1920 WebM with audio), media upload, downloads, scheduling,
  publishing records, calendar, analytics, knowledge separation, backup, phone layout, outsider blocked.
- 9 database and API security checks.
- Under Cloudflare's local runtime (without the AI binding): health, config, page routing, 401 on the API.

## Test stand-ins
Supabase Auth and Storage were replaced by a local stub, and research providers returned fixtures,
because the build environment could not reach them.

## NOT yet tested (needs your accounts or live internet)
- Deployment to Cloudflare Pages; real Supabase Auth and Storage policies (`0002_storage.sql`).
- Live search: Wikipedia, Crossref, Hacker News, GitHub, App Store, NASA, Tavily.
- Live AI (Gemini, Workers AI), including the quality of the Kiswahili.
- Live voice (Azure Daudi, Gemini). No real voiceover has been heard.
- LinkedIn posting and YouTube statistics.
- The CSP header against your Supabase project; video rendering outside Chromium.

## Known limits
- No timed auto-posting. Instagram and YouTube uploads are manual.
- Video rendering is real time in the browser; transitions are simple.
- Quality scores are rule-based, not fact checking.
