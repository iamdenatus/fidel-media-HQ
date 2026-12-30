import { readInvestigation, toResearch } from '../shared/investigation';
import { blockedLabel, requestAllowed, testStatus } from '../runner/safety.mjs';
import { parseFeed } from '../server/youtube';
import { measuredSlots, plan, toIcs, type Platform } from '../shared/planner';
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
import { commons, findVisual, relevant, rightSubject } from '../server/visuals';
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
    expect(checkQuality({ ...base, data: { ...data, handsOnTested: true, value: 'Kujua kama programu hii inakufaa' } }).blockers).toEqual([]);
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
    expect(a.ideas[0].series).toBe('Geospatial Intelligence');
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

describe('publishing planner', () => {
  const now = Date.parse('2026-12-30T10:00:00+03:00');
  const item = (id: string, format = 'short', platform: Platform = 'youtube') => ({ id, format, platform });
  it('uses East Africa Time estimates and spaces posts out', () => {
    const out = plan([item('a'), item('b'), item('c')], [], [], now);
    expect(out.map(o => o.publish_at)).toEqual(['2026-12-31T16:00:00.000Z', '2027-01-03T16:00:00.000Z', '2027-01-05T16:00:00.000Z']);
    expect(out.every(o => o.basis === 'estimate')).toBe(true);
  });
  it('never puts two posts on one platform on the same day', () => {
    const out = plan([item('a')], [{ platform: 'youtube', publish_at: '2026-12-31T08:00:00Z' }], [], now);
    expect(out[0].publish_at.startsWith('2026-12-31')).toBe(false);
  });
  it('switches to measured times only with enough data', () => {
    const post = (day: number, views: number) => ({ platform: 'youtube', published_at: `2026-12-${String(day).padStart(2, "0")}T07:00:00+03:00`, views, recorded_on: '2026-12-29' });
    const few = [post(5, 900), post(12, 900), post(19, 900)];
    expect(measuredSlots(few, 'youtube')).toEqual([]);
    const enough = [...few, ...[6, 7, 8, 9, 10].map(d => post(d, 10))];
    expect(measuredSlots(enough, 'youtube')[0].slot).toEqual([6, '07:00']);
    expect(plan([item('a')], [], enough, now)[0]).toMatchObject({ basis: 'measured', publish_at: '2027-01-02T04:00:00.000Z' });
  });
  it('writes calendar files with both alarms', () => {
    const ics = toIcs([{ id: '1', publish_at: '2026-12-31T16:00:00Z', title: 'A, B', platform: 'youtube' }]);
    expect(ics).toContain('DTSTART:20261231T160000Z');
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics).toContain('A\\, B');
  });
});

describe('public YouTube feed', () => {
  it('reads measured figures and labels calculations', () => {
    const xml = '<feed><title>Chan</title><entry><yt:videoId>abcdefghijk</yt:videoId><title>A &amp; B</title><link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/><published>2026-12-20T00:00:00+00:00</published><media:group><media:community><media:starRating count="50" average="5.00"/><media:statistics views="1000"/></media:community></media:group></entry></feed>';
    const out = parseFeed(xml, Date.parse('2026-12-30T00:00:00Z'));
    expect(out.channel).toBe('Chan');
    expect(out.videos[0]).toMatchObject({ title: 'A & B', views: 1000, likes: 50, viewsPerDay: 100, likeRate: 5 });
  });
});

describe('pictures show the right subject', () => {
  it('rejects another product or place', () => {
    expect(rightSubject('Dodoma', 'Map of Meridian Hill subdivision, Washington')).toBe(false);
    expect(rightSubject('RustGIS', 'Geoportal_Server_LiveDVD_Screenshot.png Esri')).toBe(false);
    expect(rightSubject('', 'Geoportal_Server_LiveDVD_Screenshot.png')).toBe(false);
    expect(rightSubject('Sentinel-2', 'Sentinel 2 image of a delta')).toBe(true);
  });
});

describe('application investigation', () => {
  const raw = (over: object) => ({ version: 1, product: 'Demo', developer: 'D', appVersion: '1', researchDate: '2026-12-31', access: 'accessed',
    officialSources: [{ title: 'Docs', url: 'https://example.org/docs' }], findings: [over], limitations: [{ text: 'x', basis: 'tested', testId: 'T1' }] });
  const passed = { id: 'T1', feature: 'Notes', status: 'tested', claim: 'A note is saved.', screenshots: ['shots/a.jpg'], steps: ['expectFile a'] };
  const files = new Set(['shots/a.jpg']);
  it('keeps "tested" only with a check and a picture', () => {
    expect(readInvestigation(raw(passed), files).findings[0].status).toBe('tested');
    expect(readInvestigation(raw(passed), new Set()).findings[0].status).toBe('unverified');
    expect(readInvestigation(raw({ ...passed, steps: ['click x'] }), files).findings[0].status).toBe('unverified');
    expect(readInvestigation({ ...raw(passed), access: 'blocked' }, files).findings[0].status).toBe('unverified');
    expect(readInvestigation(raw({ ...passed, steps: [] }), files).limitations[0].basis).toBe('opinion');
  });
  it('becomes research whose claims survive the audit', () => {
    const r = toResearch(readInvestigation(raw(passed), files));
    expect(auditClaims(r.claims, r.sources)[0]).toMatchObject({ status: 'verified', basis: 'tested' });
  });
  it('blocks a "we tested" scene that does not show a passed test', () => {
    const data = normalizeData({ value: 'Kujua jinsi ya kuandika notes haraka', scenes: [{ heading: 'h', narration: 'Katika majaribio yetu, note ilihifadhiwa vizuri kwenye faili.', visual: 'v', assetId: 'other' }] });
    const run = (assetId: string) => checkQuality({ agent: 'tech', format: 'short', language: 'sw', title: 't', claims: [], sources: [], others: [], testedMedia: new Set(['m1']), data: { ...data, scenes: [{ ...data.scenes[0], assetId }] } }).blockers.join(' ');
    expect(run('other')).toContain('does not show the evidence');
    expect(run('m1')).not.toContain('tested');
  });
  it('refuses risky actions and writes', () => {
    for (const label of ['Purchase', 'Send money', 'Lipa sasa', 'Delete file', 'Log in', 'Check for updates']) expect(blockedLabel(label)).toBe(true);
    for (const label of ['General', 'Files and links', 'Rename', 'Payroll settings']) expect(blockedLabel(label)).toBe(false);
    expect(requestAllowed({ url: 'https://a.example/x', method: 'POST', isNavigation: false }, ['a.example'])).toBe(false);
    expect(requestAllowed({ url: 'https://evil.example/', method: 'GET', isNavigation: true }, ['a.example'])).toBe(false);
    expect(testStatus({ steps: [{ do: 'click' }], failed: '', screenshots: 1 })).toBe('unverified');
  });
});
