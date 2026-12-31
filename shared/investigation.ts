/** An imported evidence bundle is untrusted: statuses are re-derived here, never taken on its word. */
import type { Claim, Source } from './types';
import { domainOf } from './evidence';
import { classifySource } from './sources';

export type Evidence = 'tested' | 'seen' | 'documented' | 'demonstration' | 'unverified';
export interface Finding {
  id: string; feature: string; status: Evidence; claim: string; note: string; source?: string;
  screenshots: string[]; recording?: string; steps: string[];
  /** Media library ids, filled after upload. */
  mediaId?: string; videoId?: string;
}
export interface Point { text: string; basis: 'tested' | 'documented' | 'opinion'; testId?: string; source?: string }
export interface Investigation {
  product: string; developer: string; appVersion: string; researchDate: string; environment: string;
  access: 'accessed' | 'blocked'; accessNote: string;
  officialSources: { title: string; url: string }[]; findings: Finding[];
  strengths: Point[]; limitations: Point[]; improvements: string[]; competitors: string[];
}

const s = (v: unknown, n = 600) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const a = (v: unknown): any[] => (Array.isArray(v) ? v.slice(0, 80) : []);
const web = (v: unknown) => (/^https?:\/\//i.test(s(v)) ? s(v) : '');

export function readInvestigation(raw: any, files: Set<string>): Investigation {
  if (raw?.version !== 1 || !s(raw.product)) throw new Error('That is not an investigation bundle');
  const access = raw.access === 'accessed' ? 'accessed' : 'blocked';
  const findings: Finding[] = a(raw.findings).map((f, i) => {
    const screenshots = a(f?.screenshots).map(x => s(x)).filter(x => files.has(x));
    const source = web(f?.source) || undefined;
    let status = (['tested', 'seen', 'documented', 'demonstration'].includes(f?.status) ? f.status : 'unverified') as Evidence;
    const checked = a(f?.steps).some(x => s(x).startsWith('expect'));
    if (status === 'tested' && (access !== 'accessed' || !screenshots.length || !checked)) status = 'unverified';
    if (status === 'seen' && (access !== 'accessed' || !screenshots.length)) status = 'unverified';
    if ((status === 'documented' || status === 'demonstration') && !source) status = 'unverified';
    const recording = files.has(s(f?.recording)) ? s(f.recording) : undefined;
    return { id: `F${i + 1}`, feature: s(f?.feature, 160), status, claim: s(f?.claim, 900), note: s(f?.note), source, screenshots, recording, steps: a(f?.steps).map(x => s(x, 200)) };
  });
  // Points marked "tested" must name a test that actually holds; ids were renumbered, so match by position.
  const byOld = new Map(a(raw.findings).map((f, i) => [s(f?.id), findings[i]]));
  const points = (v: unknown): Point[] => a(v).map(p => {
    const test = byOld.get(s(p?.testId));
    let basis = (p?.basis === 'tested' || p?.basis === 'documented' ? p.basis : 'opinion') as Point['basis'];
    if (basis === 'tested' && test?.status !== 'tested') basis = 'opinion';
    if (basis === 'documented' && !web(p?.source)) basis = 'opinion';
    return { text: s(p?.text), basis, testId: basis === 'tested' ? test!.id : undefined, source: web(p?.source) || undefined };
  }).filter(p => p.text);
  return {
    product: s(raw.product, 120), developer: s(raw.developer, 160), appVersion: s(raw.appVersion, 40), researchDate: s(raw.researchDate, 10),
    environment: s(raw.environment), access, accessNote: s(raw.accessNote),
    officialSources: a(raw.officialSources).map(x => ({ title: s(x?.title, 200), url: web(x?.url) })).filter(x => x.url),
    findings, strengths: points(raw.strengths), limitations: points(raw.limitations),
    improvements: a(raw.improvements).map(x => s(x)).filter(Boolean), competitors: a(raw.competitors).map(x => s(x, 80)).filter(Boolean),
  };
}

export const testedMedia = (inv?: Investigation | null) =>
  new Set((inv?.findings ?? []).filter(f => f.status === 'tested').flatMap(f => [f.mediaId, f.videoId]).filter(Boolean) as string[]);

/** Turns evidence into the research record the existing script, approval and video pipeline already uses. */
export function toResearch(inv: Investigation) {
  const sources: Source[] = [];
  const add = (title: string, url: string, kind: string, publisher: string) => {
    const ref = 'S' + (sources.length + 1);
    sources.push({ ref, title, url, kind, publisher, excerpt: '' });
    return sources[sources.length - 1];
  };
  const home = inv.officialSources[0]?.url ?? '';
  const seen = inv.access === 'accessed' && home;
  const tested = seen && inv.findings.some(f => f.status === 'tested')
    ? add(`FIDEL MEDIA HQ tests of ${inv.product} ${inv.appVersion}, ${inv.researchDate}`, home, 'tested', 'FIDEL MEDIA HQ') : undefined;
  const observed = seen && inv.findings.some(f => f.status === 'seen')
    ? add(`FIDEL MEDIA HQ observations of ${inv.product} ${inv.appVersion}, ${inv.researchDate}`, home, 'observation', 'FIDEL MEDIA HQ') : undefined;
  // One entry per address and kind: the same page is not both a demonstration and an official statement.
  const docs = new Map<string, Source>();
  const doc = (url: string, kind: string, title?: string) => {
    let x = docs.get(kind + url);
    if (!x) { x = add(title || `${inv.product} ${kind}`, url, kind, domainOf(url)); docs.set(kind + url, x); }
    return x;
  };
  const official = new Set(inv.officialSources.map(o => domainOf(o.url)));
  const kindOf = (url: string) => classifySource(url, official.has(domainOf(url)) ? 'official' : 'web');
  inv.officialSources.forEach(o => doc(o.url, kindOf(o.url), o.title));

  const claims: Claim[] = inv.findings.map(f => {
    const src = f.status === 'tested' ? tested : f.status === 'seen' ? observed
      : f.source ? doc(f.source, f.status === 'demonstration' ? 'demonstration' : f.status === 'unverified' ? 'unverified' : kindOf(f.source)) : undefined;
    // The excerpt carries the claim so the existing number check can trace every figure.
    if (src) src.excerpt = `${src.excerpt} ${f.claim}`.trim();
    const verified = !!src && ['tested', 'seen', 'documented'].includes(f.status);
    return { text: f.claim, status: verified ? 'verified' : 'unverified', refs: src ? [src.ref] : [], basis: f.status };
  });
  for (const x of [tested, observed]) if (x) x.excerpt = `${x.excerpt} ${inv.environment}`.trim();

  const n = (st: Evidence) => inv.findings.filter(f => f.status === st).length;
  const label = (p: Point) => `${p.text} (${p.basis})`;
  const summary = [
    `${inv.product} ${inv.appVersion}, ${inv.developer}. ${inv.researchDate}.`,
    inv.access === 'accessed' ? `Tested ${n('tested')}, seen ${n('seen')}, documented ${n('documented')}, unverified ${n('unverified')}. ${inv.environment}` : `The application could not be accessed: ${inv.accessNote}`,
    inv.strengths.length ? `Strengths: ${inv.strengths.map(label).join(' ')}` : '',
    inv.limitations.length ? `Limitations: ${inv.limitations.map(label).join(' ')}` : '',
    inv.improvements.length ? `Suggested improvements: ${inv.improvements.join(' ')}` : '',
    inv.competitors.length ? `Competitors to compare (not tested): ${inv.competitors.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
  const gaps = inv.findings.filter(f => f.status === 'unverified').map(f => `${f.feature}: ${f.note || f.claim}`);
  return { topic: `${inv.product} ${inv.appVersion}`.trim(), summary, claims, sources, gaps };
}
