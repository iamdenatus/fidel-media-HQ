/** Voice and visual assets: create once, keep in Supabase storage, load again next time. */
import { ApiError, apiRaw, q, slug, supabase } from './lib';
import { encodeWav, rms, SILENCE, splitText } from '../shared/speech';
import type { Scene } from '../shared/types';

export interface Voice { buffer: AudioBuffer; provider: string; key: string }
interface Item { id: string; agent: string; language: string }

const RATE = 24000;
const folder = (c: Item) => `${c.agent}/voice/${c.id}`;
const bucket = () => supabase.storage.from('media');

/** The key follows the words: edit the narration and the old recording no longer matches. */
export async function voiceKey(language: string, narration: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${language}|${narration.trim()}`));
  return [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function decode(ac: AudioContext, data: ArrayBuffer) {
  const buffer = await ac.decodeAudioData(data).catch(() => { throw new Error('That audio could not be decoded'); });
  if (rms(buffer.getChannelData(0)) < SILENCE) throw new Error('That audio is silent');
  return buffer;
}

async function save(c: Item, key: string, tag: string, body: Blob, existing: string[]) {
  const name = `${key}.${tag}`;
  await q(bucket().upload(`${folder(c)}/${name}`, body, { contentType: body.type, upsert: true }));
  const stale = existing.filter(n => n.startsWith(key + '.') && n !== name).map(n => `${folder(c)}/${n}`);
  if (stale.length) await q(bucket().remove(stale));
}

const list = async (c: Item) => (await q<{ name: string }[]>(bucket().list(folder(c), { limit: 200 }))).map(f => f.name);

export async function loadVoices(c: Item, scenes: Scene[], ac: AudioContext): Promise<(Voice | null)[]> {
  const names = await list(c);
  return Promise.all(scenes.map(async s => {
    if (!s.narration.trim()) return null;
    const key = await voiceKey(c.language, s.narration);
    const name = names.find(n => n.startsWith(key + '.'));
    if (!name) return null;
    // A damaged or silent file counts as missing, so it is simply made again.
    try {
      const blob = await q<Blob>(bucket().download(`${folder(c)}/${name}`));
      const tag = name.split('.')[1];
      return { buffer: await decode(ac, await blob.arrayBuffer()), provider: tag === 'own' ? 'own recording' : tag.replace('_', ':'), key };
    } catch { return null; }
  }));
}

export async function uploadVoice(c: Item, narration: string, file: File, ac: AudioContext): Promise<Voice> {
  const buffer = await decode(ac, await file.arrayBuffer());
  const key = await voiceKey(c.language, narration);
  await save(c, key, 'own', new Blob([file], { type: file.type || 'audio/wav' }), await list(c));
  return { buffer, provider: 'own recording', key };
}

export const retryable = (e: unknown) => e instanceof ApiError && (e.code === 'temporary' || e.code === 'rate_limit');

/** Retries only what waiting can fix. A used-up daily allowance fails at once, so no request is wasted. */
export async function patiently<T>(call: () => Promise<T>, sleep = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await call(); }
    catch (e: any) {
      if (attempt >= 2 || !retryable(e) || (e.retryAfter ?? 0) > 90) throw e;
      await sleep((e.retryAfter ?? 5 * (attempt + 1)) * 1000);
    }
  }
}

/** Speech that is far shorter than its words was cut off. */
export const tooShort = (text: string, seconds: number) => seconds < (text.match(/\S+/g)?.length ?? 0) * 0.15;

async function synthesise(c: Item, narration: string, ac: AudioContext, voice?: string) {
  const parts: AudioBuffer[] = [];
  let provider = '', id = voice;
  for (const text of splitText(narration, 1200)) {
    const res = await patiently(() => apiRaw('tts', { text, language: c.language, voice: id }));
    const got = res.headers.get('x-voice-id') ?? '';
    provider = res.headers.get('x-voice') ?? '';
    id = got || id; // every later part must use the same voice
    const part = await decode(ac, await res.arrayBuffer());
    if (tooShort(text, part.duration)) throw new Error(`The voice was cut off after ${part.duration.toFixed(1)} seconds. Generate it again.`);
    parts.push(part);
  }
  const rate = parts[0].sampleRate, samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { samples.set(p.getChannelData(0), at); at += p.length; }
  const buffer = ac.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  return { buffer, provider, id: id ?? '' };
}

/** Downsampled so a long script stays well inside the 50 MB storage limit. */
async function toWav(buffer: AudioBuffer) {
  const off = new OfflineAudioContext(1, Math.ceil(buffer.duration * RATE), RATE);
  const n = off.createBufferSource(); n.buffer = buffer; n.connect(off.destination); n.start();
  return new Blob([encodeWav((await off.startRendering()).getChannelData(0), RATE)], { type: 'audio/wav' });
}

/**
 * Fills every scene that has no narration audio. All generated scenes share one voice:
 * if the preferred provider fails part-way, the earlier generated scenes are redone with the fallback.
 */
/** Audio that was generated but could not be stored. Saved on the next try, never generated twice. */
const unsaved = new Map<string, { c: Item; key: string; tag: string; body: Blob }>();

export async function generateVoices(c: Item, scenes: Scene[], have: (Voice | null)[], ac: AudioContext,
  onScene: (i: number, v: Voice) => void, onStep: (text: string) => void) {
  for (const [id, x] of unsaved) if (x.c.id === c.id) { await save(x.c, x.key, x.tag, x.body, await list(x.c)); unsaved.delete(id); }
  const out = [...have];
  const used = () => out.filter(v => v && v.provider !== 'own recording') as Voice[];
  let pinned: string | undefined = used()[0]?.provider.split(':')[0];
  let restarted = false;
  for (let i = 0; i < scenes.length; i++) {
    const narration = scenes[i].narration;
    if (!narration.trim() || out[i]) continue;
    onStep(`Generating voiceover: scene ${i + 1} of ${scenes.length}`);
    let made;
    try { made = await synthesise(c, narration, ac, pinned); }
    catch (e) {
      // A limit is not a reason to try another voice: it would only use more requests.
      if (!pinned || restarted || (e instanceof ApiError && e.status === 429)) throw e;
      restarted = true;
      made = await synthesise(c, narration, ac); // the pinned voice failed: let the server choose
      if (made.id !== pinned) {
        out.forEach((v, k) => { if (v && v.provider !== 'own recording') out[k] = null; });
        pinned = made.id; i = -1; continue;
      }
    }
    pinned = made.id || pinned;
    const key = await voiceKey(c.language, narration);
    // Show the recording before saving it, so a storage fault does not throw away audio already paid for.
    out[i] = { buffer: made.buffer, provider: made.provider, key };
    onScene(i, out[i]!);
    const tag = made.provider.replace(':', '_'), body = await toWav(made.buffer);
    try { await save(c, key, tag, body, await list(c)); }
    catch (e: any) { unsaved.set(`${c.id}/${key}`, { c, key, tag, body }); throw new Error(`Scene ${i + 1} voice was made but could not be saved: ${e.message}. Do not reload the page; press the button again.`); }
  }
  return out;
}

/** Finds or makes one image for a scene and files it in the media library. Returns the new asset id. */
export async function generateVisual(c: { id: string; agent: string; title: string }, scene: Scene, exclude: string[], illustrate = false) {
  const res = await apiRaw('visual', { topic: c.title, agent: c.agent, heading: scene.heading, narration: scene.narration, visual: scene.visual, exclude, illustrate });
  const blob = await res.blob();
  const header = (k: string) => decodeURIComponent(res.headers.get(k) ?? '');
  if (!/^image\/(jpeg|png|webp)$/.test(blob.type) || blob.size < 500) throw new Error('The picture service returned an unusable file');
  await createImageBitmap(blob).catch(() => { throw new Error('The picture could not be read'); });
  const name = header('x-name') || 'Scene visual', ext = blob.type.split('/')[1] || 'jpg';
  const path = `${c.agent}/${crypto.randomUUID()}-${slug(scene.heading || 'scene')}.${ext}`;
  await q(bucket().upload(path, blob, { contentType: blob.type }));
  let row: { id: string };
  try { row = await q<{ id: string }>(supabase.from('media').insert({ agent: c.agent, content_id: c.id, name, path, mime: blob.type, credit: header('x-credit') || 'Unknown', license: res.headers.get('x-license') ?? 'generated' }).select('id').single()); }
  catch (e) { await bucket().remove([path]); throw e; }
  return { id: row.id, source: name };
}
