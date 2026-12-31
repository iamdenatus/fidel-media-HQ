import { classifySource } from '../shared/sources';
import { AGENTS, type AgentId } from '../shared/agents';
import type { Source } from '../shared/types';
import { Env, HttpError, fetchJson } from './env';

const UA = { 'User-Agent': 'FidelMediaHQ/1.0 (editorial research tool)' };
type Raw = Omit<Source, 'ref'>;
const clean = (t: unknown, n = 700) => String(t ?? '').replace(/<[^>]*>/g, ' ').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function wikipedia(q: string): Promise<Raw[]> {
  const out: Raw[] = [];
  for (const lang of ['en', 'sw']) {
    const d = await fetchJson(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=3&gsrsearch=${encodeURIComponent(q)}&prop=extracts|info&exintro=1&explaintext=1&exlimit=3&inprop=url`, { headers: UA }, 'Wikipedia');
    const pages: any[] = Object.values(d.query?.pages ?? {}).sort((a: any, b: any) => a.index - b.index);
    for (const p of pages) if (p.extract) out.push({ title: p.title, url: p.fullurl, publisher: `Wikipedia (${lang})`, kind: 'encyclopedia', excerpt: clean(p.extract, 900) });
  }
  return out;
}
async function hackernews(q: string): Promise<Raw[]> {
  const d = await fetchJson(`https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=5&query=${encodeURIComponent(q)}`, undefined, 'Hacker News');
  return (d.hits ?? []).filter((h: any) => h.url).map((h: any) => ({ title: clean(h.title), url: h.url, publisher: new URL(h.url).hostname, kind: 'community', excerpt: `Discussed on Hacker News: ${h.points} points, ${h.num_comments} comments, ${String(h.created_at).slice(0, 10)}.` }));
}
async function github(q: string): Promise<Raw[]> {
  const d = await fetchJson(`https://api.github.com/search/repositories?per_page=4&q=${encodeURIComponent(q)}`, { headers: UA }, 'GitHub');
  return (d.items ?? []).map((r: any) => ({ title: r.full_name, url: r.html_url, publisher: 'GitHub', kind: 'repository', excerpt: clean(`${r.description ?? ''} Stars: ${r.stargazers_count}. Licence: ${r.license?.spdx_id ?? 'not stated'}. Last push: ${String(r.pushed_at).slice(0, 10)}.`) }));
}
async function itunes(q: string): Promise<Raw[]> {
  const d = await fetchJson(`https://itunes.apple.com/search?entity=software&limit=3&term=${encodeURIComponent(q)}`, undefined, 'App Store');
  return (d.results ?? []).map((a: any) => ({ title: a.trackName, url: a.trackViewUrl, publisher: `Apple App Store: ${a.sellerName}`, kind: 'store', excerpt: clean(`Price: ${a.formattedPrice}. Rating ${Number(a.averageUserRating ?? 0).toFixed(1)} from ${a.userRatingCount ?? 0} ratings. ${a.description}`, 900) }));
}
async function crossref(q: string): Promise<Raw[]> {
  const d = await fetchJson(`https://api.crossref.org/works?rows=6&select=title,URL,abstract,container-title,issued,type&filter=from-pub-date:2020-01-01&query=${encodeURIComponent(q)}`, { headers: UA }, 'Crossref');
  return (d.message?.items ?? []).filter((w: any) => w.title?.[0]).map((w: any) => ({ title: clean(w.title[0]), url: w.URL, publisher: clean(w['container-title']?.[0] || 'Crossref'), kind: 'paper', excerpt: clean(`Published ${w.issued?.['date-parts']?.[0]?.[0] ?? 'n.d.'}. ${w.abstract ?? '(No abstract available: open the publication before citing its findings.)'}`, 900) }));
}
function parseRss(xml: string): Raw[] {
  const tag = (s: string, t: string) => clean((s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, ''));
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => ({ title: tag(m[1], 'title'), url: tag(m[1], 'link'), publisher: 'NASA Earth Observatory', kind: 'official', excerpt: tag(m[1], 'description') })).filter(x => /^https?:/.test(x.url));
}
async function earthFeed(): Promise<Raw[]> {
  const res = await fetch('https://science.nasa.gov/earth/earth-observatory/feed/', { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new HttpError(502, `NASA Earth Observatory failed (${res.status})`);
  return parseRss(await res.text());
}
async function earthobservatory(q: string): Promise<Raw[]> {
  const terms = q.toLowerCase().split(/\s+/).filter(w => w.length > 3);
  return (await earthFeed()).filter(i => terms.some(t => (i.title + i.excerpt).toLowerCase().includes(t))).slice(0, 3);
}
async function tavily(q: string, env: Env): Promise<Raw[]> {
  const d = await fetchJson('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.TAVILY_API_KEY}` }, body: JSON.stringify({ query: q, max_results: 6 }) }, 'Tavily');
  return (d.results ?? []).map((r: any) => ({ title: clean(r.title), url: r.url, publisher: new URL(r.url).hostname, kind: classifySource(r.url, 'web'), excerpt: clean(r.content, 900) }));
}

const PROVIDERS: Record<string, (q: string, env: Env) => Promise<Raw[]>> = { wikipedia, hackernews, github, itunes, crossref, earthobservatory, tavily };

/** Block non-web and internal targets before fetching a user-supplied address. */
export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'That is not a valid web address'); }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.port || !h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h === 'localhost' || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('['))
    throw new HttpError(400, 'Only public https:// website addresses can be inspected');
  return u;
}
export async function inspectPage(raw: string, keep = 2500): Promise<Raw> {
  let u = assertPublicUrl(raw);
  let res: Response | undefined;
  for (let i = 0; i < 4; i++) {
    res = await fetch(u.href, { headers: UA, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) { u = assertPublicUrl(new URL(loc, u).href); continue; }
    break;
  }
  if (!res?.ok) throw new HttpError(502, `The page answered ${res?.status}`);
  if (!(res.headers.get('content-type') ?? '').includes('text/')) throw new HttpError(400, 'That address is not a web page');
  const html = (await res.text()).slice(0, 400000);
  const title = clean((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1], 200) || u.hostname;
  const text = clean(html.replace(/<(script|style|nav|footer|svg|head)[\s\S]*?<\/\1>/gi, ' '), keep);
  return { title, url: u.href, publisher: u.hostname, kind: classifySource(u.href, 'official'), excerpt: text };
}

export async function gather(agent: AgentId, query: string, env: Env, officialUrl?: string) {
  const names = [...AGENTS[agent].providers, ...(env.TAVILY_API_KEY ? ['tavily'] : [])];
  const failures: string[] = [];
  const jobs: Promise<Raw[]>[] = names.map(n => PROVIDERS[n](query, env).catch(e => { failures.push(`${n}: ${e.message}`); return []; }));
  if (officialUrl) jobs.unshift(inspectPage(officialUrl).then(r => [r]).catch(e => { failures.push(`official page: ${e.message}`); return []; }));
  const seen = new Set<string>();
  const sources: Source[] = (await Promise.all(jobs)).flat()
    .filter(s => /^https?:\/\//i.test(s.url) && !seen.has(s.url) && seen.add(s.url))
    .slice(0, 18).map((s, i) => ({ ref: 'S' + (i + 1), ...s }));
  return { sources, failures };
}

/** What is moving right now, per agent. */
export async function trends(agent: AgentId) {
  const failures: string[] = [];
  const safe = (n: string, p: Promise<Raw[]>) => p.catch(e => { failures.push(`${n}: ${e.message}`); return [] as Raw[]; });
  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const jobs = agent === 'tech'
    ? [safe('Hacker News', fetchJson('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=10').then(d => d.hits.filter((h: any) => h.url).map((h: any) => ({ title: clean(h.title), url: h.url, publisher: 'Hacker News', kind: 'community', excerpt: `${h.points} points` })))),
       safe('GitHub', fetchJson(`https://api.github.com/search/repositories?sort=stars&order=desc&per_page=8&q=${encodeURIComponent('created:>' + since)}`, { headers: UA }).then(d => d.items.map((r: any) => ({ title: r.full_name, url: r.html_url, publisher: 'GitHub', kind: 'repository', excerpt: clean(r.description, 160) }))))]
    : [safe('NASA Earth Observatory', earthFeed().then(x => x.slice(0, 10))),
       safe('GitHub', fetchJson(`https://api.github.com/search/repositories?sort=stars&order=desc&per_page=8&q=${encodeURIComponent('geospatial created:>' + new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10))}`, { headers: UA }).then(d => d.items.map((r: any) => ({ title: r.full_name, url: r.html_url, publisher: 'GitHub', kind: 'repository', excerpt: clean(r.description, 160) }))))];
  return { items: (await Promise.all(jobs)).flat(), failures };
}
