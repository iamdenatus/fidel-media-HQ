// Faceless video renderer: canvas frames plus the voiceover, recorded in the browser. No server cost.
import type { Scene } from '../shared/types';
import type { Cue } from '../shared/subtitles';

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

export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, scene: Scene, visual: Visual, look: Look, subtitle: string, progress: number) {
  const u = Math.min(W, H) / 1080, pad = 72 * u;
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  // masthead
  ctx.fillStyle = look.accent; ctx.fillRect(pad, pad, 90 * u, 10 * u);
  ctx.fillStyle = INK; ctx.font = `600 ${30 * u}px system-ui, sans-serif`;
  ctx.fillText(`${look.brand}  /  ${look.series}`.toUpperCase(), pad, pad + 56 * u, W - 2 * pad);
  // headline
  ctx.font = `700 ${72 * u}px Georgia, serif`;
  let y = pad + 160 * u;
  for (const l of wrap(ctx, scene.heading, W - 2 * pad).slice(0, 3)) { ctx.fillText(l, pad, y); y += 82 * u; }
  const bottom = H - pad - 250 * u;
  const box = { x: pad, y: y, w: W - 2 * pad, h: Math.max(100 * u, bottom - y) };
  const media: any = visual.video ?? visual.image;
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

export const videoMime = () => ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));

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
  const dest = r.context.createMediaStreamDestination();
  const stream = new MediaStream([...r.canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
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
    drawFrame(ctx, r.canvas.width, r.canvas.height, r.scenes[i], r.visuals[i] ?? {}, r.look, r.cues.find(c => t >= c.start && t < c.end)?.text ?? '', Math.min(1, t / total));
  };
  draw(0);
  recorder.start(1000);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => {
        if (r.signal?.aborted) { clearInterval(timer); return reject(new Error('Rendering cancelled')); }
        const t = Math.max(0, r.context.currentTime - t0);
        draw(Math.min(t, total - 0.001)); r.onProgress(Math.min(1, t / total));
        if (t >= total) { clearInterval(timer); resolve(); }
      }, 1000 / 30);
    });
  } finally {
    recorder.stop(); await stopped;
    nodes.forEach(n => { try { n?.stop(); } catch { /* already ended */ } });
    r.visuals.forEach(v => v?.video?.pause());
  }
  return { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
}
