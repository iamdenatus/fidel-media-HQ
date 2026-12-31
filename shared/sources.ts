/** What a source is. A demonstration or a third party is never promoted to "official". */
export function classifySource(url: string, fallback: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return fallback; }
  const host = u.hostname.replace(/^www\./, '');
  if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|loom\.com)$/.test(host) || /\/(demos?|showcase)(\/|$)/i.test(u.pathname)) return 'demonstration';
  if (/^(docs?|help|support|manual|developers?|learn)\./.test(host) || /\/(docs?|documentation|help|manual|support|guides?|reference|changelog|release-notes)(\/|$|-)/i.test(u.pathname)) return 'documentation';
  return fallback;
}
export const KIND_LABEL: Record<string, string> = {
  official: 'OFFICIAL', documentation: 'DOCUMENTATION', demonstration: 'DEMONSTRATION',
  tested: 'DIRECTLY TESTED', observation: 'OBSERVED', unverified: 'UNVERIFIED',
};
export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind.toUpperCase();
