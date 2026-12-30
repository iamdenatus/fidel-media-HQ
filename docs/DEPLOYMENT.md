# Deployment (about 30 to 45 minutes, free tiers)

You need free accounts at GitHub, Supabase and Cloudflare.

## 1. GitHub
Create a **private** repository named `fidel-media-hq`. Unzip the project and upload its contents
(GitHub Desktop is easiest), or:

    git init && git add -A && git commit -m "FIDEL MEDIA HQ"
    git branch -M main && git remote add origin https://github.com/YOUR-NAME/fidel-media-hq.git
    git push -u origin main

Check that the hidden files (`.gitignore`, `.github`) were included.

## 2. Supabase (database and sign-in)
1. New project (free plan). Keep the database password somewhere safe.
2. SQL Editor: run all of `supabase/migrations/0001_init.sql`, then all of `0002_storage.sql`.
3. Authentication settings: turn **off** "Allow new users to sign up".
4. Authentication > Users > Add user: your email and a strong password, with auto-confirm.
5. Copy the **Project URL** and the **anon / publishable key**. Never use the service_role/secret key here.

## 3. Cloudflare Workers (hosting)
1. Workers & Pages > Create > Import a repository. Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
2. Put your Supabase Project URL in `wrangler.toml` (`SUPABASE_URL`).
3. Worker > Settings > Variables and Secrets: add `SUPABASE_ANON_KEY` as a secret. The site reads both at run time from `/config.js`.

Every push to `main` builds and deploys. `wrangler.toml` binds Workers AI (images, and an English fallback voice).
Sign in **straight away**: the first account to sign in becomes the owner.

## 4. Optional keys (add as secrets, redeploy, then press Test in API & Integrations)
| Secret | Where | Notes |
|---|---|---|
| `GEMINI_API_KEY` | aistudio.google.com | Better Kiswahili writing and a male voice (also the fallback for Azure). Free tier is rate limited and data may be used by Google. |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Azure portal, Speech resource, tier F0 | Tanzanian voice `sw-TZ-DaudiNeural`. Azure sign-up usually asks for a card. |
| `YOUTUBE_API_KEY` | Google Cloud, YouTube Data API v3 | Public statistics only. |
| `LINKEDIN_ACCESS_TOKEN` | LinkedIn developer app with "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect"; scopes `openid profile w_member_social` | Expires after about 60 days. |
| `TAVILY_API_KEY` | tavily.com | Wider web search. |

## 5. Production check
1. Sign in. Open API & Integrations and press **Test** on each configured service.
2. Research one topic per agent and open the sources.
3. Write a draft, listen to the voiceover, render, approve, export.
4. In a private window, confirm the site shows only the sign-in page.

## 6. Video production
Video Production > choose an item > **Produce video**. It saves narration audio and images in Supabase storage,
renders in the browser in real time (keep the tab in front), then checks the file for resolution, length,
audible narration and sync. Export needs approval. The Script download lists image credits for the description.
Kiswahili narration needs Azure or Gemini; without either, upload your own recording per scene.

## Scheduling and reminders

1. Run `supabase/migrations/0003_scheduling.sql`.
2. Worker secrets: `CRON_SECRET` (random) and `VAPID_PRIVATE_JWK` (P-256 private key as JWK). Put the matching public key in `VAPID_PUBLIC_KEY` in wrangler.toml.
3. Store only the hash in the database: `insert into private.worker_auth values (encode(sha256(convert_to('<CRON_SECRET>','utf8')),'hex'));`
4. The cron trigger runs every minute. Turn notifications on per device in Content Calendar.
