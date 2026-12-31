import type { Claim, Source } from './types';

export const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const numbersIn = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) || []).map(n => n.replace(/,/g, ''));
const PRIMARY = ['official', 'documentation', 'paper', 'repository', 'store', 'observation', 'tested'];

/**
 * Never trust a model's own "verified" label. A claim stays verified only if it cites
 * real sources that are primary or independent, and its numbers appear in them.
 */
export function auditClaims(claims: any[], sources: Source[]): Claim[] {
  const byRef = new Map(sources.map(s => [s.ref, s]));
  return (Array.isArray(claims) ? claims : []).filter(c => typeof c?.text === 'string' && c.text.trim()).map(c => {
    const refs: string[] = (Array.isArray(c.refs) ? c.refs : []).map(String).filter((r: string) => byRef.has(r));
    let status: Claim['status'] = c.status === 'opinion' ? 'opinion' : c.status === 'verified' ? 'verified' : 'unverified';
    let note: string | undefined;
    if (status === 'verified') {
      const cited = refs.map(r => byRef.get(r)!);
      const independent = new Set(cited.map(s => domainOf(s.url))).size >= 2;
      const haystack = new Set(cited.flatMap(s => numbersIn(s.title + ' ' + s.excerpt)));
      const missing = numbersIn(c.text).filter(n => !haystack.has(n));
      if (!cited.length) { status = 'unverified'; note = 'No source cited'; }
      else if (cited.every(s => s.kind === 'demonstration')) { status = 'unverified'; note = 'Demonstration only'; }
      else if (missing.length) { status = 'unverified'; note = `Number not found in cited sources: ${missing.join(', ')}`; }
      else if (!independent && !cited.some(s => PRIMARY.includes(s.kind))) { status = 'unverified'; note = 'Single secondary source'; }
    }
    return { text: c.text.trim(), status, refs, ...(note ? { note } : {}), ...(typeof c.basis === 'string' ? { basis: c.basis } : {}) };
  });
}
