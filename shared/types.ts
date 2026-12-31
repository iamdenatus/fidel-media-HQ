export type ClaimStatus = 'verified' | 'opinion' | 'unverified';
export interface Claim { text: string; status: ClaimStatus; refs: string[]; note?: string; basis?: string }
export interface Source { ref: string; title: string; url: string; publisher: string; kind: string; excerpt: string }
export interface Scene { heading: string; narration: string; visual: string; assetId?: string; chart?: string; silent?: boolean;
  /** Evidence items this scene's statements rest on, and any the writer named that do not exist. */
  refs?: string[]; badRefs?: string[];
  /** A plain text card stands in because no picture could be made. */
  card?: boolean;
}
export interface Review {
  by: string;
  issues: { quote: string; problem: string }[];
  scores?: { explanation: number; engagement: number; originality: number };
}
export interface ContentData {
  scenes: Scene[];
  titles: string[];
  caption: string;
  hashtags: string[];
  linkedin: string;
  carousel: { title: string; body: string }[];
  thumbnail: { headline: string; concept: string };
  handsOnTested?: boolean;
  /** What the audience gains. Content without an answer is rejected. */
  value?: string;
  /** Written against evidence references, so the grounding checks apply. */
  grounded?: boolean;
  review?: Review;
}
export const emptyData = (): ContentData => ({
  scenes: [], titles: [], caption: '', hashtags: [], linkedin: '', carousel: [], thumbnail: { headline: '', concept: '' },
});

/** AI output and stored JSON are untrusted: force them into shape. */
export function normalizeData(raw: any): ContentData {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const a = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  return {
    scenes: a(raw?.scenes).map(x => ({ heading: s(x?.heading), narration: s(x?.narration), visual: s(x?.visual), assetId: s(x?.assetId) || undefined, chart: s(x?.chart) || undefined, silent: x?.silent === true || undefined,
      refs: a(x?.refs).map(s).filter(Boolean).length ? a(x.refs).map(s).filter(Boolean) : undefined,
      badRefs: a(x?.badRefs).map(s).filter(Boolean).length ? a(x.badRefs).map(s).filter(Boolean) : undefined,
      card: x?.card === true || undefined })),
    titles: a(raw?.titles).map(s).filter(Boolean),
    caption: s(raw?.caption),
    hashtags: a(raw?.hashtags).map(s).filter(Boolean).map(h => (h.startsWith('#') ? h : '#' + h).replace(/\s+/g, '')),
    linkedin: s(raw?.linkedin),
    carousel: a(raw?.carousel).map(x => ({ title: s(x?.title), body: s(x?.body) })),
    thumbnail: { headline: s(raw?.thumbnail?.headline), concept: s(raw?.thumbnail?.concept) },
    handsOnTested: raw?.handsOnTested === true,
    value: s(raw?.value),
    grounded: raw?.grounded === true || undefined,
    review: raw?.review && Array.isArray(raw.review.issues) ? {
      by: s(raw.review.by),
      issues: a(raw.review.issues).map(x => ({ quote: s(x?.quote), problem: s(x?.problem) })).filter(x => x.quote && x.problem),
      scores: raw.review.scores,
    } : undefined,
  };
}
