import { afterEach, describe, expect, it, vi } from 'vitest';
import { assignEvidence, checkGrounding, evidenceItems, openIssues, parseRefs, type Item } from '../shared/grounding';
import { checkQuality, hasPlaceholder } from '../shared/quality';
import { classifySource, kindLabel } from '../shared/sources';
import { auditClaims } from '../shared/evidence';
import { readInvestigation, toResearch } from '../shared/investigation';
import { normalizeData, type Scene } from '../shared/types';
import { providerError, speak } from '../server/voice';
import { findVisual } from '../server/visuals';
import { reviewContent, writeContent } from '../server/ai';
import { patiently, tooShort } from '../src/assets';
import { ApiError } from '../src/lib';

vi.mock('../src/lib', () => ({
  ApiError: class extends Error { constructor(m: string, public status: number, public code?: string, public retryAfter?: number) { super(m); } },
  apiRaw: vi.fn(), q: vi.fn(), slug: (s: string) => s, supabase: null,
}));
afterEach(() => vi.unstubAllGlobals());
const env = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '' };

describe('placeholders and Obsidian syntax', () => {
  it('accepts [[links]], embeds and aliases', () => {
    for (const t of ['Andika [[Msimbazi]] kwenye note.', 'Tumia ![[ramani.png]] au [[Kigogo|mradi wa Kigogo]].', 'Andika [[link]].']) expect(hasPlaceholder(t), t).toBe(false);
  });
  it('still catches unfinished text', () => {
    for (const t of ['[Eleza kwa Kiswahili rahisi]', 'Angalia [[Msimbazi]] kisha [toa mfano]', 'TODO', 'Bei ni XXX']) expect(hasPlaceholder(t), t).toBe(true);
  });
});

const items: Item[] = [
  { id: 'F1', status: 'tested', text: 'Create a note and link it. A [[link]] stays as text in a plain Markdown file.', media: ['v1', 'p1'] },
  { id: 'F2', status: 'tested', text: 'Default template. In Settings, Files and links, choose Default template for new notes.', media: ['v2'] },
  { id: 'F3', status: 'demonstration', text: 'A web clipper was shown in a demonstration.', media: [] },
  { id: 'F4', status: 'unverified', text: 'Sync and Publish need an account and were not opened.', media: [] },
  { id: 'F5', status: 'observed', text: 'Settings "Daily notes" shows: Date format; Template file location.', media: ['p5'] },
];
const scene = (narration: string, over: Partial<Scene> = {}): Scene => ({ heading: 'h', narration, visual: 'v', ...over });
const problems = (s: Scene) => checkGrounding(normalizeData({ scenes: [s] }), items, 'Obsidian').join(' | ');

describe('recording ids', () => {
  it('splits combined ids', () => {
    expect(parseRefs('F1, F2')).toEqual(['F1', 'F2']);
    expect(parseRefs(['F1 and F2', 'F1'])).toEqual(['F1', 'F2']);
  });
  it('gives each scene valid ids and one recording of a cited finding', () => {
    const s = scene('x');
    assignEvidence(s, { evidence: 'F1, F2' }, items);
    expect(s).toMatchObject({ refs: ['F1', 'F2'], assetId: 'v1' });
    const t = scene('x');
    assignEvidence(t, { refs: ['F2'], recording: 'F1' }, items);
    expect(t).toMatchObject({ refs: ['F2', 'F1'], assetId: 'v1' });
  });
  it('flags ids that do not exist and recordings that are not cited', () => {
    const s = scene('Habari.');
    assignEvidence(s, { refs: ['F9'] }, items);
    expect(s.badRefs).toEqual(['F9']);
    expect(s.assetId).toBeUndefined();
    expect(problems(s)).toContain('does not exist: F9');
    expect(problems(scene('Habari.', { refs: ['F1'], assetId: 'v2' }))).toContain('shows the recording of F2 but does not cite it');
  });
});

describe('source classification', () => {
  it('never promotes a demonstration to official', () => {
    expect(classifySource('https://www.youtube.com/watch?v=abc', 'official')).toBe('demonstration');
    expect(classifySource('https://help.obsidian.md/links', 'official')).toBe('documentation');
    expect(classifySource('https://obsidian.md/changelog/2026', 'official')).toBe('documentation');
    expect(classifySource('https://obsidian.md/', 'official')).toBe('official');
    expect(kindLabel('tested')).toBe('DIRECTLY TESTED');
  });
  it('keeps provenance from an investigation to the research record', () => {
    const inv = readInvestigation({ version: 1, product: 'Demo', access: 'accessed', officialSources: [{ title: 'Site', url: 'https://demo.example/' }], findings: [
      { id: 'T1', feature: 'a', status: 'tested', claim: 'Saves.', screenshots: ['a.jpg'], steps: ['expectFile x'] },
      { id: 'E1', feature: 'b', status: 'seen', claim: 'Menu shows.', screenshots: ['a.jpg'] },
      { id: 'M1', feature: 'c', status: 'demonstration', claim: 'Clips pages.', source: 'https://demo.example/' },
      { id: 'D1', feature: 'd', status: 'documented', claim: 'Starts faster.', source: 'https://demo.example/changelog/1' },
    ] }, new Set(['a.jpg']));
    const r = toResearch(inv);
    const kinds = r.claims.map(c => r.sources.find(s => s.ref === c.refs[0])!.kind);
    expect(kinds).toEqual(['tested', 'observation', 'demonstration', 'documentation']);
    expect(auditClaims(r.claims, r.sources).map(c => c.status)).toEqual(['verified', 'verified', 'unverified', 'verified']);
    expect(evidenceItems(r.claims, inv).map(x => x.status)).toEqual(['tested', 'observed', 'demonstration', 'documented']);
  });
  it('does not verify a claim that only a demonstration supports', () => {
    const [c] = auditClaims([{ text: 'x', status: 'verified', refs: ['S1'] }], [{ ref: 'S1', url: 'https://youtube.com/x', title: '', publisher: '', kind: 'demonstration', excerpt: '' }]);
    expect(c.status).toBe('unverified');
  });
});

describe('unsupported claims and wrong instructions', () => {
  it('blocks the three faults seen in live tests', () => {
    expect(problems(scene('Huduma ya Sync inahitaji malipo.', { refs: ['F4'] }))).toContain('price or payment');
    expect(problems(scene('Unaweza kuandika notes bila mtandao.', { refs: ['F1'] }))).toContain('offline use');
    expect(problems(scene('Fungua Settings, kisha chagua template kwenye Daily notes.', { refs: ['F2'] }))).toContain('"Daily notes"');
  });
  it('accepts what the evidence says, imagined examples and honest hedges', () => {
    expect(problems(scene('Fungua Settings, kisha Files and links, uchague template.', { refs: ['F2'] }))).toBe('');
    expect(problems(scene('Tuseme wewe ni mwanafunzi unayeandika utafiti. Andika [[Msimbazi]] kwenye note.', { refs: ['F1'] }))).toBe('');
    expect(problems(scene('Hatujathibitisha kama Sync inahitaji malipo.', { refs: ['F4'] }))).toBe('');
    expect(problems(scene('Video ya maonyesho inaonyesha web clipper.', { refs: ['F3'] }))).toBe('');
  });
  it('requires a hedge on demonstration or unverified evidence, and a citation for product claims', () => {
    expect(problems(scene('Web clipper inahifadhi kurasa.', { refs: ['F3'] }))).toContain('only shown in a demonstration');
    expect(problems(scene('Obsidian inaruhusu kuandika haraka.'))).toContain('without citing any evidence');
  });
  it('checks the caption too', () => {
    expect(checkGrounding(normalizeData({ scenes: [], caption: 'Obsidian ni bure kabisa.' }), items, 'Obsidian').join()).toContain('price or payment');
  });
});

describe('quality gate', () => {
  const data = (over: object) => normalizeData({ value: 'Kujua jinsi ya kuunganisha notes zako', grounded: true,
    scenes: [{ heading: 'h', narration: 'Je, mawazo yako yamesambaa? Leo tutaona njia moja ya kuyaunganisha kwa urahisi, hatua kwa hatua, ili uyapate baadaye.', visual: 'v' }], ...over });
  const run = (d: ReturnType<typeof data>) => checkQuality({ agent: 'tech', format: 'short', language: 'sw', title: 't', data: d, claims: [], sources: [], others: [] });
  it('blocks a grounded draft until facts are checked, and while a finding stands', () => {
    expect(run(data({})).blockers.join()).toContain('fact check has not run');
    const review = { by: 'x', issues: [{ quote: 'mawazo yako yamesambaa', problem: 'Not supported.' }], scores: { explanation: 20, engagement: 80, originality: 70 } };
    const bad = run(data({ review }));
    expect(bad.blockers.join()).toContain('Not supported.');
    expect(bad.blockers.join()).toContain('too weak');
    expect(openIssues(data({ review: { by: 'x', issues: [{ quote: 'sentence that was removed', problem: 'p' }] } }))).toEqual([]);
  });
  it('leaves older content without references alone', () => {
    const old = normalizeData({ value: 'Kujua jinsi ya kuunganisha notes zako', scenes: [{ heading: 'h', narration: 'Obsidian inaruhusu kuandika bila mtandao kila siku na ni bure kabisa kwa matumizi ya kawaida ya kila mtu nyumbani au shuleni leo.', visual: 'v' }] });
    expect(run(old as any).blockers).toEqual([]);
  });
});

describe('script generation', () => {
  const gemini = (obj: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }))));
  const claims = [{ text: 'A note is saved.', status: 'verified' as const, refs: ['S1'] }];
  it('turns model output into traceable scenes', async () => {
    gemini({ scenes: [{ refs: ['C1', 'C7'], recording: '', heading: 'h', narration: 'n' }] });
    const out = await writeContent({ ...env, GEMINI_API_KEY: 'k' }, { agent: 'tech', format: 'short', language: 'sw', topic: 't', series: 's', summary: '', claims, sources: [] });
    expect(out.data).toMatchObject({ grounded: true, scenes: [{ refs: ['C1'], badRefs: ['C7'] }] });
    expect(out.data.review).toBeUndefined();
  });
  it('refuses an unusable fact check instead of passing the draft', async () => {
    gemini({ ok: true });
    await expect(reviewContent({ ...env, GEMINI_API_KEY: 'k' }, { data: normalizeData({}), claims, language: 'sw' })).rejects.toThrow(/unusable/);
  });
});

describe('voice failures', () => {
  const body = (quotaId: string, retry?: string) => JSON.stringify({ error: { message: 'You exceeded your current quota', details: [{ violations: [{ quotaId, quotaValue: '10' }] }, ...(retry ? [{ retryDelay: retry }] : [])] } });
  it('tells a daily limit from a per-minute one', () => {
    const day = providerError('Gemini voice', 429, body('GenerateRequestsPerDayPerProjectPerModel-FreeTier'));
    expect(day).toMatchObject({ status: 429, code: 'quota_daily' });
    expect(day.message).toContain('daily limit of 10');
    expect(providerError('Gemini voice', 429, body('GenerateRequestsPerMinutePerProject', '21s'))).toMatchObject({ code: 'rate_limit', retryAfter: 21 });
    expect(providerError('Gemini voice', 401, 'no').code).toBe('auth');
    expect(providerError('Gemini voice', 404, 'model not found').code).toBe('model');
    expect(providerError('Gemini voice', 503, 'busy').code).toBe('temporary');
  });
  it('passes the reason through speak()', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body('RequestsPerDay'), { status: 429 })));
    await expect(speak({ ...env, GEMINI_API_KEY: 'g' }, 'Habari', 'sw')).rejects.toMatchObject({ status: 429, code: 'quota_daily' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout'); }));
    await expect(speak({ ...env, GEMINI_API_KEY: 'g' }, 'Habari', 'sw')).rejects.toMatchObject({ code: 'temporary' });
  });
  it('retries only what waiting can fix', async () => {
    const count = async (e: Error) => { const f = vi.fn(async () => { throw e; }); await patiently(f, async () => {}).catch(() => {}); return f.mock.calls.length; };
    expect(await count(new ApiError('day', 429, 'quota_daily'))).toBe(1);
    expect(await count(new ApiError('key', 502, 'auth'))).toBe(1);
    expect(await count(new ApiError('minute', 429, 'rate_limit', 20))).toBe(3);
    expect(await count(new ApiError('blip', 502, 'temporary'))).toBe(3);
  });
  it('rejects cut-off audio', () => {
    expect(tooShort('neno '.repeat(40), 2)).toBe(true);
    expect(tooShort('neno '.repeat(40), 16)).toBe(false);
  });
});

describe('picture failures', () => {
  const input = { topic: 't', agent: 'tech' as const, scene: { heading: 'h', narration: 'n', visual: 'v' }, exclude: [] };
  const ai = (image: () => Promise<unknown>) => ({ ...env, AI: { run: vi.fn(async (m: string) => (m.includes('flux') ? image() : { response: { query: '', prompt: 'p' } })) } });
  it('retries a passing fault once, then explains', async () => {
    const e = ai(async () => { throw new Error('upstream'); });
    await expect(findVisual(e, input)).rejects.toMatchObject({ code: 'temporary' });
    expect(e.AI.run.mock.calls.filter(c => c[0].includes('flux'))).toHaveLength(2);
  });
  it('does not retry a used-up allowance', async () => {
    const e = ai(async () => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); });
    await expect(findVisual(e, input)).rejects.toMatchObject({ status: 429, code: 'quota_daily' });
    expect(e.AI.run.mock.calls.filter(c => c[0].includes('flux'))).toHaveLength(1);
  });
});

describe('holes found by live model runs', () => {
  it('does not let "we have not tested" cover a payment claim', () => {
    expect(problems(scene('Hatujajaribu Sync na Publish ambazo zinahitaji account ya kulipia.', { refs: ['F4'] }))).toContain('price or payment');
    expect(problems(scene('Huduma za Sync na Publish hazijajaribiwa.', { refs: ['F4'] }))).toBe('');
  });
  it('does not accept a demonstration told as our own observation', () => {
    const p = problems(scene('Tumeshuhudia uwezo wa ku-clip kurasa za web. Hatujajaribu Sync.', { refs: ['F3', 'F4'] }));
    expect(p).toContain('only shown in a demonstration');
    expect(p).toContain('not our own observation');
  });
  it('allows "we saw" when the sentence says it was in a demonstration video', () => {
    expect(problems(scene('Kwenye video ya maonyesho, tuliona uwezo wa ku-clip kurasa.', { refs: ['F3'] }))).toBe('');
  });
  it('requires a developer claim to be attributed', () => {
    const list: Item[] = [{ id: 'F1', status: 'documented', text: 'The developer says it has faster startup.', media: [] }];
    const run = (n: string) => checkGrounding(normalizeData({ scenes: [scene(n, { refs: ['F1'] })] }), list, 'X').join();
    expect(run('Toleo hili linaanza haraka zaidi.')).toContain('say who says it');
    expect(run('Kwa mujibu wa watengenezaji, linaanza haraka zaidi.')).toBe('');
  });
});

describe('ordinary sentences are not blocked', () => {
  it('passes questions, imagined scenarios and everyday words', () => {
    for (const n of ['Je, data zako ni salama?', 'Je, inahitaji malipo? Hatujathibitisha.', 'Fikiria unalipia kodi ya nyumba kila mwezi.',
      'Tuseme unafuatilia bei na malipo ya wateja wako.', 'Kwa mfano, andika orodha ya simu za Android unazouza.', 'Fungua Windows za nyumba yako.',
      'Kwenye Settings, chaguo hili ni muhimu kwa watu wa Tanzania.']) expect(problems(scene(n, { refs: ['F1'] })), n).toBe('');
    expect(problems(scene('Katika onyesho la video, kurasa za web zilihifadhiwa.', { refs: ['F3'] }))).toBe('');
  });
  it('still blocks the same words said about the product', () => {
    expect(problems(scene('Tuseme programu hii ni bure kabisa.', { refs: ['F1'] }))).toContain('price or payment');
    expect(problems(scene('Obsidian inapatikana kwenye Android.', { refs: ['F1'] }))).toContain('device');
  });
});
