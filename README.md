# FIDEL MEDIA HQ

A private, Kiswahili-first media desk with two independent agents: **Tech Apps Intelligence** and **Spatial Technology Intelligence**. Faceless video only.

- Application investigations: [docs/INVESTIGATIONS.md](docs/INVESTIGATIONS.md)
- Deploy: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- Run and maintain: [docs/MAINTENANCE.md](docs/MAINTENANCE.md)
- What has and has not been tested: [docs/TEST-REPORT.md](docs/TEST-REPORT.md)

```
src/        React + TypeScript + Tailwind dashboard, browser video renderer
functions/  Cloudflare Pages Functions entry points
server/     research, AI, voice, publishing (all secrets stay here)
runner/     investigates real apps and records evidence
shared/     agents, claim audit, quality checks, subtitles, schedule
supabase/   schema, row level security, approval rules
tests/      unit, browser and security tests Updated
```

## Evidence checks on scripts

Each scene cites evidence ids. A draft written by AI cannot be approved until its fact check has run, and it stays blocked while a claim (price, offline use, sync, device, speed, security, a settings location) has no support in the cited evidence. The rules and the second AI pass can both miss things: read every script against the evidence before approving. Drafts written before this change are not checked until you press **Check facts**.

## Voice limits

Gemini's free voice allowance is small and resets at midnight Pacific time. The app says which limit was reached, keeps the audio already made, and does not retry a used-up daily limit. A picture that cannot be made is reported and replaced by a plain text card.

Browser tests: `PRODUCE=1 bash tests/stack/start.sh && python3 tests/e2e_production.py evidence.zip`.
