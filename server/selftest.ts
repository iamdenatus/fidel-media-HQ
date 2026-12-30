/** TEMPORARY: one step a minute, results in a throwaway KV namespace. No public address. Remove after testing. */
import { AGENTS } from '../shared/agents';
import { auditClaims } from '../shared/evidence';
import { analyse, complete, geminiModel, writeContent } from './ai';
import { gather, trends } from './research';
import { speak } from './voice';
import { publicChannel } from './youtube';
import { findVisual } from './visuals';
import { Env } from './env';

const SW = 'Habari, karibu FIDEL MEDIA HQ. Leo tunaangalia jinsi picha za satelaiti zinavyotusaidia kufuatilia mafuriko Dar es Salaam.';
const EN = 'Welcome to FIDEL MEDIA HQ. Today we look at how satellite images help us follow flooding in Dar es Salaam.';

export async function selftest(env: Env & { SELFTEST: any }, now: number) {
  const kv = env.SELFTEST;
  const save = (name: string, value: unknown) => kv.put(name, JSON.stringify(value));
  const script = async () => JSON.parse((await kv.get('script')) ?? 'null');
  const voice = async (name: string, text: string, lang: 'sw' | 'en', only: string) => {
    const t = Date.now(), out = await speak(env, text, lang, only);
    await kv.put(name + '.audio', out.audio);
    await save(name, { ok: true, provider: out.provider, mime: out.mime, bytes: out.audio.length, ms: Date.now() - t });
  };
  const jobs: [string, () => Promise<void>][] = [
    ['models', async () => {
      const out: any = {};
      for (const m of [geminiModel(env), env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts']) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}`, { headers: { 'x-goog-api-key': env.GEMINI_API_KEY! } });
        const d: any = await r.json();
        out[m] = { status: r.status, methods: d.supportedGenerationMethods, error: d.error?.message };
      }
      await save('models', { keyPresent: !!env.GEMINI_API_KEY, out });
    }],
    ['text', async () => { await save('text', await complete({ ...env, AI: undefined }, 'Reply with JSON only.', 'Return {"ok": true}')); }],
    ['voice-sw', () => voice('voice-sw', SW, 'sw', 'gemini')],
    ['voice-en', () => voice('voice-en', EN, 'en', 'gemini')],
    ['voice-en-cloudflare', () => voice('voice-en-cloudflare', EN, 'en', 'workers')],
    ['trends', async () => { await save('trends', { spatial: await trends('spatial'), tech: await trends('tech') }); }],
    ['research', async () => {
      const t = JSON.parse(await kv.get('trends'));
      const topic = t.spatial.items[0].title.slice(0, 200);
      const { sources, failures } = await gather('spatial', topic, env, t.spatial.items[0].url);
      const a = await analyse(env, 'spatial', topic, sources);
      await save('research', { topic, sources, failures, summary: a.summary, claims: a.claims, provider: a.provider });
    }],
    ['script', async () => {
      const r = JSON.parse(await kv.get('research'));
      const out = await writeContent(env, { agent: 'spatial', format: 'short', language: 'sw', series: AGENTS.spatial.series[0], topic: r.topic, summary: r.summary, claims: auditClaims(r.claims, r.sources), sources: r.sources });
      await save('script', { provider: out.provider, ...out.data });
    }],
    ...Array.from({ length: 6 }, (_, i): [string, () => Promise<void>] => [`visual-${i}`, async () => {
      const s = await script(), scene = s?.scenes[i];
      if (!scene) return save(`visual-${i}`, { skipped: true });
      const used: string[] = [];
      for (let k = 0; k < i; k++) used.push(JSON.parse((await kv.get(`visual-${k}`)) ?? '{}').name);
      const t = Date.now(), out = await findVisual(env, { topic: s.titles[0], agent: 'spatial', scene, exclude: used });
      await kv.put(`visual-${i}.image`, out.body);
      await save(`visual-${i}`, { ok: true, mime: out.mime, name: out.name, credit: out.credit, license: out.license, ms: Date.now() - t });
    }]),
    ...Array.from({ length: 6 }, (_, i): [string, () => Promise<void>] => [`narration-${i}`, async () => {
      const scene = (await script())?.scenes[i];
      if (!scene) return save(`narration-${i}`, { skipped: true });
      await voice(`narration-${i}`, scene.narration, 'sw', 'gemini');
    }]),
    ['research-tech', async () => {
      const r = await gather('tech', 'Obsidian note taking app', env);
      await save('research-tech', { publishers: r.sources.map((s) => s.publisher), failures: r.failures });
    }],
    ['youtube', async () => {
      const c = await publicChannel('@NASAEarthObservatory').catch(() => publicChannel('UCLA_DiR1FfKNvjuUpBHmylQ'));
      const byHandle = await publicChannel('@GoogleEarth').then((x) => ({ id: x.id, videos: x.videos.length })).catch((e) => ({ error: e.message }));
      await save('youtube', { channel: c.channel, videos: c.videos.slice(0, 3), count: c.videos.length, byHandle });
    }],
  ];
  // One unfinished job at a time, in order.
  if (now - Number((await kv.get('busy')) ?? 0) < 5 * 60000) return;
  const done = new Set((await kv.list()).keys.map((k: { name: string }) => k.name));
  const job = jobs.find(([name]) => !done.has(name));
  if (!job) return;
  await kv.put('busy', String(now));
  try { await job[1](); }
  catch (e: any) { await save(job[0], { ok: false, error: String(e?.message ?? e).split(env.GEMINI_API_KEY || '\0').join('[key]').slice(0, 600) }); }
  await kv.delete('busy');
}
