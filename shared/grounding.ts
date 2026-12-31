/** Evidence traceability: every scene cites evidence items, and risky claims must be backed by the items cited. */
import type { Claim, ContentData, Scene, Source } from './types';
import type { Investigation } from './investigation';

export type ItemStatus = 'tested' | 'observed' | 'documented' | 'demonstration' | 'opinion' | 'unverified';
export interface Item { id: string; status: ItemStatus; text: string; media: string[] }

export const STATUS_LABEL: Record<ItemStatus, string> = {
  tested: 'DIRECTLY TESTED', observed: 'OBSERVED, NOT TESTED', documented: 'OFFICIALLY DOCUMENTED',
  demonstration: 'DEMONSTRATION ONLY', opinion: 'OPINION', unverified: 'UNVERIFIED',
};

/** Ids are stable: F-numbers come from the investigation, C-numbers from the order of the research claims. */
export function evidenceItems(claims: Claim[], investigation?: Investigation | null): Item[] {
  if (investigation?.findings?.length) {
    return investigation.findings.map(f => ({
      id: f.id,
      status: f.status === 'seen' ? 'observed' as const : f.status,
      text: [f.feature, f.claim, f.note].filter(Boolean).join('. '),
      media: [f.videoId, f.mediaId].filter(Boolean) as string[],
    }));
  }
  return claims.map((c, i) => ({
    id: 'C' + (i + 1),
    status: c.status === 'verified' ? 'documented' as const : c.status,
    text: c.text, media: [],
  }));
}

/** "F1, F2", ["F1","F2"] and "F1 and F2" all mean two separate ids. */
export function parseRefs(v: unknown): string[] {
  const text = Array.isArray(v) ? v.join(' ') : typeof v === 'string' ? v : '';
  return [...new Set(text.toUpperCase().match(/\b[A-Z]\d{1,3}\b/g) ?? [])];
}

const STRONG: ItemStatus[] = ['tested', 'observed', 'documented'];

/**
 * Turns what the model named into valid references and at most one recording per scene.
 * A recording is only attached if the scene cites the finding it belongs to.
 */
export function assignEvidence(scene: Scene, raw: { refs?: unknown; recording?: unknown; evidence?: unknown }, items: Item[]) {
  const byId = new Map(items.map(x => [x.id, x]));
  const wanted = parseRefs(raw.recording);
  const named = [...new Set([...parseRefs(raw.refs), ...parseRefs(raw.evidence), ...wanted])];
  const refs = named.filter(id => byId.has(id));
  const bad = named.filter(id => !byId.has(id));
  const withMedia = [...wanted, ...refs].map(id => byId.get(id)).filter((x): x is Item => !!x?.media.length);
  const pick = withMedia.find(x => x.status === 'tested') ?? withMedia[0];
  scene.refs = refs.length ? refs : undefined;
  scene.badRefs = bad.length ? bad : undefined;
  if (pick) scene.assetId = pick.media[0]; else delete scene.assetId;
}

/** A claim type, how it appears in a script (Kiswahili or English) and what evidence must mention to support it. */
const CONCEPTS: { name: string; said: RegExp; support: RegExp }[] = [
  { name: 'price or payment', said: /\b(malipo|kulipia|unalipia|inalipiwa|zinalipiwa|ulipe|bila malipo|ni bure|bure kabisa|subscription|premium|paid plan|for free|is free|costs?)\b|\$\s?\d|shilingi/i, support: /\b(price|priced|paid|pay|payment|free|subscription|cost|fee|bei|malipo|bure)\b|\$\s?\d/i },
  { name: 'offline use', said: /\boffline\b|bila (mtandao|intaneti|internet)|without (an )?internet/i, support: /\boffline\b|bila (mtandao|intaneti)|without (an )?internet/i },
  { name: 'a web version', said: /web ?app|web application|kwenye kivinjari|in (a|your) browser/i, support: /web ?app|web application|browser/i },
  { name: 'syncing', said: /\bsync\b|kusawazisha|sawazisha/i, support: /\bsync|sawazisha/i },
  { name: 'an integration', said: /integrat|inaunganishwa na|unganisha na (app|programu|huduma)|works with (google|microsoft|notion)/i, support: /integrat|import|export|connect/i },
  { name: 'speed or performance', said: /haraka zaidi|kasi zaidi|\bfaster\b|mara (mbili|tatu|kumi|\d+) zaidi|\d+x\b/i, support: /fast|speed|perform|haraka|kasi/i },
  { name: 'an endorsement', said: /imeidhinishwa|inapendekezwa rasmi|officially recommended|endorsed|certified/i, support: /endors|certif|officially recommended/i },
  { name: 'security or encryption', said: /encrypt|usimbaji|haiwezi kudukuliwa|salama (kabisa|100)|\b(ni|zipo) salama\b|milele|forever|faragha kamili|completely (private|secure)|is (safe|secure)/i, support: /encrypt|secur|privacy|private/i },
  { name: 'a supported device or system', said: /(inapatikana|inafanya kazi|kuitumia|pakua|available|works|runs|supports)[^.!?]*\b(android|iphone|ipad|ios|windows|linux|macos)\b|\b(android|iphone|ipad|ios|windows|linux|macos)\b[^.!?]*(inapatikana|inafanya kazi)/i, support: /\b(android|iphone|ipad|ios|windows|linux|macos)\b/i },
];
const HEDGE = /haijathibitishwa|hatujathibitisha|hatukujaribu|hatujajaribu|inadaiwa|inasemekana|onyesho|\bdemo\b|demonstration|video (ya|inayoonyesha)|kwa mujibu|wanasema|inasema|unconfirmed|we have not (tested|confirmed)|reportedly/i;
/** "We have not tested / confirmed X", in active or passive form. */
const NOT_CHECKED = /\bha\w{0,7}(jaribu|jaribiwa|thibitisha|thibitishwa|pima|pimwa)\b|not (yet |been )*(tested|confirmed|measured)/i;
/** "We have not confirmed WHETHER it needs payment" asserts nothing. */
const WHETHER = /(\bha\w{0,7}(thibitisha|thibitishwa|jaribu)\b|not (been )?(confirmed|tested))\s+(kama|iwapo|ikiwa|whether|if)\b/i;
const ATTRIBUTED = /kwa mujibu|wanasema|inasema|wamesema|watengenezaji|according to|developer|\bsays\b/i;
const SAID_TESTED = /\b(nimejaribu|tumejaribu|nilijaribu|tulijaribu|tulipojaribu|katika majaribio yetu|i tested|we tested|i tried|we tried|in our test)/i;
const CAPABILITY = /\b(unaweza|inaweza|ina(ruhusu|kuwezesha|fanya|hifadhi|onyesha|toa|unganisha)|you can|lets you|it (has|can|saves|shows))\b/i;
/** An invented scenario is allowed to mention money or devices, as long as it says nothing about the product. */
const IMAGINED = /^\W*(tuseme|fikiria|kwa mfano|imagine|suppose|for example)\b/i;
const ABOUT_PRODUCT = /\b(app|programu|software)\b|\b(inahitaji|inafanya|inaruhusu|inakuwezesha)\b/i;
const NOT_A_MENU = ['tanzania', 'kiswahili', 'english', 'kiingereza', 'android', 'iphone', 'windows', 'linux', 'google', 'microsoft'];
const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter(Boolean);
/** Names of screens, menus and buttons: quoted text, or capitalised English words in a sentence about settings. */
function uiTerms(sentence: string, product: string): string[] {
  if (!/settings|mipangilio|menyu|\bmenu\b/i.test(sentence)) return [];
  const quoted = [...sentence.matchAll(/["“'‘]([A-Z][^"”'’]{2,50})["”'’]/g)].map(m => m[1]);
  const rest = sentence.replace(/["“'‘][^"”'’]*["”'’]/g, ' ');
  const caps = [...rest.matchAll(/(?<=[\p{Ll},] )([A-Z][a-z]+(?: (?:and |notes|links|files|[A-Z][a-z]+))*)/gu)].map(m => m[1]);
  const skip = new Set([product.toLowerCase(), 'settings', 'mipangilio', 'menu', ...NOT_A_MENU]);
  return [...quoted, ...caps].map(t => t.trim()).filter(t => !skip.has(t.toLowerCase()));
}

export function checkGrounding(data: ContentData, items: Item[], product: string): string[] {
  const out: string[] = [];
  const byId = new Map(items.map(x => [x.id, x]));
  const mediaOwner = new Map(items.flatMap(x => x.media.map(m => [m, x.id] as const)));
  const strong = items.filter(x => STRONG.includes(x.status));
  const corpus = (list: Item[]) => list.map(x => x.text).join('\n').toLowerCase();
  const risky = (text: string, support: Item[], where: string) => {
    for (const s of sentences(text)) {
      const basis = support.filter(x => STRONG.includes(x.status) || (x.status === 'demonstration' && HEDGE.test(s)));
      const hay = corpus(basis);
      // Questions assert nothing.
      if (WHETHER.test(s) || /\?\W*$/.test(s)) continue;
      if (IMAGINED.test(s) && !ABOUT_PRODUCT.test(s) && !(product && s.toLowerCase().includes(product.toLowerCase()))) continue;
      for (const c of CONCEPTS) {
        if (!c.said.test(s)) continue;
        const backing = basis.filter(x => c.support.test(x.text.toLowerCase()));
        // Naming a feature we say we did not try is honest. It does not excuse a price or other claim added to it.
        if (!backing.length) { if (!(c.name === 'syncing' && NOT_CHECKED.test(s))) out.push(`${where} makes a claim about ${c.name} that the cited evidence does not support: "${s.slice(0, 110)}"`); }
        else if (['price or payment', 'speed or performance', 'security or encryption'].includes(c.name) && backing.every(x => x.status === 'documented') && !ATTRIBUTED.test(s))
          out.push(`${where} states the developer's claim about ${c.name} as fact; say who says it: "${s.slice(0, 110)}"`);
      }
      for (const t of uiTerms(s, product)) if (!hay.includes(t.toLowerCase())) out.push(`${where} points the viewer to "${t}", which the cited evidence does not mention.`);
    }
  };

  data.scenes.forEach((scene, i) => {
    const where = `Scene ${i + 1}`;
    const refs = scene.refs ?? [];
    if (scene.badRefs?.length) out.push(`${where} cites evidence that does not exist: ${scene.badRefs.join(', ')}.`);
    const missing = refs.filter(id => !byId.has(id));
    if (missing.length) out.push(`${where} cites evidence that does not exist: ${missing.join(', ')}.`);
    const cited = refs.map(id => byId.get(id)).filter((x): x is Item => !!x);
    const owner = scene.assetId ? mediaOwner.get(scene.assetId) : undefined;
    if (owner && !refs.includes(owner)) out.push(`${where} shows the recording of ${owner} but does not cite it.`);
    risky(scene.narration, cited, where);
    const words = scene.narration;
    if (cited.some(x => x.status === 'demonstration') && !/onyesho|\bdemo|video (ya|inayoonyesha)|shown in a (video|demonstration)/i.test(words))
      out.push(`${where} cites a demonstration and must say the feature was only shown in a demonstration.`);
    if (cited.some(x => x.status === 'unverified') && !NOT_CHECKED.test(words) && !HEDGE.test(words))
      out.push(`${where} cites unverified evidence and must say it is not confirmed.`);
    if (SAID_TESTED.test(words) && !cited.some(x => x.status === 'tested')) out.push(`${where} says something was tested but cites no tested evidence.`);
    if (cited.length && !cited.some(x => ['tested', 'observed'].includes(x.status)) && sentences(words).some(s => /tumeshuhudia|tumeona|tuliona|we (saw|witnessed)/i.test(s) && !/onyesho|\bdemo|\bvideo\b|demonstration/i.test(s)))
      out.push(`${where} says we saw it ourselves, but the cited evidence is not our own observation.`);
    if (!refs.length && product && scene.narration.toLowerCase().includes(product.toLowerCase()) && CAPABILITY.test(scene.narration))
      out.push(`${where} says what ${product} does without citing any evidence.`);
  });
  risky([data.caption, data.linkedin, ...data.carousel.map(c => c.body), ...data.titles, data.thumbnail.headline].filter(Boolean).join('. '), strong, 'The caption, post or slides');
  return [...new Set(out)];
}

const flat = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A fact-check finding stands while the sentence it quotes is still in the content. */
export function openIssues(data: ContentData) {
  const hay = flat([...data.scenes.map(s => s.narration), data.caption, data.linkedin, ...data.titles, ...data.carousel.flatMap(c => [c.title, c.body]), data.thumbnail.headline].join(' '));
  return (data.review?.issues ?? []).filter(x => flat(x.quote) && hay.includes(flat(x.quote)));
}
export type { Source };
