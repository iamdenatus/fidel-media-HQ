import { AGENTS, FORMATS, type AgentId, type FormatId } from './agents';
import type { Claim, ContentData, Source } from './types';
import { domainOf, numbersIn } from './evidence';
import { checkGrounding, evidenceItems, openIssues } from './grounding';
import type { Investigation } from './investigation';
import { editorialIssues, scriptWords, unwritten, weakEnds } from './longform';

/** [Eleza kwa...] is unfinished text; [[Note name]] is Obsidian's link syntax and is not. */
export const hasPlaceholder = (t: string) => /\[[^\[\]]{3,}\]/.test(t.replace(/\[\[[^\[\]]*\]\]/g, ' ')) || /\b(TODO|TBD|FIXME)\b|\bXXX+\b|lorem ipsum/i.test(t);

export interface Score { key: string; score: number; notes: string[] }
export interface Quality { overall: number; scores: Score[]; blockers: string[] }

export const spokenText = (d: ContentData) => d.scenes.map(s => s.narration).join(' ').trim();
export const allText = (d: ContentData) =>
  [spokenText(d), d.caption, d.linkedin, ...d.titles, ...d.carousel.flatMap(c => [c.title, c.body]), ...d.scenes.map(s => s.heading), d.thumbnail.headline].join('\n');

const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
export function overlap(a: string, b: string, n = 6): number {
  const grams = (t: string) => { const w = words(t); const g = new Set<string>(); for (let i = 0; i + n <= w.length; i++) g.add(w.slice(i, i + n).join(' ')); return g; };
  const A = grams(a), B = grams(b);
  if (!A.size) return 0;
  let hit = 0; A.forEach(g => { if (B.has(g)) hit++; });
  return hit / A.size;
}
const SW = new Set(['na', 'ya', 'wa', 'kwa', 'ni', 'katika', 'la', 'za', 'hii', 'au', 'kama', 'pia', 'lakini', 'cha', 'hiyo', 'huu', 'sana', 'ili', 'kutoka', 'hili', 'je', 'leo']);
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Transparent rule-based checks. They support, and never replace, the editor's judgement. */
export function checkQuality(input: {
  agent: AgentId; format: FormatId; language: 'sw' | 'en'; title: string; data: ContentData;
  claims: Claim[]; sources: Source[]; others: string[];
  /** Media ids of recordings and screenshots from tests that passed. */
  testedMedia?: Set<string>;
  investigation?: Investigation | null;
}): Quality {
  const { agent, format, language, data, claims, sources, others, title } = input;
  const body = allText(data);
  const spoken = format === 'linkedin' ? data.linkedin : format === 'carousel' ? data.carousel.map(c => c.title + ' ' + c.body).join(' ') : spokenText(data);
  const blockers: string[] = [];
  const out: Score[] = [];
  const add = (key: string, score: number, notes: string[] = []) => out.push({ key, score: clamp(score), notes });

  if (words(spoken).length < 20) blockers.push('The main text for this format is missing or very short.');
  if (hasPlaceholder(body)) blockers.push('There are unfilled [placeholders].');
  const tested = /\b(nimejaribu|tumejaribu|nilijaribu|tulijaribu|tulipojaribu|katika majaribio yetu|i tested|we tested|i tried|we tried|in our test)/i;
  const proof = input.testedMedia ?? new Set<string>();
  if (!data.handsOnTested) {
    if (tested.test(body) && !proof.size) blockers.push('The text says the product was tested, but there is no passed test and "tested hands-on" is not ticked.');
    else data.scenes.forEach((x, i) => {
      if (tested.test(x.narration) && !(x.assetId && proof.has(x.assetId))) blockers.push(`Scene ${i + 1} says something was tested but does not show the evidence of a passed test.`);
    });
  }
  if (words(data.value ?? '').length < 5) blockers.push('State what the audience will learn or solve (at least five words).');

  // Grounding applies to anything written from evidence; older content without references is left as it was.
  const grounded = data.grounded || data.scenes.some(s => s.refs?.length || s.badRefs?.length);
  if (grounded) {
    blockers.push(...checkGrounding(data, evidenceItems(claims, input.investigation), input.investigation?.product ?? ''));
    if (!data.review) blockers.push('The AI fact check has not run on this draft. Press "Check facts".');
    else {
      openIssues(data).forEach(x => blockers.push(`Fact check: ${x.problem} ("${x.quote.slice(0, 90)}")`));
      const s = data.review.scores;
      if (s) {
        add('Explanation', s.explanation, s.explanation < 60 ? ['Say why it helps and how to do it, not only what it is.'] : []);
        add('Engagement', s.engagement, s.engagement < 60 ? ['The opening or the flow is weak.'] : []);
        if (s.explanation < 40) blockers.push('The explanation is too weak: it does not tell the viewer why or how.');
      }
    }
  }

  // Accuracy: numbers must be traceable.
  const evidenceNums = new Set(sources.flatMap(s => numbersIn(s.title + ' ' + s.excerpt)));
  const loose = [...new Set(numbersIn(body.replace(/#\S+/g, '')))].filter(n => n.length > 1 && !evidenceNums.has(n));
  const unverified = claims.filter(c => c.status === 'unverified').length;
  const accNotes: string[] = [];
  if (loose.length) accNotes.push(`Check these numbers against a source: ${loose.slice(0, 8).join(', ')}`);
  if (unverified) accNotes.push(`${unverified} research claim(s) are unverified; do not state them as fact.`);
  const accBase = claims.length ? 100 * (claims.length - unverified) / claims.length : 50;
  if (!claims.length) accNotes.push('No audited claims behind this content.');
  add('Accuracy', accBase - loose.length * 10, accNotes);

  const hay = (title + ' ' + body).toLowerCase();
  const hits = AGENTS[agent].keywords.filter(k => hay.includes(k)).length;
  add('Relevance', 40 + hits * 15, hits < 3 ? ['Few terms connect this to the agent\'s field.'] : []);

  const dupSource = Math.max(0, ...sources.map(s => overlap(spoken, s.excerpt)));
  const dupOwn = Math.max(0, ...others.map(o => overlap(spoken, o)));
  const orig: string[] = [];
  if (dupSource > 0.15) orig.push('Passages are copied closely from a source; rewrite in your own words.');
  if (dupOwn > 0.3) orig.push('Very similar to content you already made.');
  add('Originality', 100 - dupSource * 200 - dupOwn * 120, orig);

  const sentences = spoken.split(/[.!?]+/).filter(s => s.trim());
  const avg = words(spoken).length / Math.max(1, sentences.length);
  const clar: string[] = [];
  let c = 100;
  if (avg > 22) { c -= (avg - 22) * 4; clar.push(`Sentences average ${Math.round(avg)} words; shorten them.`); }
  const w = words(spoken);
  if (language === 'sw' && w.length > 20 && w.filter(x => SW.has(x)).length / w.length < 0.08) { c -= 40; clar.push('This does not read as Kiswahili.'); }
  const target = data.plan?.targetWords ?? FORMATS[format].words;
  if (w.length > target * 1.5) { c -= 20; clar.push(`${w.length} words is long for ${FORMATS[format].label} (aim near ${target}).`); }
  // Depth decides length, so a short script is pointed out, never padded to pass.
  if (data.plan && w.length < target * 0.75) { c -= 20; clar.push(`${w.length} words against about ${target} planned: the video will be shorter than requested.`); }
  add('Clarity', c, clar);

  const domains = new Set(sources.map(s => domainOf(s.url))).size;
  add('Evidence', Math.min(100, sources.length * 15 + domains * 20), domains < 2 ? ['Use at least two independent sources.'] : []);

  const val: string[] = [];
  let v = 40;
  if (data.plan || /\?/.test(spoken.slice(0, 250))) v += 15; else val.push('Open with a question or clear hook.');
  if (/(mapungufu|changamoto|tahadhari|hata hivyo|lakini|limitation|however)/i.test(spoken)) v += 25; else val.push('Say what the limitations are.');
  if (/(unaweza|jaribu|fuatilia|tumia|kumbuka|you can|try)/i.test(spoken)) v += 20; else val.push('Give the audience something to do or remember.');
  add('Audience value', v, val);

  if (data.plan) {
    const missing = unwritten(data);
    if (missing.length) blockers.push(`${missing.length} planned section(s) are not written yet: ${missing.map(i => data.plan!.sections[i].title).join(', ')}.`);
    editorialIssues(data).forEach(x => blockers.push(`Editorial check: ${x}`));
    if (!data.review) blockers.push('The editorial review has not run.');
    weakEnds(data).forEach(x => blockers.push(`Editorial check: ${x}`));
    const told = (['introduction', 'narrative', 'naturalness', 'conclusion'] as const).filter(k => data.review?.scores?.[k] !== undefined);
    if (told.length) add('Storytelling', told.reduce((n, k) => n + data.review!.scores![k]!, 0) / told.length, told.filter(k => data.review!.scores![k]! < 60).map(k => `The reviewer found the ${k} weak.`));
  }

  return { overall: clamp(out.reduce((s, x) => s + x.score, 0) / out.length), scores: out, blockers };
}
