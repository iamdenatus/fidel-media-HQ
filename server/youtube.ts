/** Public channel figures from YouTube's own RSS feed. No API key, no Google Cloud project. */
import { HttpError } from './env';

export interface PublicVideo { id: string; title: string; url: string; published: string; views: number | null; likes: number | null; viewsPerDay: number | null; likeRate: number | null }

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; FidelMediaHQ/1.0)', 'Accept-Language': 'en', Cookie: 'SOCS=CAI' };
const text = async (url: string) => {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new HttpError(502, `YouTube answered ${res.status}`);
  return res.text();
};
const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

export function parseFeed(xml: string, now = Date.now()) {
  const videos: PublicVideo[] = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const get = (re: RegExp) => e.match(re)?.[1];
    const id = get(/<yt:videoId>([\w-]+)</) ?? '';
    const published = get(/<published>([^<]+)</) ?? '';
    const num = (v?: string) => (v === undefined ? null : Number(v));
    const views = num(get(/<media:statistics views="(\d+)"/)), likes = num(get(/<media:starRating count="(\d+)"/));
    const days = Math.max(1, (now - Date.parse(published)) / 86400000);
    return { id, title: decode(get(/<title>([\s\S]*?)<\/title>/) ?? ''), url: get(/<link rel="alternate" href="([^"]+)"/) ?? `https://www.youtube.com/watch?v=${id}`, published, views, likes,
      viewsPerDay: views === null ? null : Math.round((views / days) * 10) / 10, likeRate: views && likes !== null ? Math.round((likes / views) * 1000) / 10 : null };
  });
  return { channel: decode(xml.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ''), videos };
}

/** Accepts a channel ID, a channel link or an @handle. */
export async function channelId(input: string): Promise<string> {
  const direct = input.match(/(?:^|channel\/)(UC[\w-]{22})/)?.[1];
  if (direct) return direct;
  const handle = input.match(/^(?:https:\/\/(?:www\.|m\.)?youtube\.com\/)?(@[\w.-]{3,40})/)?.[1];
  if (!handle) throw new HttpError(400, 'Enter an @handle, a channel link or a channel ID starting with UC');
  const page = await text(`https://www.youtube.com/${handle}`);
  const id = page.match(/(?:channel_id=|"externalId":"|<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/)(UC[\w-]{22})/)?.[1];
  if (!id) throw new HttpError(502, 'Could not read that channel page. Paste the channel ID (starts with UC) instead.');
  return id;
}

export async function publicChannel(input: string) {
  const id = await channelId(input.trim());
  return { id, ...parseFeed(await text(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`)) };
}
