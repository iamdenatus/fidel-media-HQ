import { Env, HttpError, fetchJson } from './env';

export const youtubeId = (url: string) =>
  url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/))([\w-]{11})/)?.[1] ?? null;

export async function youtubeStats(env: Env, ids: string[]) {
  if (!env.YOUTUBE_API_KEY) throw new HttpError(409, 'YOUTUBE_API_KEY is not configured');
  const d = await fetchJson(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(0, 50).join(',')}&key=${env.YOUTUBE_API_KEY}`, undefined, 'YouTube');
  const num = (v: unknown) => (v === undefined ? null : Number(v));
  return (d.items ?? []).map((v: any) => ({ id: v.id as string, views: num(v.statistics.viewCount), likes: num(v.statistics.likeCount), comments: num(v.statistics.commentCount) }));
}

export async function linkedinWhoami(env: Env) {
  if (!env.LINKEDIN_ACCESS_TOKEN) throw new HttpError(409, 'LINKEDIN_ACCESS_TOKEN is not configured');
  return fetchJson('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${env.LINKEDIN_ACCESS_TOKEN}` } }, 'LinkedIn');
}

/** Official "Share on LinkedIn" endpoint (text posts, w_member_social). */
export async function linkedinPost(env: Env, text: string): Promise<string> {
  if (!text.trim() || text.length > 3000) throw new HttpError(400, 'A LinkedIn post needs 1 to 3000 characters');
  const me = await linkedinWhoami(env);
  const res = await fetch('https://api.linkedin.com/v2/ugcPosts', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${env.LINKEDIN_ACCESS_TOKEN}`, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' },
    body: JSON.stringify({
      author: `urn:li:person:${me.sub}`, lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'NONE' } },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    }),
  });
  if (!res.ok) throw new HttpError(502, `LinkedIn refused the post (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const id = res.headers.get('x-restli-id') ?? '';
  return id ? `https://www.linkedin.com/feed/update/${id}/` : '';
}
