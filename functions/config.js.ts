// Served at /config.js: only the two public Supabase values ever reach the browser.
import type { Env } from '../server/env';

export const onRequest = ({ env }: { env: Env }) =>
  new Response(`window.FMHQ_CONFIG=${JSON.stringify({ url: env.SUPABASE_URL ?? '', anonKey: env.SUPABASE_ANON_KEY ?? '' }).replace(/</g, '\\u003c')};`,
    { headers: { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' } });
