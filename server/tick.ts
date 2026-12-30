/** Runs every minute on the server: reminders, automatic posting and automatic planning. No browser needed. */
import { plan } from '../shared/planner';
import { Env, fetchJson } from './env';
import { push } from './push';
import { linkedinPost } from './social';

export const vapidOf = (env: Env) => env.VAPID_PRIVATE_JWK && env.VAPID_PUBLIC_KEY
  ? { publicKey: env.VAPID_PUBLIC_KEY, privateJwk: env.VAPID_PRIVATE_JWK, subject: env.APP_URL || env.SUPABASE_URL } : null;

export async function tick(env: Env, now: number) {
  if (!env.CRON_SECRET) return;
  const rpc = async (fn: string, body: object) => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.CRON_SECRET, ...body }),
    });
    if (!res.ok) throw new Error(`${fn} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json() as Promise<any>;
  };
  const work = await rpc('worker_tick', {});
  const report = { published: [] as object[], sent: [] as object[], gone: [] as string[], planned: [] as object[] };
  for (const p of work.publish) {
    try { report.published.push({ item_id: p.item_id, ok: true, url: await linkedinPost(env, p.post), retry: false }); }
    catch (e: any) {
      // Retry only when LinkedIn certainly refused. After a timeout the post may exist, so a retry could double it.
      report.published.push({ item_id: p.item_id, ok: false, error: e.message, retry: /\((429|503)\)/.test(e.message) });
    }
  }
  const vapid = vapidOf(env);
  if (vapid) for (const n of work.pending) {
    let delivered = 0, error = work.subscriptions.length ? '' : 'No device has notifications turned on';
    for (const s of work.subscriptions.slice(0, 8)) {
      const r = await push(s, { title: n.title, body: n.body, url: n.url, tag: n.id }, vapid);
      if (r.ok) delivered++; else error = r.error!;
      if (r.gone) report.gone.push(s.endpoint);
    }
    // Without any device there is nothing to retry against yet; it stays visible in the dashboard.
    if (work.subscriptions.length) report.sent.push({ id: n.id, delivered, error: delivered ? null : error });
  }
  if (work.plan?.content.length) report.planned = plan(work.plan.content, work.plan.items, work.plan.history, now);
  if (report.published.length || report.sent.length || report.gone.length || report.planned.length) await rpc('worker_report', { report });
}
