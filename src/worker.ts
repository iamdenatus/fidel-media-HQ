import { handle } from '../server/router';
import { selftest } from '../server/selftest';
import { tick } from '../server/tick';
import type { Env } from '../server/env';

export default {
  async scheduled(c: { scheduledTime: number }, env: any) {
    await tick(env, c.scheduledTime).catch(e => console.error('tick', e.message));
    if (env.SELFTEST) await selftest(env, c.scheduledTime);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handle(request, env);
    // The two public Supabase values, read at run time so a build never needs them.
    if (pathname === '/config.js') {
      const config = JSON.stringify({ url: env.SUPABASE_URL ?? '', anonKey: env.SUPABASE_ANON_KEY ?? '' }).replace(/</g, '\\u003c');
      return new Response(`window.FMHQ_CONFIG=${config};`, { headers: { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' } });
    }
    return env.ASSETS!.fetch(request);
  },
};
