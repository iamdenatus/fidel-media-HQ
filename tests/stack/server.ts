// TEST ONLY. Stands in for Supabase Auth/Storage and Cloudflare so the real app, real SQL policies
// (via PostgREST) and real API code can be exercised locally. External providers return fixtures.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SignJWT, jwtVerify } from 'jose';
import { handle } from '../../server/router';

const SECRET = new TextEncoder().encode('test-only-secret-test-only-secret-32+');
const PORT = 8788, REST = 'http://127.0.0.1:3000';
const users: Record<string, string> = { 'owner@test.local': '11111111-1111-1111-1111-111111111111', 'intruder@test.local': '22222222-2222-2222-2222-222222222222' };
const files = new Map<string, { body: Buffer; type: string }>();
const realFetch = globalThis.fetch;

const reply = (b: unknown) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { headers: { 'content-type': typeof b === 'string' ? 'text/xml' : 'application/json' } });
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  const h = new URL(url).hostname;
  if (PRODUCE && h.endsWith('tts.speech.microsoft.com') && existsSync('/tmp/fmhq-no-voice')) return new Response(JSON.stringify({ error: { message: 'quota', details: [{ violations: [{ quotaId: 'RequestsPerDay', quotaValue: '10' }] }] } }), { status: 429 });
  if (PRODUCE && h.endsWith('tts.speech.microsoft.com')) return new Response(new Uint8Array(speech(String(init.body))));
  if (PRODUCE && h === 'commons.wikimedia.org') return reply({ query: { pages: { 1: { index: 1, title: 'File:Obsidian graph view.png', imageinfo: [{ url: 'https://upload.wikimedia.org/x.jpg', width: 1600, mime: 'image/png', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Obsidian_graph_view.png', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a>Fixture Author</a>' } } }] } } } });
  if (PRODUCE && h === 'upload.wikimedia.org') return new Response(new Uint8Array(picture()), { headers: { 'content-type': 'image/jpeg' } });
  if (h.endsWith('wikipedia.org')) return reply({ query: { pages: { 1: { index: 1, title: 'QGIS', fullurl: `https://${h}/wiki/QGIS`, extract: 'QGIS is a free and open-source geographic information system used to view, edit and analyse geospatial data.' } } } });
  if (h === 'api.crossref.org') return reply({ message: { items: [{ title: ['Fixture paper on QGIS'], URL: 'https://doi.org/10.0000/fixture', issued: { 'date-parts': [[2024]] } }] } });
  if (h === 'api.github.com') return reply({ items: [{ full_name: 'qgis/QGIS', html_url: 'https://github.com/qgis/QGIS', description: 'Fixture', stargazers_count: 1, pushed_at: '2026-12-01' }] });
  if (h === 'hn.algolia.com') return reply({ hits: [{ title: 'Fixture story', url: 'https://example.org/story', points: 10, num_comments: 2, created_at: '2026-12-01' }] });
  if (h === 'itunes.apple.com') return reply({ results: [] });
  if (h === 'science.nasa.gov') return reply('<rss><item><title>Fixture QGIS map</title><link>https://science.nasa.gov/x</link><description>d</description></item></rss>');
  throw new Error('No fixture for ' + h);
}) as typeof fetch;

// PRODUCE=1 also stands in for Azure Speech (offline espeak-ng), Wikimedia Commons and Workers AI.
const PRODUCE = !!process.env.PRODUCE;
const speech = (ssml: string) => {
  const words = ssml.replace(/<[^>]*>/g, ' ').trim();
  const wav = execFileSync('espeak-ng', ['-v', 'sw', '--stdout', words], { maxBuffer: 50e6 });
  return execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'mp3', 'pipe:1'], { input: wav, maxBuffer: 50e6 });
};
let pictures = 0;
const picture = () => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=1024x1024:rate=1,hue=h=${(pictures++ * 67) % 360}`, '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']);
const fakeAI = {
  async run(model: string, input: any) {
    // TEST ONLY switches: a file in /tmp makes pictures fail like a used-up allowance.
    if (model.includes('flux') && existsSync('/tmp/fmhq-no-pictures')) throw new Error('4006: you have used up your daily free allocation of 10,000 neurons');
    if (model.includes('flux')) return { image: picture().toString('base64') };
    const system = input.messages[0].content as string, note = input.messages[1].content as string;
    if (system.includes('strict fact checker')) return { response: { issues: note.includes('ni bure kabisa') ? [{ quote: 'ni bure kabisa', problem: 'No evidence says it is free.' }] : [], scores: { explanation: 80, engagement: 75, originality: 70 } } };
    if (system.includes('then plan the video')) return { response: longPlan };
    if (system.includes('writing ONE section') || system.includes('You are writing ONE')) return { response: longSection(note) };
    if (system.includes('reading source pages closely')) return { response: { claims: [] } };
    if (system.includes("Rewrite the video's titles")) return { response: {} };
    if (system.includes('You write for FIDEL MEDIA HQ')) return { response: draft(note) };
    return { response: { query: /Obsidian/.test(note) && /Graph/.test(note) ? 'Obsidian graph' : '', prompt: 'fixture' } };
  },
};

// The first draft has the faults seen live (a price claim, combined ids); the rewrite removes the claim.
const draft = (note: string) => ({
  value: 'Jinsi ya kuunganisha notes zako kwa link na template',
  titles: ['Unganisha mawazo yako'], caption: 'Unganisha mawazo yako kwa link.', hashtags: ['#Obsidian'], linkedin: 'Njia ya kuunganisha notes.', carousel: [], thumbnail: { headline: 'Unganisha notes', concept: 'c' },
  scenes: [
    { refs: [], recording: '', heading: 'Mawazo yaliyotawanyika', narration: 'Je, mawazo yako yamesambaa kila mahali na huwezi kuyapata unapoyahitaji? Tuseme wewe ni mwanafunzi.', visual: 'Desk' },
    { refs: ['F1'], recording: 'F1', heading: 'Andika link', narration: 'Katika majaribio yetu, tuliandika [[Msimbazi]] kwenye note na ikabaki kama maandishi.', visual: 'Link' },
    { refs: ['F2, F4'], recording: 'F2, F4', heading: 'Template', narration: note.includes('This is a second draft') ? 'Fungua Settings, kisha Files and links, uchague template. Jaribu leo.' : 'Fungua Settings, kisha Files and links, uchague template. Programu hii ni bure kabisa.', visual: 'Settings' },
  ],
});
// Long-form stand-in: LONG_FIXTURE=file.json ({plan, sections}) replays a script captured elsewhere.
const long = process.env.LONG_FIXTURE ? JSON.parse(readFileSync(process.env.LONG_FIXTURE, 'utf8')) : null;
const longPlan = long?.plan ?? { question: 'Obsidian inasaidiaje kuunganisha notes?', structure: 'explainer', unknowns: [], value: 'Jinsi ya kuunganisha notes zako kwa link', titles: ['Unganisha mawazo yako'], caption: 'Unganisha mawazo yako kwa link.', hashtags: ['#Obsidian'], linkedin: 'Njia ya kuunganisha notes.', thumbnail: { headline: 'Unganisha notes', concept: 'c' }, sections: ['Mwanzo', 'Jinsi inavyofanya kazi', 'Hitimisho'].map(title => ({ title, goal: title, points: [title], refs: [] })) };
const longSection = (note: string) => {
  const n = Number(note.match(/(\d+)\. [^\n]*<-- write this one/)?.[1] ?? 0) || Number((note.match(/This section's points:\n- (.*)/)?.[1] ?? '').length && 1);
  const title = note.match(/This section's points:\n- (.*)/)?.[1] ?? '';
  const i = longPlan.sections.findIndex((s: any) => (s.points?.[0] ?? '') === title);
  if (long) return { scenes: long.sections[i < 0 ? n - 1 : i] };
  const say = [['Mwanafunzi ana notes mia moja na hawezi kupata wazo alilohitaji jana usiku.', 'Hapo ndipo link zinapoanza kuwa na maana.'], ['Unaandika jina la note ndani ya mabano mawili, na Obsidian inaunda njia ya kwenda huko.', 'Note mbili sasa zinajuana.'], ['Jibu la swali letu ni rahisi: link zinageuza mafaili kuwa mtandao wa mawazo.', 'Anza na note mbili leo, na uziunganishe kwa mkono wako.']][Math.max(0, i)];
  return { scenes: say.map((narration, k) => ({ refs: [], recording: '', heading: longPlan.sections[Math.max(0, i)].title, narration: `${narration} ${'Mfano huu unaeleza hatua moja kwa utulivu na kwa lugha ya kawaida. '.slice(0, k ? 0 : 200)}`.trim(), visual: 'Card', visualType: k ? 'diagram' : 'image', points: k ? ['Andika note', 'Weka link', 'Fuata njia'] : [] })) };
};
const sql = (q: string) => execFileSync('psql', ['-h', '/tmp', '-p', '5439', '-U', 'postgres', '-d', 'fmhq', '-tAc', q]).toString();
const token = (email: string) => new SignJWT({ role: 'authenticated', email }).setProtectedHeader({ alg: 'HS256' }).setSubject(users[email]).setExpirationTime('2h').sign(SECRET);
const userOf = async (auth?: string) => {
  try { const { payload } = await jwtVerify(auth!.slice(7), SECRET); return { id: payload.sub, email: payload.email, aud: 'authenticated', role: 'authenticated' }; } catch { return null; }
};

http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url!, 'http://127.0.0.1:' + PORT);
  const p = url.pathname;
  const send = (status: number, data: any, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data)); };
  try {
    if (p === '/config.js') return send(200, `window.FMHQ_CONFIG={url:"http://127.0.0.1:${PORT}",anonKey:"anon-test"}`, 'application/javascript');
    if (p === '/auth/v1/token') {
      const b = JSON.parse(body.toString());
      const email = b.email ?? b.refresh_token;
      if (!users[email] || (url.searchParams.get('grant_type') === 'password' && b.password !== 'test-password')) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
      sql(`insert into auth.users(id,email) values ('${users[email]}','${email}') on conflict do nothing`);
      const access_token = await token(email);
      return send(200, { access_token, refresh_token: email, token_type: 'bearer', expires_in: 7200, expires_at: Math.floor(Date.now() / 1000) + 7200, user: await userOf('Bearer ' + access_token) });
    }
    if (p === '/auth/v1/user') { const u = await userOf(req.headers.authorization); return u ? send(200, u) : send(401, { message: 'bad token' }); }
    if (p === '/auth/v1/logout') return send(204, '');
    if (p.startsWith('/storage/v1/object/list/')) {
      const bucket = p.split('/').pop()!, q = JSON.parse(body.toString());
      const prefix = `${bucket}/${q.prefix}/`;
      return send(200, [...files.keys()].filter(k => k.startsWith(prefix)).map(k => ({ name: k.slice(prefix.length) })));
    }
    if (p.startsWith('/storage/v1/object/') && req.method === 'DELETE') {
      const bucket = p.split('/').pop()!;
      for (const k of JSON.parse(body.toString()).prefixes) files.delete(`${bucket}/${k}`);
      return send(200, []);
    }
    if (p.startsWith('/storage/v1/object/')) {
      if (!(await userOf(req.headers.authorization))) return send(401, {});
      const key = p.replace('/storage/v1/object/', '').replace(/^authenticated\//, '');
      if (req.method === 'POST' || req.method === 'PUT') {
        const form = await new Response(new Uint8Array(body), { headers: { 'content-type': req.headers['content-type']! } }).formData().catch(() => null);
        const f = form ? ([...form.values()].find(v => typeof v !== 'string') as File) : null;
        files.set(key, { body: f ? Buffer.from(await f.arrayBuffer()) : body, type: f?.type ?? String(req.headers['content-type']) });
        return send(200, { Key: key });
      }
      const f = files.get(key); return f ? send(200, f.body, f.type) : send(404, {});
    }
    if (p.startsWith('/rest/v1/')) {
      const headers: Record<string, string> = {};
      for (const k of ['authorization', 'content-type', 'prefer', 'accept', 'range', 'range-unit', 'content-profile', 'accept-profile']) if (req.headers[k]) headers[k] = String(req.headers[k]);
      if (headers.authorization === 'Bearer anon-test') delete headers.authorization;
      const r = await realFetch(REST + p.slice(8) + url.search, { method: req.method, headers, body: body.length ? body : undefined });
      return send(r.status, Buffer.from(await r.arrayBuffer()), r.headers.get('content-type') ?? 'application/json');
    }
    if (p.startsWith('/api/')) {
      const r = await handle(new Request(url, { method: req.method, headers: req.headers as any, body: body.length ? body : undefined }), { SUPABASE_URL: 'http://127.0.0.1:' + PORT, SUPABASE_ANON_KEY: 'anon-test', ...(PRODUCE ? { AI: fakeAI, AZURE_SPEECH_KEY: 'test', AZURE_SPEECH_REGION: 'eastus' } : {}) });
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const file = 'dist' + (p !== '/' && existsSync('dist' + p) ? p : '/index.html');
    send(200, readFileSync(file), { js: 'application/javascript', css: 'text/css', html: 'text/html' }[file.split('.').pop()!] ?? 'application/octet-stream');
  } catch (e: any) { console.error(p, e.message); send(500, { error: e.message }); }
}).listen(PORT, () => console.log('test stack on ' + PORT));
