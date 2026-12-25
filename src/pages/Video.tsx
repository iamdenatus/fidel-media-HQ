import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { zipSync } from 'fflate';
import { apiRaw, download, loadBrand, q, slug, supabase, useLoad, type Brand } from '../lib';
import { FORMATS, type FormatId } from '../../shared/agents';
import type { ContentData } from '../../shared/types';
import { buildCues, estimateSeconds, toSrt, toVtt } from '../../shared/subtitles';
import { drawCard, drawFrame, renderVideo, toPng, type Look, type Visual } from '../video';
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

function Studio({ content, media, brand, sources, reload }: Awaited<ReturnType<typeof loadContent>> & { media: any[]; brand: Brand; reload: () => Promise<void> }) {
  const data: ContentData = content.data;
  const scenes = data.scenes;
  const fmt = FORMATS[content.format as FormatId];
  const look: Look = { accent: content.agent === 'tech' ? brand.accent_tech : brand.accent_spatial, brand: brand.name, series: content.series ?? '' };
  const canvas = useRef<HTMLCanvasElement>(null);
  const context = useRef<AudioContext>(null);
  const abort = useRef<AbortController>(null);
  const [audio, setAudio] = useState<(AudioBuffer | null)[]>(() => scenes.map(() => null));
  const [voice, setVoice] = useState('');
  const [visuals, setVisuals] = useState<Visual[]>([]);
  const [preview, setPreview] = useState(0);
  const [progress, setProgress] = useState(0);
  const [output, setOutput] = useState<{ url: string; ext: string }>();
  const [upload, setUpload] = useState<{ file?: File; credit: string; license: string }>({ credit: '', license: 'own' });
  const { busy, run, feedback } = useAction();
  const durations = scenes.map((s, i) => (audio[i] ? audio[i]!.duration + 0.35 : estimateSeconds(s.narration)));
  const cues = useMemo(() => buildCues(scenes.map(s => s.narration), durations), [audio, scenes]); // eslint-disable-line react-hooks/exhaustive-deps
  const approved = ['approved', 'scheduled', 'published'].includes(content.status);
  const ac = () => (context.current ??= new AudioContext());

  useEffect(() => {
    let live = true;
    Promise.all(scenes.map(async s => {
      const m = media.find(x => x.id === s.assetId);
      if (!m) return {};
      const blob = await q<Blob>(supabase.storage.from('media').download(m.path));
      return loadVisual(URL.createObjectURL(blob), m.mime, m.credit);
    })).then(v => live && setVisuals(v)).catch(e => { if (live) void run('v', async () => { throw e; }); });
    return () => { live = false; };
  }, [media, content.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = canvas.current;
    if (!c || busy === 'render' || !scenes[preview]) return;
    c.width = fmt.w; c.height = fmt.h;
    drawFrame(c.getContext('2d')!, fmt.w, fmt.h, scenes[preview], visuals[preview] ?? {}, look, buildCues([scenes[preview].narration], [1])[0]?.text ?? '', (preview + 1) / scenes.length);
  });
  useEffect(() => () => { abort.current?.abort(); void context.current?.close(); }, []);

  const decode = async (i: number, buf: ArrayBuffer) => {
    const decoded = await ac().decodeAudioData(buf).catch(() => { throw new Error('That audio could not be decoded'); });
    setAudio(a => a.map((x, k) => (k === i ? decoded : x)));
  };
  const assign = async (i: number, assetId: string) => {
    const next = { ...data, scenes: scenes.map((s, k) => (k === i ? { ...s, assetId: assetId || undefined } : s)) };
    await q(supabase.from('content').update({ data: next }).eq('id', content.id));
    await reload();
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
  const scriptText = () => [content.title, '', ...scenes.map((s, i) => `SCENE ${i + 1}: ${s.heading}\nVisual: ${s.visual}\n${s.narration}\n`), 'SOURCES', ...sources.map((s: any) => `${s.ref} ${s.title} ${s.url}`)].join('\n');

  return (
    <Page title="Video Production" intro={`${content.title} (${fmt.label}, ${fmt.w}×${fmt.h})`} actions={<Link className="border border-line bg-white rounded px-3 py-1.5 text-sm" to={`/studio/${content.id}`}>Edit script</Link>}>
      {feedback}
      {!scenes.length ? <Empty>This item has no scenes. Add them in the editor.</Empty> :
      <div className="grid lg:grid-cols-[1fr_340px] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <Card title="1. Scenes, visuals and voiceover">
            <div className="flex flex-wrap gap-2 mb-3 items-center">
              <Button disabled={!!busy} onClick={() => run('tts', async () => {
                for (const [i, s] of scenes.entries()) {
                  if (!s.narration.trim()) continue;
                  const res = await apiRaw('tts', { text: s.narration, language: content.language });
                  setVoice(res.headers.get('x-voice') ?? '');
                  await decode(i, await res.arrayBuffer());
                }
                return 'Voiceover ready. Listen to each scene before rendering.';
              })}>{busy === 'tts' ? 'Generating voice…' : 'Generate voiceover'}</Button>
              {voice && <Badge tone="good">{voice}</Badge>}
            </div>
            <ul className="divide-y divide-line">{scenes.map((s, i) => (
              <li key={i} className="py-3 space-y-2">
                <button className="text-left text-sm font-semibold underline cursor-pointer" onClick={() => setPreview(i)}>Scene {i + 1}: {s.heading || '(no heading)'}</button>
                <p className="text-sm">{s.narration}</p>
                <p className="text-xs text-muted">Visual plan: {s.visual || 'text card'}</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <Field label="Visual asset"><select value={s.assetId ?? ''} disabled={!!busy || content.status === 'published'} onChange={e => run('as', () => assign(i, e.target.value))}>
                    <option value="">Text card or chart</option>{media.filter(m => m.agent === content.agent).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
                  <Field label="Or upload your own voice"><input type="file" accept="audio/*" onChange={e => { const f = e.target.files?.[0]; if (f) run('up', async () => { await decode(i, await f.arrayBuffer()); setVoice('your recording'); }); }} /></Field>
                </div>
                {audio[i] && <div className="flex gap-2 items-center"><Button variant="quiet" onClick={() => { const n = ac().createBufferSource(); n.buffer = audio[i]; n.connect(ac().destination); void ac().resume(); n.start(); }}>Play voice</Button><span className="text-xs text-muted">{audio[i]!.duration.toFixed(1)} s</span></div>}
              </li>))}</ul>
            {content.status !== 'draft' && <p className="text-xs text-muted">Changing a visual returns the item to draft for re-approval.</p>}
          </Card>
          <Card title="Add a visual asset">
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
          <Card title="2. Preview and render">
            <canvas ref={canvas} className="w-full max-h-[70vh] object-contain border border-line" aria-label="Video preview" />
            <p className="text-xs text-muted mt-2">About {Math.round(durations.reduce((a, b) => a + b, 0))} seconds. Rendering runs in real time; keep this tab in front.</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <Button disabled={!!busy} onClick={() => run('render', async () => {
                const missing = scenes.filter((s, i) => s.narration.trim() && !audio[i]).length;
                if (missing && !confirm(`${missing} scene(s) have no voiceover and will be silent. Render anyway?`)) return;
                abort.current = new AbortController();
                setOutput(undefined);
                const r = await renderVideo({ canvas: canvas.current!, scenes, visuals, audio, durations, cues, look, context: ac(), onProgress: setProgress, signal: abort.current.signal });
                setOutput({ url: URL.createObjectURL(r.blob), ext: r.ext });
                return 'Render finished. Watch it below before you export.';
              })}>{busy === 'render' ? `Rendering ${Math.round(progress * 100)}%` : 'Render video'}</Button>
              {busy === 'render' && <Button variant="danger" onClick={() => abort.current?.abort()}>Cancel</Button>}
            </div>
            {output && <div className="mt-3"><video controls src={output.url} className="w-full max-h-[60vh]" />
              {approved ? <a className="inline-block mt-2 bg-ink text-paper rounded px-3 py-1.5 text-sm" href={output.url} download={`${slug(content.title)}.${output.ext}`}>Export {output.ext.toUpperCase()}</a>
                : <p className="text-sm text-amber-800 mt-2">Preview only. <Link className="underline" to={`/studio/${content.id}`}>Approve the content</Link> to export the video.</p>}</div>}
          </Card>
          <Card title="3. Subtitles, script and images">
            <div className="flex flex-wrap gap-2">
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}.srt`, toSrt(cues))}>SRT subtitles</Button>
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}.vtt`, toVtt(cues))}>VTT</Button>
              <Button variant="quiet" onClick={() => download(`${slug(content.title)}-script.txt`, scriptText())}>Script</Button>
              <Button variant="quiet" onClick={() => run('th', thumbnail)}>Thumbnail PNG</Button>
              <Button variant="quiet" disabled={!data.carousel.length} onClick={() => run('ca', carousel)}>Carousel ZIP</Button>
            </div>
            <p className="text-xs text-muted mt-2">{Object.values(audio).some(Boolean) ? 'Subtitle timing follows the voiceover.' : 'Timing is estimated until you add a voiceover.'} Edit the wording in the script editor.</p>
          </Card>
        </div>
      </div>}
    </Page>
  );
}
