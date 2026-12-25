import { Env, HttpError, fetchJson } from './env';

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

/** One consistent male presenter: Azure's Tanzanian voice "Daudi", or a fixed Gemini voice as the no-card option. */
export async function speak(env: Env, text: string, language: 'sw' | 'en', provider?: string): Promise<{ audio: Uint8Array; mime: string; provider: string }> {
  if (!text.trim() || text.length > 3000) throw new HttpError(400, 'Each scene needs 1 to 3000 characters of narration');
  const use = provider || (env.AZURE_SPEECH_KEY ? 'azure' : env.GEMINI_API_KEY ? 'gemini' : '');
  if (use === 'azure' && env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION) {
    if (!/^[a-z0-9]+$/.test(env.AZURE_SPEECH_REGION)) throw new HttpError(500, 'AZURE_SPEECH_REGION is malformed');
    const voice = language === 'sw' ? 'sw-TZ-DaudiNeural' : 'en-TZ-ElimuNeural';
    const res = await fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3', 'User-Agent': 'FidelMediaHQ' },
      body: `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.slice(0, 5)}"><voice name="${voice}"><prosody rate="-4%">${xml(text)}</prosody></voice></speak>`,
    });
    if (!res.ok) throw new HttpError(502, `Azure Speech failed (${res.status}). Check the key and region.`);
    return { audio: new Uint8Array(await res.arrayBuffer()), mime: 'audio/mpeg', provider: 'azure:' + voice };
  }
  if (use === 'gemini' && env.GEMINI_API_KEY) {
    const model = env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
    const voice = env.GEMINI_TTS_VOICE || 'Charon';
    const d = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: language === 'sw' ? 'professional, confident male news analyst speaking Tanzanian Kiswahili at a moderate pace' : 'professional, confident male analyst with an East African accent, moderate pace' } }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
      }),
    }, 'Gemini voice');
    const part = d.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData);
    if (!part) throw new HttpError(502, 'Gemini returned no audio');
    let audio = Uint8Array.from(atob(part.inlineData.data), c => c.charCodeAt(0));
    if (String.fromCharCode(...audio.slice(0, 4)) !== 'RIFF') audio = wavFromPcm(audio) as Uint8Array<ArrayBuffer>;
    return { audio, mime: 'audio/wav', provider: 'gemini:' + voice };
  }
  throw new HttpError(409, 'No voice provider is configured. Add Azure Speech or Gemini in Cloudflare, or upload your own recording for each scene.');
}
