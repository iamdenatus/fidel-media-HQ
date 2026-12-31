/** Long-form videos are planned first, then written one section at a time. */
import type { ContentData, Scene } from './types';

/** Speaking rate used for planning only. Real length is measured from the audio. */
export const WPM = 140;
export const LENGTHS = {
  short: { label: '3–5 minutes (short explainer)', min: 3, max: 5, minutes: 4 },
  standard: { label: '6–10 minutes (standard)', min: 6, max: 10, minutes: 8 },
  detailed: { label: '10–15 minutes (detailed investigation)', min: 10, max: 15, minutes: 12 },
  documentary: { label: '15–20+ minutes (documentary)', min: 15, max: 20, minutes: 17 },
} as const;
export type LengthId = keyof typeof LENGTHS;

export const ROLES = ['introduction', 'body', 'conclusion'] as const;
export interface Section { title: string; role: (typeof ROLES)[number]; goal: string; points: string[]; refs: string[]; words: number }
export interface Plan {
  length: LengthId; targetWords: number; question: string; structure: string;
  /** What the evidence does not settle. */
  unknowns: string[];
  sections: Section[];
}

/** Evidence limits length: about this many spoken words can be said per separate evidence item without padding. */
const WORDS_PER_ITEM = 110;

export function normalizePlan(raw: any, length: LengthId, evidenceCount: number, validIds: Set<string>): Plan {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const list = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);
  let body: any[] = (Array.isArray(raw?.sections) ? raw.sections : []).filter((x: any) => s(x?.title));
  body = body.slice(0, 12);
  const asked = LENGTHS[length].minutes * WPM;
  const supported = Math.max(3 * WPM, evidenceCount * WORDS_PER_ITEM);
  const targetWords = Math.min(asked, supported);
  const sections: Section[] = body.map((x, i) => ({
    title: s(x.title), goal: s(x.goal), points: list(x.points).slice(0, 8), refs: list(x.refs).filter(r => validIds.has(r)),
    role: i === 0 ? 'introduction' : i === body.length - 1 ? 'conclusion' : 'body', words: 0,
  }));
  // The opening and the ending are short; the body shares the rest.
  const edge = Math.round(Math.min(150, targetWords * 0.12));
  const inner = sections.filter(x => x.role === 'body').length || 1;
  for (const x of sections) x.words = x.role === 'body' ? Math.max(60, Math.round((targetWords - 2 * edge) / inner)) : edge;
  return { length, targetWords, question: s(raw?.question), structure: s(raw?.structure), unknowns: list(raw?.unknowns).slice(0, 8), sections };
}

/** Evidence ids are for the editor. The presenter must never read one aloud. */
export const unspoken = (t: string) => t.replace(/\*+([^*\n]+)\*+/g, '$1').replace(/\s*[([](?:[A-Z]\d{1,3}(?:\s*[,;]\s*)?)+[)\]]/g, '');
export const wordCount = (t: string) => t.match(/\S+/g)?.length ?? 0;
export const scriptWords = (d: ContentData) => d.scenes.reduce((n, s) => n + wordCount(s.narration), 0);
export const unwritten = (d: ContentData) => (d.plan?.sections ?? []).map((_, i) => i).filter(i => !d.scenes.some(s => s.section === i && s.narration.trim()));

/** Puts one section's scenes in its place, leaving every other section as it was. */
export function placeSection(scenes: Scene[], index: number, made: Scene[]): Scene[] {
  const rest = scenes.filter(s => s.section !== index);
  const at = rest.findIndex(s => (s.section ?? -1) > index);
  const next = [...rest];
  next.splice(at < 0 ? next.length : at, 0, ...made.map(s => ({ ...s, section: index })));
  return next;
}

const OPENINGS = /^\W*(leo (tutazungumzia|tutaangalia|tunaangalia|nitazungumzia|tutajifunza|tunazungumzia)|katika (video|kipindi) h(ii|iki),? (tutaangalia|tutazungumzia|tutajifunza|tutachunguza)|je,? umewahi|karibu(ni)? tena|karibu(ni)? kwenye (channel|chaneli)|today (we|i)('| a)?(re| will| are| am)?|in this video|have you ever|welcome back|hello (everyone|guys))/i;
const ENDINGS = /(hayo ndiyo yote|hiyo ndiyo yote|hayo tu kwa leo|asante(ni)? kwa (kutazama|kuangalia)|usisahau ku(subscribe|jisajili)|tuambie (kwenye|katika) (maoni|comments)|tupe maoni|that('s| is) (all|everything) you need|thanks for watching|don't forget to (like|subscribe)|let us know (what you think )?in the comments)/i;

const sentences = (t: string) => t.split(/(?<=[.!?…])\s+/).map(s => s.trim()).filter(Boolean);
const key = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).join(' ');

/** Rule checks on the telling, not the facts. Each message names its scene so only that section is rewritten. */
export function editorialIssues(d: ContentData): string[] {
  const out: string[] = [];
  const spoken = d.scenes.map((s, i) => ({ i, text: s.narration.trim() })).filter(x => x.text);
  if (!spoken.length) return out;
  const first = spoken[0], last = spoken[spoken.length - 1];
  if (OPENINGS.test(first.text)) out.push(`Scene ${first.i + 1}: the opening is a stock phrase. Start with a specific observation or problem.`);
  const close = sentences(last.text).slice(-2).join(' ');
  if (ENDINGS.test(close)) out.push(`Scene ${last.i + 1}: the video ends on a stock sign-off. End on the conclusion itself.`);
  const seen = new Map<string, number>();
  let questions = 0, all = 0, asked = -1;
  const starts = new Map<string, number[]>();
  for (const x of spoken) for (const sentence of sentences(x.text)) {
    const k = key(sentence);
    all++;
    if (sentence.endsWith('?')) { questions++; if (x.i > 0 && asked < 0) asked = x.i; }
    if (k.split(' ').length < 6) continue;
    if (seen.has(k)) out.push(`Scene ${x.i + 1}: repeats a sentence from scene ${seen.get(k)! + 1}: "${sentence.slice(0, 90)}"`);
    else seen.set(k, x.i);
    const head = k.split(' ').slice(0, 3).join(' ');
    starts.set(head, [...(starts.get(head) ?? []), x.i]);
  }
  for (const [head, at] of starts) if (at.length > 3) out.push(`Scene ${at[3] + 1}: ${at.length} sentences begin with "${head}". Vary the sentence structure.`);
  if (all > 20 && questions / all > 0.12) out.push(`Scene ${Math.max(0, asked) + 1}: ${questions} of ${all} sentences are questions. Say things directly.`);
  return out;
}

/** A weak opening or ending, as scored by the reviewer, in words the writer can act on. */
export function weakEnds(d: ContentData): string[] {
  const spoken = d.scenes.map((s, i) => ({ i, on: !!s.narration.trim() })).filter(x => x.on);
  if (!spoken.length) return [];
  const out: string[] = [];
  const check = (k: 'introduction' | 'conclusion', at: number) => {
    const n = d.review?.scores?.[k];
    if (n !== undefined && n < 55) out.push(`Scene ${at + 1}: the editorial review scored the ${k} ${n} of 100. Make it specific and deliberate.`);
  };
  check('introduction', spoken[0].i);
  check('conclusion', spoken[spoken.length - 1].i);
  return out;
}
