import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditClaims } from '../shared/evidence';
import { checkQuality } from '../shared/quality';
import { buildCues, toSrt } from '../shared/subtitles';
import { occurrences, eatToIso, isoToEat, type Slot } from '../shared/schedule';
import { emptyData, normalizeData, type Source } from '../shared/types';
import { assertPublicUrl } from '../server/research';
import { youtubeId } from '../server/social';
import { analyse, parseJson, template, writeContent } from '../server/ai';
import { speak, voiceOrder, wavFromPcm } from '../server/voice';
import { commons, findVisual, relevant } from '../server/visuals';
import { rms, SILENCE, splitText } from '../shared/speech';

const src = (ref: string, url: string, kind: string, excerpt: string): Source => ({ ref, url, kind, excerpt, title: 't', publisher: 'p' });

describe('claim audit', () => {
  const sources = [src('S1', 'https://a.org/x', 'encyclopedia', 'Sentinel-2 has 13 bands'), src('S2', 'https://b.com/y', 'web', 'thirteen 13 bands'), src('S3', 'https://gov.example/z', 'official', 'free data')];
  const audit = (text: string, refs: string[]) => auditClaims([{ text, refs, status: 'verified' }], sources)[0].status;
  it('keeps supported claims', () => { expect(audit('It has 13 bands', ['S1', 'S2'])).toBe('verified'); expect(audit('Data is free', ['S3'])).toBe('verified'); });
  it('downgrades invented references, numbers and single secondary sources', () => {
    expect(audit('Anything', ['S9'])).toBe('unverified');
    expect(audit('It has 99 bands', ['S1', 'S2'])).toBe('unverified');
    expect(audit('It has 13 bands', ['S1'])).toBe('unverified');
  });
});

describe('quality gate', () => {
  const base = { agent: 'tech' as const, format: 'short' as const, language: 'sw' as const, title: 'x', claims: [], sources: [], others: [] };
  it('blocks placeholders and empty text', () => {
    expect(checkQuality({ ...base, data: template('tech', 'Notion', 'Hidden Features', []) }).blockers.join()).toMatch(/placeholders/);
    expect(checkQuality({ ...base, data: emptyData() }).blockers.length).toBeGreaterThan(0);
  });
  it('blocks untrue testing claims unless confirmed', () => {
    const data = { ...emptyData(), scenes: [{ heading: 'a', visual: '', narration: 'Nimejaribu programu hii kwa wiki nzima na ninaweza kusema ni nzuri sana kwa wanafunzi na walimu wa Tanzania leo na kesho pia kwa kazi.' }] };
    expect(checkQuality({ ...base, data }).blockers.join()).toMatch(/tested/);
    expect(checkQuality({ ...base, data: { ...data, handsOnTested: true } }).blockers).toEqual([]);
  });
});

describe('subtitles and schedule', () => {
  it('fits cues inside the audio', () => {
    const cues = buildCues(['Habari zenu. Leo tunaangalia GIS.', 'Kwaheri.'], [4, 1]);
    expect(cues.at(-1)!.end).toBeCloseTo(5);
    expect(toSrt(cues)).toContain('00:00:00,000 -->');
  });
  it('respects weekday and frequency', () => {
    const slot: Slot = { id: '1', agent: 'tech', weekday: 1, at_time: '18:00', label: 'x', platforms: [], every_weeks: 2, starts_on: '2026-12-01', active: true };
    expect(occurrences([slot], '2026-12-01', '2026-12-31').map(o => o.date)).toEqual(['2026-12-07', '2026-12-21']);
    expect(eatToIso('2026-12-25T18:00')).toBe('2026-12-25T15:00:00.000Z');
    expect(isoToEat('2026-12-25T15:00:00Z')).toBe('2026-12-25T18:00');
  });
});

describe('server safety', () => {
  it('refuses internal addresses', () => {
    for (const u of ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://[::1]/', 'https://10.0.0.1', 'https://db.internal', 'file:///etc/passwd', 'https://2130706433'])
      expect(() => assertPublicUrl(u), u).toThrow();
    expect(assertPublicUrl('https://obsidian.md/').hostname).toBe('obsidian.md');
  });
  it('parses helpers', () => {
    expect(youtubeId('https://youtu.be/jNQXAC9IVRw')).toBe('jNQXAC9IVRw');
    expect(youtubeId('https://example.com')).toBeNull();
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(wavFromPcm(new Uint8Array(4)).length).toBe(48);
    expect(normalizeData({ scenes: 'bad', hashtags: ['gis map'] }).hashtags).toEqual(['#gismap']);
  });
});

describe('AI and voice adapters (mocked providers)', () => {
  const sources = [src('S1', 'https://qgis.org', 'official', 'QGIS is free')];
  const gemini = (obj: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }))));
  afterEach(() => vi.unstubAllGlobals());
  const env = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '', GEMINI_API_KEY: 'k' };
  it('audits what the model returns', async () => {
    gemini({ summary: 's', claims: [{ text: 'QGIS is free', status: 'verified', refs: ['S1'] }, { text: 'It has 5 million users', status: 'verified', refs: ['S1'] }], gaps: [], ideas: [{ title: 't', series: 'invented' }] });
    const a = await analyse(env, 'spatial', 'QGIS', sources);
    expect(a.claims.map(c => c.status)).toEqual(['verified', 'unverified']);
    expect(a.ideas[0].series).toBe('Spatial Tech Explained');
  });
  it('never lets the model claim hands-on testing', async () => {
    gemini({ scenes: [{ heading: 'h', narration: 'n' }], handsOnTested: true });
    const out = await writeContent(env, { agent: 'tech', format: 'short', language: 'sw', topic: 't', series: 's', summary: '', claims: [], sources });
    expect(out.data.handsOnTested).toBe(false);
  });
  it('uses the Tanzanian male voice and escapes SSML', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(new Uint8Array([1, 2])));
    vi.stubGlobal('fetch', f);
    const r = await speak({ ...env, AZURE_SPEECH_KEY: 'a', AZURE_SPEECH_REGION: 'eastus' }, 'A & <b>', 'sw');
    expect(r.provider).toBe('azure:sw-TZ-DaudiNeural');
    expect(f.mock.calls[0][1].body).toContain('A &amp; &lt;b&gt;');
  });
});

describe('long scripts and voice fallback', () => {
  const env = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '' };
  afterEach(() => vi.unstubAllGlobals());
  it('splits long narration without losing words', () => {
    const text = 'Sentensi hii ni ya majaribio kabisa. '.repeat(100).trim();
    const parts = splitText(text, 200);
    expect(parts.every(p => p.length <= 200 && p.endsWith('.'))).toBe(true);
    expect(parts.join(' ')).toBe(text);
    expect(splitText('a'.repeat(450), 200).map(p => p.length)).toEqual([200, 200, 50]);
  });
  it('falls back to Gemini when Azure fails, but not when a voice is pinned', async () => {
    const wav = btoa(String.fromCharCode(...wavFromPcm(new Uint8Array(8))));
    vi.stubGlobal('fetch', vi.fn(async (u: string) => String(u).includes('microsoft') ? new Response('no', { status: 401 })
      : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: wav } }] } }] }))));
    const all = { ...env, AZURE_SPEECH_KEY: 'a', AZURE_SPEECH_REGION: 'eastus', GEMINI_API_KEY: 'g' };
    expect((await speak(all, 'Habari', 'sw')).id).toBe('gemini');
    await expect(speak(all, 'Habari', 'sw', 'azure')).rejects.toThrow(/Azure Speech failed/);
  });
  it('has no Cloudflare voice for Kiswahili', () => {
    const ai = { ...env, AI: { run: async () => null } };
    expect(voiceOrder(ai, 'sw')).toEqual([]);
    expect(voiceOrder(ai, 'en')).toEqual(['workers']);
  });
  it('detects silence', () => {
    expect(rms(new Float32Array(100))).toBeLessThan(SILENCE);
    expect(rms(new Float32Array(100).fill(0.1))).toBeGreaterThan(SILENCE);
  });
});

describe('scene visuals', () => {
  const env = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '' };
  afterEach(() => vi.unstubAllGlobals());
  const page = (title: string, licence: string, index: number) => ({ index, title, imageinfo: [{ url: 'https://upload.wikimedia.org/a.jpg', width: 1600, mime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/' + title, extmetadata: { LicenseShortName: { value: licence }, Artist: { value: '<a>Jane</a>' } } }] });
  it('keeps only relevant, openly licensed images', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ query: { pages: {
      1: page('File:Flooded farmland.jpg', 'CC BY-SA 4.0', 1), 2: page('File:Cute cat.jpg', 'CC0', 2), 3: page('File:Flooded farmland 2.jpg', 'Fair use', 3) } } }))));
    const found = await commons('flooded farmland');
    expect(found.map(f => f.title)).toEqual(['File:Flooded farmland.jpg']);
    expect(found[0].credit).toBe('Jane / Wikimedia Commons, CC BY-SA 4.0');
  });
  it('labels generated pictures as illustrations', async () => {
    const out = await findVisual({ ...env, AI: { run: async (m: string) => (m.includes('flux') ? { image: btoa('jpg') } : { response: { query: '', prompt: 'p' } }) } },
      { topic: 't', agent: 'tech', scene: { heading: 'h', narration: 'n', visual: 'v' }, exclude: [] });
    expect(out.license).toBe('generated');
    expect(out.credit).toMatch(/not a real photograph/);
    expect(relevant('Sentinel-2 satellite', 'A cat on a sofa')).toBe(false);
  });
});
