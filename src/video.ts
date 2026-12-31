// Faceless video renderer: canvas frames plus the voiceover, recorded in the browser. No server cost.
import { drawn, type Scene } from '../shared/types';
import type { Cue } from '../shared/subtitles';
import { rms, SILENCE } from '../shared/speech';

export interface Look { accent: string; brand: string; series: string }
export interface Visual { image?: CanvasImageSource; video?: HTMLVideoElement; credit?: string }

const INK = '#17201d', PAPER = '#f7f5f0';

export function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (line && ctx.measureText(next).width > maxW) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
const size = (el: any): [number, number] => [el.videoWidth || el.naturalWidth || el.width, el.videoHeight || el.naturalHeight || el.height];

/** "Label: 12, Other: 30" becomes a bar chart. */
export const parseChart = (s = '') => s.split(/[,\n;]+/).map(p => { const m = p.match(/^\s*(.+?)\s*[:=]\s*(-?\d+(\.\d+)?)/); return m ? { label: m[1], value: Number(m[2]) } : null; }).filter(Boolean) as { label: string; value: number }[];

/** A process as numbered boxes joined by arrows, or key phrases as a list. Items appear as the scene plays. */
function drawPoints(ctx: CanvasRenderingContext2D, box: { x: number; y: number; w: number; h: number }, u: number, scene: Scene, look: Look, reveal: number) {
  const points = scene.points!, diagram = scene.visualType === 'diagram';
  const gap = (diagram ? 46 : 22) * u, h = Math.min(150 * u, (box.h - gap * (points.length - 1)) / points.length);
  let y = box.y + (box.h - h * points.length - gap * (points.length - 1)) / 2;
  const shown = Math.min(points.length, 1 + Math.floor(reveal * points.length * 1.25));
  points.slice(0, shown).forEach((p, i) => {
    ctx.fillStyle = '#fff'; ctx.fillRect(box.x, y, box.w, h);
    ctx.fillStyle = look.accent; ctx.fillRect(box.x, y, 12 * u, h);
    ctx.font = `700 ${Math.min(46 * u, h * 0.4)}px system-ui, sans-serif`; ctx.fillStyle = look.accent; ctx.fillText(diagram ? String(i + 1) : '•', box.x + 40 * u, y + h * 0.64);
    ctx.fillStyle = INK; ctx.fillText(p, box.x + 110 * u, y + h * 0.64, box.w - 140 * u);
    if (diagram && i < shown - 1) {
      const cx = box.x + 60 * u;
      ctx.strokeStyle = look.accent; ctx.lineWidth = 6 * u; ctx.beginPath();
      ctx.moveTo(cx, y + h + 4 * u); ctx.lineTo(cx, y + h + gap - 4 * u); ctx.moveTo(cx - 12 * u, y + h + gap - 18 * u); ctx.lineTo(cx, y + h + gap - 4 * u); ctx.lineTo(cx + 12 * u, y + h + gap - 18 * u); ctx.stroke();
    }
    y += h + gap;
  });
}

/** `reveal` is how far through this scene we are: it drives the fade-in and the order items appear. */
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, visual: Visual, look: Look, subtitle: string, progress: number, reveal = 1) {
  const u = Math.min(W, H) / 1080, pad = 72 * u;
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  // masthead
  ctx.fillStyle = look.accent; ctx.fillRect(pad, pad, 90 * u, 10 * u);
  ctx.fillStyle = INK; ctx.font = `600 ${30 * u}px system-ui, sans-serif`;
  ctx.fillText(`${look.brand}  /  ${look.series}`.toUpperCase(), pad, pad + 56 * u, W - 2 * pad);
  const media: any = visual.video ?? visual.image;
  // On landscape frames a square or tall picture gets its own right-hand panel, so it stays large.
  const side = W > H && !!media && size(media)[0] / size(media)[1] < 1.2;
  // headline
  ctx.font = `700 ${72 * u}px Georgia, serif`;
  let y = pad + 160 * u;
  for (const l of wrap(ctx, scene.heading, side ? W * 0.42 - pad : W - 2 * pad).slice(0, side ? 5 : 3)) { ctx.fillText(l, pad, y); y += 82 * u; }
  const bottom = H - pad - (W > H ? 190 : 250) * u;
  const top = side ? pad + 80 * u : y, left = side ? W * 0.45 : pad;
  const box = { x: left, y: top, w: W - pad - left, h: Math.max(100 * u, bottom - top) };
  const chart = parseChart(scene.chart);
  if (media && size(media)[0]) {
    const [mw, mh] = size(media);
    const k = Math.min(box.w / mw, box.h / mh) * (visual.video ? 1 : 1 + 0.03 * progress);
    const dw = mw * k, dh = mh * k;
    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    ctx.drawImage(media, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh); ctx.restore();
    if (visual.credit) { ctx.font = `${22 * u}px system-ui, sans-serif`; ctx.fillStyle = '#5d6662'; ctx.textAlign = 'right'; ctx.fillText(visual.credit, W - pad, bottom + 30 * u, box.w); ctx.textAlign = 'left'; }
  } else if (chart.length) {
    const max = Math.max(...chart.map(c => Math.abs(c.value)), 1), row = Math.min(110 * u, box.h / chart.length);
    chart.forEach((c, i) => {
      const top = box.y + (box.h - row * chart.length) / 2 + i * row;
      ctx.fillStyle = INK; ctx.font = `${row * 0.28}px system-ui, sans-serif`; ctx.fillText(`${c.label}  ${c.value}`, box.x, top + row * 0.35, box.w);
      ctx.fillStyle = look.accent; ctx.fillRect(box.x, top + row * 0.48, box.w * (Math.abs(c.value) / max) * Math.min(1, progress * 2), row * 0.28);
    });
  } else if (drawn(scene)) {
    drawPoints(ctx, box, u, scene, look, reveal);
  } else {
    // typographic card: faint grid, like a map sheet
    ctx.strokeStyle = '#dcd8ce'; ctx.lineWidth = 2 * u;
    for (let x = box.x; x <= box.x + box.w; x += 90 * u) { ctx.beginPath(); ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); ctx.stroke(); }
    for (let yy = box.y; yy <= box.y + box.h; yy += 90 * u) { ctx.beginPath(); ctx.moveTo(box.x, yy); ctx.lineTo(box.x + box.w, yy); ctx.stroke(); }
  }
  // subtitles
  if (subtitle) {
    ctx.font = `600 ${44 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
    const lines = wrap(ctx, subtitle, W - 2 * pad - 40 * u);
    const lh = 58 * u, top = H - pad - 30 * u - lines.length * lh;
    ctx.fillStyle = INK; ctx.fillRect(pad, top - 18 * u, W - 2 * pad, lines.length * lh + 34 * u);
    ctx.fillStyle = '#fff'; lines.forEach((l, i) => ctx.fillText(l, W / 2, top + 30 * u + i * lh));
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = look.accent; ctx.fillRect(0, H - 8 * u, W * progress, 8 * u);
}

/** Lower for long videos so the file fits in browser memory and can be uploaded. */
export const bitrate = (seconds: number) => (seconds > 600 ? 2_000_000 : seconds > 240 ? 3_000_000 : 6_000_000);

/** Editorial still used for thumbnails and carousel slides. */
export function drawCard(canvas: HTMLCanvasElement, W: number, H: number, c: { kicker: string; title: string; body?: string; page?: string }, look: Look, image?: CanvasImageSource) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const u = Math.min(W, H) / 1080, pad = 80 * u;
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  let textW = W - 2 * pad;
  if (image) {
    const [iw, ih] = size(image), x = W * 0.56, bw = W - x, k = Math.max(bw / iw, H / ih);
    ctx.save(); ctx.beginPath(); ctx.rect(x, 0, bw, H); ctx.clip(); ctx.drawImage(image, x + (bw - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k); ctx.restore();
    textW = x - 2 * pad;
  }
  ctx.fillStyle = look.accent; ctx.fillRect(0, 0, 22 * u, H); ctx.fillRect(pad, pad, 90 * u, 12 * u);
  ctx.fillStyle = INK; ctx.font = `600 ${34 * u}px system-ui, sans-serif`; ctx.fillText(c.kicker.toUpperCase(), pad, pad + 70 * u, textW);
  let fs = 110 * u, lines: string[] = [];
  do { ctx.font = `700 ${fs}px Georgia, serif`; lines = wrap(ctx, c.title, textW); fs -= 6 * u; }
  while ((lines.length > 4 || lines.some(l => ctx.measureText(l).width > textW)) && fs > 40 * u);
  let y = pad + 230 * u;
  for (const l of lines) { ctx.fillText(l, pad, y, textW); y += fs * 1.18; }
  if (c.body) {
    ctx.font = `${42 * u}px system-ui, sans-serif`; y += 30 * u;
    for (const l of wrap(ctx, c.body, textW)) { ctx.fillText(l, pad, y, textW); y += 60 * u; }
  }
  ctx.font = `600 ${30 * u}px system-ui, sans-serif`; ctx.fillText(look.brand, pad, H - pad);
  if (c.page) { ctx.textAlign = 'right'; ctx.fillText(c.page, W - pad, H - pad); ctx.textAlign = 'left'; }
}
export const toPng = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not create the image'))), 'image/png'));

export const videoMime = () => ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));

export interface RenderInput {
  canvas: HTMLCanvasElement; scenes: Scene[]; visuals: Visual[]; audio: (AudioBuffer | null)[]; durations: number[];
  cues: Cue[]; look: Look; context: AudioContext; onProgress: (p: number) => void; signal?: AbortSignal;
}

/** Records in real time. The tab has to stay in front while it runs. */
export async function renderVideo(r: RenderInput): Promise<{ blob: Blob; ext: string }> {
  const mime = videoMime();
  if (!mime) throw new Error('This browser cannot record video. Use a current Chrome, Edge or Firefox.');
  const ctx = r.canvas.getContext('2d')!;
  const total = r.durations.reduce((a, b) => a + b, 0);
  await r.context.resume();
  if (r.context.state !== 'running') throw new Error('The browser has paused audio. Press the button again.');
  if (document.hidden) throw new Error('Keep this tab in front while rendering.');
  const dest = r.context.createMediaStreamDestination();
  const tracks = dest.stream.getAudioTracks();
  if (!tracks.length) throw new Error('No audio track could be added to the recording.');
  // A constant silent source keeps the audio track running from the first frame, so sound and picture stay aligned.
  const bed = r.context.createConstantSource(); bed.offset.value = 0; bed.connect(dest); bed.start();
  const stream = new MediaStream([...r.canvas.captureStream(30).getVideoTracks(), ...tracks]);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate(total) });
  const chunks: Blob[] = [];
  recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>(res => (recorder.onstop = () => res()));
  const starts = r.durations.map((_, i) => r.durations.slice(0, i).reduce((a, b) => a + b, 0));
  const t0 = r.context.currentTime + 0.15;
  const nodes = r.audio.map((buf, i) => {
    if (!buf) return null;
    const n = r.context.createBufferSource(); n.buffer = buf; n.connect(dest); n.start(t0 + starts[i]); return n;
  });
  const draw = (t: number) => {
    let i = starts.findIndex((s, k) => t < s + r.durations[k]);
    if (i < 0) i = r.scenes.length - 1;
    const v = r.visuals[i]?.video;
    if (v?.paused) void v.play().catch(() => {});
    r.visuals.forEach((other, k) => { if (k !== i) other?.video?.pause(); });
    drawFrame(ctx, r.canvas.width, r.canvas.height, r.scenes[i], r.visuals[i] ?? {}, r.look, r.cues.find(c => t >= c.start && t < c.end)?.text ?? '', Math.min(1, t / total), Math.min(1, (t - starts[i]) / r.durations[i]));
    // A short fade from the page colour marks each change of scene.
    const age = t - starts[i];
    if (i > 0 && age < 0.3) { ctx.globalAlpha = 1 - age / 0.3; ctx.fillStyle = PAPER; ctx.fillRect(0, 0, r.canvas.width, r.canvas.height); ctx.globalAlpha = 1; }
  };
  draw(0);
  let failed = '';
  recorder.onerror = (e: any) => { failed = e.error?.message || 'The browser stopped recording.'; };
  recorder.start(1000);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => {
        if (r.signal?.aborted) { clearInterval(timer); return reject(new Error('Rendering cancelled')); }
        if (document.hidden) { clearInterval(timer); return reject(new Error('Rendering stopped because the tab was hidden. Keep it in front and render again.')); }
        if (failed) { clearInterval(timer); return reject(new Error(failed)); }
        const t = Math.max(0, r.context.currentTime - t0);
        draw(Math.min(t, total - 0.001)); r.onProgress(Math.min(1, t / total));
        if (t >= total) { clearInterval(timer); resolve(); }
      }, 1000 / 30);
    });
  } finally {
    recorder.stop(); await stopped;
    bed.stop();
    nodes.forEach(n => { try { n?.stop(); } catch { /* already ended */ } });
    r.visuals.forEach(v => v?.video?.pause());
  }
  return { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

export interface Check { label: string; ok: boolean; detail: string }

/** Opens the finished file and measures it: size, resolution, length, sound in every narrated scene, picture. */
export async function verifyVideo(blob: Blob, r: Pick<RenderInput, 'scenes' | 'audio' | 'durations' | 'context'> & { w: number; h: number }): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (label: string, ok: boolean, detail: string) => checks.push({ label, ok, detail });
  const total = r.durations.reduce((a, b) => a + b, 0);
  add('Video file exists', blob.size > 10_000, `${(blob.size / 1048576).toFixed(1)} MB`);

  const v = document.createElement('video'); v.muted = true; v.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const once = (name: string) => new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), 15000);
    v.addEventListener(name, () => { clearTimeout(t); res(); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(t); rej(new Error('unreadable')); }, { once: true });
  });
  try {
    const loaded = once('loadeddata'); v.src = url; await loaded;
    add('File can be played', true, 'Opened by the browser');
    add('Resolution', v.videoWidth === r.w && v.videoHeight === r.h, `${v.videoWidth}×${v.videoHeight}`);
    if (!Number.isFinite(v.duration)) { const s = once('seeked'); v.currentTime = 1e7; await s; }
    const dur = Number.isFinite(v.duration) ? v.duration : v.currentTime;
    add('Duration', Math.abs(dur - total) < Math.max(1.5, Math.min(3, total * 0.02)), `${dur.toFixed(1)} s, expected ${total.toFixed(1)} s (narration ${r.audio.reduce((n, a) => n + (a?.duration ?? 0), 0).toFixed(1)} s)`);

    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    let at = 0, blank = 0;
    for (const d of r.durations) {
      const s = once('seeked'); v.currentTime = Math.min(at + d / 2, dur - 0.1); await s;
      x.drawImage(v, 0, 0, 64, 64);
      const px = x.getImageData(0, 0, 64, 64).data;
      let min = 255, max = 0;
      for (let i = 0; i < px.length; i += 4) { min = Math.min(min, px[i]); max = Math.max(max, px[i]); }
      if (max - min < 30) blank++;
      at += d;
    }
    add('No blank frames', !blank, blank ? `${blank} blank scene(s)` : `${r.durations.length} scene(s) sampled`);
  } catch (e: any) {
    add('File can be played', false, e.message);
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }

  try {
    const decoded = await r.context.decodeAudioData(await blob.arrayBuffer());
    const data = decoded.getChannelData(0), rate = decoded.sampleRate;
    add('Audio track', true, `${decoded.duration.toFixed(1)} s of audio`);
    let at = 0;
    const silent: number[] = [], misplaced: number[] = [];
    r.durations.forEach((d, i) => {
      const a = r.audio[i];
      if (a) {
        if (rms(data, at * rate, (at + d) * rate) < SILENCE) silent.push(i + 1);
        // Loudness in the exported file must follow the loudness of this scene's own narration.
        else if (!follows(data, rate, at, a)) misplaced.push(i + 1);
      }
      at += d;
    });
    add('Narration is audible', !silent.length, silent.length ? `Silent in scene(s) ${silent.join(', ')}` : 'Sound found in every narrated scene');
    add('Narration is in sync', !silent.length && !misplaced.length, misplaced.length ? `Out of step in scene(s) ${misplaced.join(', ')}` : silent.length ? 'Cannot be judged without sound' : 'Each scene matches its own recording');
  } catch {
    add('Audio track', false, 'The exported file has no readable audio');
  }
  return checks;
}

/** Compares 100 ms loudness envelopes, allowing half a second of recorder delay. */
export function follows(out: Float32Array, rate: number, start: number, src: AudioBuffer): boolean {
  const step = 0.1, n = Math.floor(src.duration / step);
  if (n < 5) return true;
  const s = src.getChannelData(0);
  const want = Array.from({ length: n }, (_, k) => rms(s, k * step * src.sampleRate, (k + 1) * step * src.sampleRate));
  let best = 0;
  for (let lag = -0.3; lag <= 0.55; lag += 0.05) {
    const got = want.map((_, k) => rms(out, (start + lag + k * step) * rate, (start + lag + (k + 1) * step) * rate));
    let dot = 0, a = 0, b = 0;
    got.forEach((g, k) => { dot += g * want[k]; a += g * g; b += want[k] * want[k]; });
    best = Math.max(best, dot / Math.sqrt(a * b || 1));
  }
  return best > 0.85;
}
