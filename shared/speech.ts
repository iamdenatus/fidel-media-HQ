/** Splits long narration at sentence ends (then commas, then spaces) so no voice request is too large. */
export function splitText(text: string, max = 600): string[] {
  const out: string[] = [];
  let rest = text.replace(/\s+/g, ' ').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    const at = [/[.!?…](?= )/g, /[,;:](?= )/g, / /g]
      .map(re => [...head.matchAll(re)].map(m => m.index! + 1).filter(i => i <= max && i > max * 0.3).pop())
      .find(i => i !== undefined) ?? max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Root-mean-square level of a slice; anything under SILENCE cannot be heard. */
export const SILENCE = 0.003;
export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  const a = Math.max(0, Math.floor(from)), b = Math.min(samples.length, Math.floor(to));
  let sum = 0;
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return b > a ? Math.sqrt(sum / (b - a)) : 0;
}

export function encodeWav(samples: Float32Array, rate: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + samples.length * 2), v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return out;
}
