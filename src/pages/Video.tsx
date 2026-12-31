import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { zipSync } from 'fflate';
import { ApiError, download, loadBrand, q, slug, supabase, useLoad, type Brand } from '../lib';
import { FORMATS, type FormatId } from '../../shared/agents';
import { drawn, needsCapture, type ContentData, type Scene } from '../../shared/types';
import { buildCues, estimateSeconds, toSrt, toVtt } from '../../shared/subtitles';
import { drawCard, drawFrame, parseChart, renderVideo, toPng, verifyVideo, videoMime, type Check, type Look, type Visual } from '../video';
import { generateVisual, generateVoices, loadVoices, patiently, uploadVoice, type Voice } from '../assets';
import { checkQuality } from '../../shared/quality';
import { auditClaims } from '../../shared/evidence';
import { testedMedia } from '../../shared/investigation';
import { loadContent } from './Editor';
import { Badge, Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

export default function Video() {
  const { id } = useParams();
  return id ? <Produce key={id} id={id} /> : <Pick />;
}

function Pick() {
  const { data, error } = useLoad(() => q<any[]>(supabase.from('content').select('id,title,format,status').order('updated_at', { ascending: false })), []);
  return (
    <Page title="Video Production" intro="Faceless video: your visuals, charts and text with one narrator. Choose an item to produce.">
      <Problem error={error} />
      <Card>{!data ? <Loading /> : !data.length ? <Empty>Create content in the Content Studio first.</Empty> : <ul className="divide-y divide-line">{data.map(c => (
        <li key={c.id} className="py-2 flex justify-between gap-2 text-sm"><Link className="underline" to={`/video/${c.id}`}>{c.title}</Link><span><Badge>{FORMATS[c.format as FormatId].label}</Badge> <Badge>{c.status}</Badge></span></li>))}</ul>}</Card>
    </Page>
  );
}

function Produce({ id }: { id: string }) {
  const { data, error, reload } = useLoad(async () => ({
    ...(await loadContent(id)),
    brand: await loadBrand(),
    media: await q<any[]>(supabase.from('media').select('*').order('created_at', { ascending: false })),
  }), [id]);
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  return <Studio {...data} reload={reload} />;
}

function loadVisual(url: string, mime: string, credit: string): Promise<Visual> {
  return new Promise((resolve, reject) => {
    if (mime.startsWith('video/')) {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.onloadeddata = () => resolve({ video: v, credit }); v.onerror = () => reject(new Error('A video asset could not be read')); v.src = url;
    } else {
      const i = new Image(); i.onload = () => resolve({ image: i, credit }); i.onerror = () => reject(new Error('An image asset could not be read')); i.src = url;
    }
  });
}

function Studio({ content, research, media, brand, sources, others, reload }: Awaited<ReturnType<typeof loadContent>> & { media: any[]; brand: Brand; reload: () => Promise<void> }) {
  const data: ContentData = content.data;
  const scenes = data.scenes;
  const fmt = FORMATS[content.format as FormatId];
  const look: Look = { accent: content.agent === 'tech' ? brand.accent_tech : brand.accent_spatial, brand: brand.name, series: content.series ?? '' };
  const canvas = useRef<HTMLCanvasElement>(null);
  const context = useRef<AudioContext>(null);
  const abort = useRef<AbortController>(null);
  const rendering = useRef(false);
  const [voices, setVoices] = useState<(Voice | null)[]>(() => scenes.map(() => null));
  const [visuals, setVisuals] = useState<Visual[]>([]);
  const [preview, setPreview] = useState(0);
  const [progress, setProgress] = useState(0);
  const [step, setStep] = useState('');
  const [loading, setLoading] = useState(true);
  const [output, setOutput] = useState<{ url: string; ext: string; checks: Check[] }>();
  const [fallbacks, setFallbacks] = useState<string[]>([]);
  const [upload, setUpload] = useState<{ file?: File; credit: string; license: string }>({ credit: '', license: 'own' });
  const { busy, run, feedback } = useAction();
  const audio = scenes.map((_, i) => voices[i]?.buffer ?? null);
  const durations = scenes.map((s, i) => (audio[i] ? audio[i]!.duration + 0.35 : estimateSeconds(s.narration)));
  const cues = useMemo(() => buildCues(scenes.map(s => s.narration), durations), [voices, scenes]); // eslint-disable-line react-hooks/exhaustive-deps
  const approved = ['approved', 'scheduled', 'published'].includes(content.status);
  const locked = content.status === 'published';
  const ac = () => (context.current ??= new AudioContext());
  const passed = !!output && output.checks.every(c => c.ok);
  const quality = checkQuality({ agent: content.agent, format: content.format, language: content.language, title: content.title, data, sources, claims: research ? auditClaims(research.claims, sources) : [], others, testedMedia: testedMedia(research?.investigation), investigation: research?.investigation });

  const loadVisuals = (list: Scene[], library: any[]) => Promise.all(list.map(async (s, i) => {
    const m = library.find(x => x.id === s.assetId);
    if (!m) return {} as Visual;
    try {
      const blob = await q<Blob>(supabase.storage.from('media').download(m.path));
      return await loadVisual(URL.createObjectURL(blob), m.mime, m.credit);
    } catch (e: any) {
      // Left empty, so rendering stops and names the scene instead of producing a video with a hole in it.
      console.warn(`Scene ${i + 1} visual: ${e.message}`);
      return {} as Visual;
    }
  }));

  // Stored voice and pictures come back with the page; a changed script or asset reloads them.
  const signature = JSON.stringify(scenes.map(s => [s.narration, s.assetId]));
  useEffect(() => {
    let live = true;
    setLoading(true); setOutput(undefined);
    Promise.all([loadVisuals(scenes, media), loadVoices(content, scenes, ac())])
      .then(([v, a]) => { if (live) { setVisuals(v); setVoices(a); setLoading(false); } })
      .catch(e => { if (live) { setLoading(false); void run('load', async () => { throw e; }); } });
    return () => { live = false; };
  }, [signature, content.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = canvas.current;
    if (!c || rendering.current || !scenes[preview]) return;
    c.width = fmt.w; c.height = fmt.h;
    drawFrame(c.getContext('2d')!, fmt.w, fmt.h, scenes[preview], visuals[preview] ?? {}, look, buildCues([scenes[preview].narration], [1])[0]?.text ?? '', (preview + 1) / scenes.length);
  });
  useEffect(() => () => { abort.current?.abort(); void context.current?.close(); }, []);

  const saveScenes = async (next: Scene[]) => {
    await q(supabase.from('content').update({ data: { ...data, scenes: next } }).eq('id', content.id));
    await reload();
  };
  const patch = (i: number, p: Partial<Scene>) => saveScenes(scenes.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const setVoice = (i: number, v: Voice) => setVoices(a => scenes.map((_, k) => (k === i ? v : a[k] ?? null)));

  /** Gives every scene without a picture (or chart) one of its own. A scene whose picture fails gets a labelled text card. */
  const makeVisuals = async () => {
    const next = [...scenes];
    const used = media.filter(m => next.some(s => s.assetId === m.id)).map(m => m.name);
    const failed: string[] = [];
    // Saving a change sends approved work back to draft, so a failure alone must never save anything there.
    const frozen = !['draft', 'pending'].includes(content.status);
    let changed = false, spent = '';
    try {
      for (const [i, s] of next.entries()) {
        if (s.assetId || parseChart(s.chart).length || drawn(s)) continue;
        setStep(`Generating visuals: scene ${i + 1} of ${next.length}`);
        try {
          if (spent) throw new Error(spent);
          const made = await patiently(() => generateVisual(content, s, used));
          used.push(made.source); next[i] = { ...s, assetId: made.id, card: undefined }; changed = true;
        } catch (e: any) {
          if (e instanceof ApiError && e.code === 'quota_daily') spent = e.message;
          failed.push(`Scene ${i + 1}: ${e.message}`);
          if (!frozen) { next[i] = { ...s, card: true }; changed = true; }
        }
      }
    } finally { if (changed) await saveScenes(next); }
    if (frozen && failed.length) throw new Error(`${failed.join(' ')} This item is ${content.status}, so it was left as it is.`);
    setFallbacks(failed);
    return next;
  };
  const makeVoices = () => generateVoices(content, scenes, voices, ac(), setVoice, setStep);

  /** Everything that must be true before recording starts. */
  const problems = (list: Scene[], pics: Visual[], sound: (Voice | null)[]) => {
    const out: string[] = [];
    if (!list.length) out.push('There are no scenes.');
    if (!videoMime()) out.push('This browser cannot export video. Use a current Chrome or Edge.');
    list.forEach((s, i) => {
      const n = `Scene ${i + 1}`;
      if (!s.silent && !s.narration.trim()) out.push(`${n} has no narration. Write it, or mark the scene as intentionally silent.`);
      if (!s.silent && s.narration.trim() && !sound[i]) out.push(`${n} has no voiceover.`);
      // A text card is a deliberate stand-in; a scene that should have a file must have it.
      if (!parseChart(s.chart).length && !pics[i]?.image && !pics[i]?.video && !drawn(s) && !(s.card && !s.assetId)) out.push(`${n} has no visual.`);
    });
    return out;
  };

  const render = async (list: Scene[], pics: Visual[], sound: (Voice | null)[]) => {
    setStep('Synchronising scenes');
    const found = problems(list, pics, sound);
    if (found.length) throw new Error(found.join(' '));
    const buffers = list.map((s, i) => (s.silent ? null : sound[i]?.buffer ?? null));
    const lengths = list.map((s, i) => (buffers[i] ? buffers[i]!.duration + 0.35 : estimateSeconds(s.narration)));
    const timing = buildCues(list.map(s => (s.silent ? '' : s.narration)), lengths);
    abort.current = new AbortController();
    setOutput(undefined);
    rendering.current = true;
    let wake: { release(): Promise<void> } | undefined;
    try {
      canvas.current!.width = fmt.w; canvas.current!.height = fmt.h;
      setStep('Rendering video');
      // A long render must not be interrupted by the screen going to sleep.
      wake = await (navigator as any).wakeLock?.request('screen').catch(() => undefined);
      const r = await renderVideo({ canvas: canvas.current!, scenes: list, visuals: pics, audio: buffers, durations: lengths, cues: timing, look, context: ac(), onProgress: setProgress, signal: abort.current.signal });
      setStep('Running quality checks');
      const checks = await verifyVideo(r.blob, { scenes: list, audio: buffers, durations: lengths, context: ac(), w: fmt.w, h: fmt.h });
      setOutput({ url: URL.createObjectURL(r.blob), ext: r.ext, checks });
      if (checks.some(c => !c.ok)) throw new Error('The video failed a quality check. See the list under the player.');
    } finally { rendering.current = false; void wake?.release(); }
    return 'Ready for approval. Watch it before you export.';
  };

  const produce = async () => {
    await ac().resume(); // must follow the click directly or the browser keeps audio paused
    // Visuals are made even when the voice service refuses, so one limit does not block both.
    let voiceError: Error | undefined;
    const sound = await makeVoices().catch((e: Error) => { voiceError = e; return voices; });
    const list = await makeVisuals();
    if (voiceError) throw new Error(`Voiceover stopped: ${voiceError.message} The visuals are saved.`);
    const library = await q<any[]>(supabase.from('media').select('*'));
    const pics = await loadVisuals(list, library);
    setVisuals(pics);
    return render(list, pics, sound);
  };

  const image = () => visuals.find(v => v.image)?.image;
  const thumbnail = async () => {
    const c = document.createElement('canvas');
    drawCard(c, 1280, 720, { kicker: content.series ?? brand.name, title: data.thumbnail.headline || content.title }, look, image());
    download(`${slug(content.title)}-thumbnail.png`, await toPng(c));
  };
  const carousel = async () => {
    const files: Record<string, Uint8Array> = {};
    const c = document.createElement('canvas');
    for (const [i, s] of data.carousel.entries()) {
      drawCard(c, 1080, 1350, { kicker: content.series ?? brand.name, title: s.title, body: s.body, page: `${i + 1}/${data.carousel.length}` }, look);
      files[`slide-${String(i + 1).padStart(2, '0')}.png`] = new Uint8Array(await (await toPng(c)).arrayBuffer());
    }
    download(`${slug(content.title)}-carousel.zip`, zipSync(files), 'application/zip');
  };
  const credits = () => scenes.flatMap((s, i) => {
    const m = media.find(x => x.id === s.assetId);
    if (!m) return [];
    const link = /^https:/.test(m.name) ? ` ${m.name}` : '';
    return [`Scene ${i + 1}: ${m.credit}${link}`];
  });
  const scriptText = () => [content.title, '', ...scenes.map((s, i) => `SCENE ${i + 1}: ${s.heading}\nVisual: ${s.visual}\n${s.narration}\n`), 'SOURCES', ...sources.map((s: any) => `${s.ref} ${s.title} ${s.url}`), '', 'IMAGE CREDITS (copy into the video description)', ...credits()].join('\n');

  const working = !!busy || loading;
  const state = busy === 'produce' || busy === 'render' || busy === 'tts' || busy === 'pictures' ? step : loading ? 'Loading saved voice and visuals' : '';

  return (
    <Page title="Video Production" intro={`${content.title} (${fmt.label}, ${fmt.w}×${fmt.h})`} actions={<Link className="border border-line bg-white rounded px-3 py-1.5 text-sm" to={`/studio/${content.id}`}>Edit script</Link>}>
      {feedback}
      {!scenes.length ? <Empty>This item has no scenes. Add them in the editor.</Empty> :
      <div className="grid lg:grid-cols-[1fr_340px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <Card title="1. Produce the video">
            <p className="text-xs text-muted mb-2">One button generates the missing voiceover and visuals, renders, and checks the file. Rendering runs in real time: keep this tab in front.</p>
            <div className="flex flex-wrap gap-2 items-center">
              <Button disabled={working || locked} onClick={() => run('produce', produce)}>Produce video</Button>
              <Button variant="quiet" disabled={working} onClick={() => run('tts', async () => { await ac().resume(); await makeVoices(); return 'Voiceover ready. Listen to each scene.'; })}>Generate voiceover</Button>
              <Button variant="quiet" disabled={working || locked} onClick={() => run('pictures', async () => { const list = await makeVisuals(); return list.some(s => s.card && !s.assetId) ? 'Some pictures failed and use a text card. See the reasons below.' : 'Visuals ready. Check that each one fits its scene.'; })}>Generate visuals</Button>
            </div>
            {scenes.some((s, i) => !s.silent && s.narration.trim() && !voices[i]) && !loading && <p className="text-xs text-muted mt-2">Voice needed for {scenes.filter((s, i) => !s.silent && s.narration.trim() && !voices[i]).length} scene(s): about one provider request each. The free Gemini voice allows only a small number a day (about 10), so a long video can take several days; Azure's free tier or your own recording avoids that. Saved audio is reused.</p>}
            {fallbacks.length > 0 && <ul className="text-sm text-amber-800 mt-2" aria-label="Picture failures">{fallbacks.map(f => <li key={f}>{f} A text card is used.</li>)}</ul>}
            {state && <p role="status" aria-live="polite" className="text-sm mt-2">{state}{busy && step === 'Rendering video' ? ` ${Math.round(progress * 100)}%` : ''}</p>}
          </Card>
          <Card title="2. Scenes">
            <ul className="divide-y divide-line">{scenes.map((s, i) => {
              const m = media.find(x => x.id === s.assetId);
              return (
              <li key={i} className="py-3 space-y-2">
                <button className="text-left text-sm font-semibold underline cursor-pointer" onClick={() => setPreview(i)}>Scene {i + 1}: {s.heading || '(no heading)'}</button>
                <p className="text-sm">{s.narration}</p>
                <p className="text-xs text-muted">Visual plan: {s.visual || 'none written'}</p>
                {needsCapture(s) && <p className="text-xs text-amber-800">This scene should show the real product. Upload a screenshot or recording and choose it here; until then only the on-screen points are shown.</p>}
                <p className="text-xs">
                  <Badge tone={voices[i] ? 'good' : 'plain'}>{voices[i] ? `Voice: ${voices[i]!.provider}, ${voices[i]!.buffer.duration.toFixed(1)} s` : s.silent ? 'Silent by choice' : 'No voice yet'}</Badge>{' '}
                  <Badge tone={m || parseChart(s.chart).length ? 'good' : 'plain'}>{m ? m.credit : parseChart(s.chart).length ? 'Chart' : drawn(s) ? `${s.visualType === 'diagram' ? 'Diagram' : 'List'}: ${s.points!.join(' · ')}` : s.card ? 'Text card (no picture)' : 'No visual yet'}</Badge>{s.refs?.length ? <> <Badge>Evidence {s.refs.join(', ')}</Badge></> : null}
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <Field label="Visual asset"><select value={s.assetId ?? ''} disabled={working || locked} onChange={e => run('as', () => patch(i, { assetId: e.target.value || undefined }))}>
                    <option value="">None (chart or generate)</option>{media.filter(x => x.agent === content.agent).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                  <Field label="Or upload your own voice"><input type="file" accept="audio/*" disabled={working} onChange={e => { const f = e.target.files?.[0]; if (f) run('up', async () => setVoice(i, await uploadVoice(content, s.narration, f, ac()))); }} /></Field>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {voices[i] && <Button variant="quiet" onClick={() => { const n = ac().createBufferSource(); n.buffer = voices[i]!.buffer; n.connect(ac().destination); void ac().resume(); n.start(); }}>Play voice</Button>}
                  <Button variant="quiet" disabled={working || locked} onClick={() => run('pictures', async () => { setStep(`Generating visuals: scene ${i + 1} of ${scenes.length}`); const made = await generateVisual(content, s, media.map(x => x.name)); await patch(i, { assetId: made.id, card: undefined }); })}>New picture</Button>
                  <Button variant="quiet" disabled={working || locked} onClick={() => run('pictures', async () => { setStep(`Generating visuals: scene ${i + 1} of ${scenes.length}`); const made = await generateVisual(content, s, [], true); await patch(i, { assetId: made.id, card: undefined }); })}>AI illustration</Button>
                  <label className="flex gap-1 text-xs items-center"><input type="checkbox" checked={!!s.silent} disabled={working || locked} onChange={e => run('as', () => patch(i, { silent: e.target.checked || undefined }))} />Intentionally silent</label>
                </div>
              </li>); })}</ul>
            {content.status !== 'draft' && !locked && <p className="text-xs text-muted">Changing a visual returns the item to draft for re-approval.</p>}
          </Card>
          <Card title="Add your own visual">
            <p className="text-xs text-muted mb-2">Screen recordings, maps, satellite images, charts or licensed media. Record who made it. Never upload someone else's video without permission.</p>
            <div className="grid sm:grid-cols-3 gap-2 items-end">
              <Field label="Image or video (max 50 MB)"><input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" onChange={e => setUpload({ ...upload, file: e.target.files?.[0] })} /></Field>
              <Field label="Credit line"><input value={upload.credit} onChange={e => setUpload({ ...upload, credit: e.target.value })} placeholder="e.g. Screen recording: FMHQ" /></Field>
              <Field label="Rights"><select value={upload.license} onChange={e => setUpload({ ...upload, license: e.target.value })}><option value="own">My own work</option><option value="licensed">Licensed / permission</option><option value="public_domain">Public domain</option><option value="cc">Creative Commons</option><option value="generated">Generated by me</option></select></Field>
            </div>
            <Button className="mt-2" disabled={!upload.file || !upload.credit.trim() || !!busy} onClick={() => run('m', async () => {
              const f = upload.file!;
              if (f.size > 50 * 1024 * 1024) throw new Error('File is larger than 50 MB');
              const path = `${content.agent}/${crypto.randomUUID()}-${slug(f.name)}`;
              await q(supabase.storage.from('media').upload(path, f, { contentType: f.type }));
              await q(supabase.from('media').insert({ agent: content.agent, content_id: content.id, name: f.name, path, mime: f.type, credit: upload.credit, license: upload.license }));
              await reload(); return 'Asset uploaded. Choose it in a scene.';
            })}>Upload</Button>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="3. Preview, check and export">
            <canvas ref={canvas} className="w-full max-h-[70vh] object-contain border border-line" aria-label="Video preview" />
            <p className="text-xs text-muted mt-2">{(t => `${Math.floor(t / 60)} min ${Math.round(t % 60)} s${voices.every((v, i) => v || scenes[i]?.silent) ? ', measured from the audio' : ', estimated'}. Rendering takes the same time.`)(durations.reduce((a, b) => a + b, 0))}</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <Button disabled={working} onClick={() => run('render', async () => { await ac().resume(); return render(scenes, visuals, voices); })}>{busy === 'render' ? `Rendering ${Math.round(progress * 100)}%` : 'Render video'}</Button>
              {(busy === 'render' || busy === 'produce') && step === 'Rendering video' && <Button variant="danger" onClick={() => abort.current?.abort()}>Cancel</Button>}
            </div>
            {output && <div className="mt-3"><video controls src={output.url} className="w-full max-h-[60vh]" />
              <ul className="text-xs mt-2 space-y-0.5" aria-label="Quality checks">{output.checks.map(c => <li key={c.label} className={c.ok ? '' : 'text-red-800'}>{c.ok ? '✓' : '✗'} {c.label}: {c.detail}</li>)}</ul>
              {!passed ? <p className="text-sm text-red-800 mt-2">Not exportable until every check passes.</p>
                : approved ? <a className="inline-block mt-2 bg-ink text-paper rounded px-3 py-1.5 text-sm" href={output.url} download={`${slug(content.title)}.${output.ext}`}>Export {output.ext.toUpperCase()}</a>
                  : <div className="mt-2">
                    <p className="text-sm text-amber-800">Preview only. Approve to export.</p>
                    {quality.blockers.map(b => <p key={b} className="text-sm text-red-800">{b}</p>)}
                    <Button className="mt-1" disabled={!!busy || quality.blockers.length > 0} onClick={() => run('a', async () => { await q(supabase.from('content').update({ status: 'approved', quality }).eq('id', content.id)); await reload(); return 'Approved. You can export now.'; })}>Approve video</Button>
                  </div>}</div>}
          </Card>
          <Card title="4. Subtitles, script and images">
            <div className="flex flex-wrap gap-2">
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}.srt`, toSrt(cues))}>SRT subtitles</Button>
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}.vtt`, toVtt(cues))}>VTT</Button>
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}-script.txt`, scriptText())}>Script</Button>
              <Button variant="quiet" onClick={() => run('th', thumbnail)}>Thumbnail PNG</Button>
              <Button variant="quiet" disabled={!data.carousel.length} onClick={() => run('ca', carousel)}>Carousel ZIP</Button>
            </div>
            <p className="text-xs text-muted mt-2">{voices.some(Boolean) ? 'Subtitle timing follows the voiceover.' : 'Timing is estimated until you add a voiceover.'} The script file lists the image credits.</p>
          </Card>
        </div>
      </div>}
    </Page>
  );
}
