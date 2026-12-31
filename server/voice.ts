import { Env, HttpError } from './env';

/** Turns a provider's refusal into what happened and whether trying again can help. */
export function providerError(label: string, status: number, body: string): HttpError {
  let j: any = {};
  try { j = JSON.parse(body); } catch { /* not JSON */ }
  const details: any[] = j.error?.details ?? [];
  const violation = details.flatMap(d => d.violations ?? [])[0];
  const delay = Number(String(details.find(d => d.retryDelay)?.retryDelay ?? '').replace('s', '')) || undefined;
  const said = String(j.error?.message ?? body).replace(/\s+/g, ' ').slice(0, 220);
  if (status === 429) {
    const id = String(violation?.quotaId ?? '');
    const limit = violation?.quotaValue ? ` of ${violation.quotaValue} requests` : '';
    if (/per ?day/i.test(id + said)) return new HttpError(429, `${label}: the daily limit${limit} is used up (429 ${id}). Google resets it at midnight Pacific time, which is 10:00 or 11:00 in Tanzania. Audio already made is kept.`, 'quota_daily');
    return new HttpError(429, `${label}: limit reached (429${id ? ' ' + id : ''}). ${said}`, 'rate_limit', delay ?? 30);
  }
  if (status === 401 || status === 403) return new HttpError(502, `${label} failed: the key was rejected (${status}). ${said}`, 'auth');
  if (status === 404 || (status === 400 && /voice|model/i.test(said))) return new HttpError(502, `${label}: the model or voice name was not accepted (${status}). ${said}`, 'model');
  return new HttpError(502, `${label} failed (${status}). ${said}`, status >= 500 ? 'temporary' : undefined);
}

async function call(label: string, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(90000) }); }
  catch (e: any) { throw new HttpError(502, `${label} did not answer: ${e.message}`, 'temporary'); }
  if (!res.ok) throw providerError(label, res.status, await res.text());
  return res;
}

const xml = (s: string) => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

export function wavFromPcm(pcm: Uint8Array, rate = 24000): Uint8Array {
  const out = new Uint8Array(44 + pcm.length), v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length, true); out.set(pcm, 44);
  return out;
}

// A plain loop: the free Workers plan has very little CPU time per request.
const fromBase64 = (b64: string) => {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export type VoiceId = 'azure' | 'gemini' | 'workers';
export interface Speech { audio: Uint8Array; mime: string; provider: string; id: VoiceId }
type Lang = 'sw' | 'en';

async function azure(env: Env, text: string, language: Lang): Promise<Speech> {
  const region = env.AZURE_SPEECH_REGION!;
  if (!/^[a-z0-9]+$/.test(region)) throw new HttpError(500, 'AZURE_SPEECH_REGION is malformed');
  const voice = language === 'sw' ? 'sw-TZ-DaudiNeural' : 'en-TZ-ElimuNeural';
  const res = await call('Azure Speech', `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY!, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3', 'User-Agent': 'FidelMediaHQ' },
    body: `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.slice(0, 5)}"><voice name="${voice}"><prosody rate="-4%">${xml(text)}</prosody></voice></speak>`,
  });
  return { audio: new Uint8Array(await res.arrayBuffer()), mime: 'audio/mpeg', provider: 'azure:' + voice, id: 'azure' };
}

async function gemini(env: Env, text: string, language: Lang): Promise<Speech> {
  const model = env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
  const voice = env.GEMINI_TTS_VOICE || 'Charon';
  const res = await call('Gemini voice', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY! },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: language === 'sw' ? 'professional, confident male news analyst speaking Tanzanian Kiswahili at a moderate pace' : 'professional, confident male analyst with an East African accent, moderate pace' } }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
    }),
  });
  const d: any = await res.json().catch(() => { throw new HttpError(502, 'Gemini voice returned an unreadable response', 'temporary'); });
  const part = d.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData);
  if (!part) throw new HttpError(502, 'Gemini returned no audio', 'temporary');
  let audio = fromBase64(part.inlineData.data);
  if (String.fromCharCode(...audio.slice(0, 4)) !== 'RIFF') audio = wavFromPcm(audio) as Uint8Array<ArrayBuffer>;
  return { audio, mime: 'audio/wav', provider: 'gemini:' + voice, id: 'gemini' };
}

/** English only: Cloudflare has no Kiswahili voice. */
async function workers(env: Env, text: string): Promise<Speech> {
  const res: Response = await env.AI!.run('@cf/deepgram/aura-2-en', { text, speaker: 'orion', encoding: 'mp3' }, { returnRawResponse: true });
  if (!res.ok) throw new HttpError(502, `Cloudflare voice failed (${res.status})`);
  const audio = new Uint8Array(await res.arrayBuffer());
  if (audio.length < 100) throw new HttpError(502, 'Cloudflare voice returned no audio');
  return { audio, mime: 'audio/mpeg', provider: 'workers:orion', id: 'workers' };
}

export function voiceOrder(env: Env, language: Lang): VoiceId[] {
  const order: VoiceId[] = [];
  if (env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION) order.push('azure');
  if (env.GEMINI_API_KEY) order.push('gemini');
  if (language === 'en' && env.AI) order.push('workers');
  return order;
}

/**
 * One male presenter. Providers are tried in order until one answers.
 * `only` pins a provider so every scene of a video keeps the same voice.
 */
export async function speak(env: Env, text: string, language: Lang, only?: string): Promise<Speech> {
  if (!text.trim() || text.length > 3000) throw new HttpError(400, 'Each narration request needs 1 to 3000 characters');
  const order = voiceOrder(env, language).filter(v => !only || v === only);
  if (!order.length) {
    throw new HttpError(409, language === 'sw'
      ? 'No voice provider is configured for Kiswahili. In Cloudflare add AZURE_SPEECH_KEY and AZURE_SPEECH_REGION, or GEMINI_API_KEY. You can also upload your own recording for each scene.'
      : 'No voice provider is configured. Add Azure Speech or Gemini in Cloudflare, or upload your own recording.');
  }
  const failures: HttpError[] = [];
  for (const v of order) {
    try { return await { azure, gemini, workers: (e: Env, t: string) => workers(e, t) }[v](env, text, language); }
    catch (e: any) { failures.push(e instanceof HttpError ? e : new HttpError(502, e.message)); }
  }
  // With several providers, report every reason; the last one decides whether a retry can help.
  const last = failures[failures.length - 1];
  throw new HttpError(last.status, failures.map(f => f.message).join(' | '), last.code, last.retryAfter);
}
