export interface Cue { start: number; end: number; text: string }

/** Splits each scene's narration into short cues, timed in proportion to length inside the real audio duration. */
export function buildCues(narrations: string[], durations: number[], maxChars = 70): Cue[] {
  const cues: Cue[] = [];
  let t = 0;
  narrations.forEach((n, i) => {
    const dur = durations[i] ?? 0;
    const chunks: string[] = [];
    let cur = '';
    for (const word of n.split(/\s+/).filter(Boolean)) {
      if (cur && (cur.length + word.length + 1 > maxChars || /[.!?]$/.test(cur))) { chunks.push(cur); cur = word; }
      else cur = cur ? cur + ' ' + word : word;
    }
    if (cur) chunks.push(cur);
    const total = chunks.reduce((s, c) => s + c.length, 0);
    let at = t;
    for (const c of chunks) {
      const len = dur * (c.length / total);
      cues.push({ start: at, end: at + len, text: c });
      at += len;
    }
    t += dur;
  });
  return cues;
}

const stamp = (s: number, sep: string) => {
  const ms = Math.round(s * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};
export const toSrt = (cues: Cue[]) => cues.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n');
export const toVtt = (cues: Cue[]) => 'WEBVTT\n\n' + cues.map(c => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n');
/** Reading-speed estimate used before any voiceover exists. */
export const estimateSeconds = (text: string) => Math.max(2.5, text.split(/\s+/).filter(Boolean).length / 2.2);
