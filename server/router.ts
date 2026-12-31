import { AGENTS, FORMATS, type AgentId, type FormatId } from '../shared/agents';
import type { Source } from '../shared/types';
import { auditClaims } from '../shared/evidence';
import { Env, HttpError, fetchJson } from './env';
import { analyse, complete, geminiModel, problemsOf, reviewContent, workersModel, writeContent } from './ai';
import { covered, deepen, planVideo, problemSections, writePackage, writeSection, type Job } from './longform';
import { LENGTHS, editorialIssues, placeSection, weakEnds, type LengthId } from '../shared/longform';
import { normalizeData } from '../shared/types';
import { openIssues, evidenceItems } from '../shared/grounding';
import { gather, trends, inspectPage } from './research';
import { speak } from './voice';
import { findVisual } from './visuals';
import { push } from './push';
import { publicChannel } from './youtube';
import { vapidOf } from './tick';
import { linkedinPost, linkedinWhoami, youtubeId, youtubeStats } from './social';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

/** PostgREST calls made with the caller's own token, so row level security always applies. */
function db(env: Env, token: string) {
  const headers = {
    apikey: env.SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
  const url = (path: string) => `${env.SUPABASE_URL}/rest/v1/${path}`;
  return {
    get: (path: string) => fetchJson(url(path), { headers }, 'Database'),
    insert: (table: string, body: unknown) =>
      fetchJson(url(table), { method: 'POST', headers, body: JSON.stringify(body) }, 'Database'),
    patch: (path: string, body: unknown) =>
      fetchJson(url(path), { method: 'PATCH', headers, body: JSON.stringify(body) }, 'Database'),
    rpc: (fn: string) => fetchJson(url('rpc/' + fn), { method: 'POST', headers, body: '{}' }, 'Database'),
  };
}

async function authorise(req: Request, env: Env) {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, 'Sign in first');
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new HttpError(401, 'Your session has expired. Sign in again.');
  const d = db(env, token);
  if ((await d.rpc('is_member')) !== true) {
    throw new HttpError(403, 'This account is not a member of this workspace');
  }
  return d;
}

const note = (d: ReturnType<typeof db>, event: string, detail: string) =>
  d.insert('logs', { level: 'warn', event, detail: detail.slice(0, 500) }).catch(() => {});

const str = (v: unknown, name: string, max = 300) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) {
    throw new HttpError(400, `${name} is required (max ${max} characters)`);
  }
  return v.trim();
};
const agentOf = (v: unknown): AgentId => {
  if (v !== 'tech' && v !== 'spatial') throw new HttpError(400, 'Unknown agent');
  return v;
};
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v)) throw new HttpError(400, 'Invalid id');
  return v;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });

export function integrationStatus(env: Env) {
  return [
    {
      id: 'gemini',
      group: 'AI provider',
      name: 'Google Gemini',
      configured: !!env.GEMINI_API_KEY,
      vars: 'GEMINI_API_KEY',
      note: `Model ${geminiModel(env)}. Free tier with rate limits; Google may use free-tier data to improve its products.`,
    },
    {
      id: 'workersai',
      group: 'AI provider',
      name: 'Cloudflare Workers AI',
      configured: !!env.AI,
      vars: 'AI binding (wrangler.toml)',
      note: `Model ${workersModel(env)}. No key; 10,000 free neurons a day. Used when Gemini is absent or fails.`,
    },
    {
      id: 'tavily',
      group: 'Search',
      name: 'Tavily web search',
      configured: !!env.TAVILY_API_KEY,
      vars: 'TAVILY_API_KEY',
      note: 'Optional. Wikipedia, Hacker News, GitHub, App Store, Crossref and NASA need no key.',
    },
    {
      id: 'azure',
      group: 'Voice',
      name: 'Azure Speech (Daudi, sw-TZ)',
      configured: !!(env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION),
      vars: 'AZURE_SPEECH_KEY, AZURE_SPEECH_REGION',
      note: 'Preferred Tanzanian male voice. Free F0 tier: 0.5M characters a month.',
    },
    {
      id: 'geminivoice',
      group: 'Voice',
      name: 'Gemini voice',
      configured: !!env.GEMINI_API_KEY,
      vars: 'GEMINI_API_KEY',
      note: 'Male voice, used when Azure is absent or fails. Listen and approve before relying on its accent.',
    },
    {
      id: 'youtube',
      group: 'Social & media',
      name: 'YouTube statistics',
      configured: !!env.YOUTUBE_API_KEY,
      vars: 'YOUTUBE_API_KEY',
      note: 'Reads public views, likes and comments. Uploading stays manual.',
    },
    {
      id: 'linkedin',
      group: 'Social & media',
      name: 'LinkedIn posting',
      configured: !!env.LINKEDIN_ACCESS_TOKEN,
      vars: 'LINKEDIN_ACCESS_TOKEN',
      note: 'Text posts to your profile. Token expires about every 60 days.',
    },
  ];
}

export async function handle(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const path = new URL(req.url).pathname.replace(/^\/api\//, '');
  let database: ReturnType<typeof db> | undefined;

  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      throw new HttpError(500, 'SUPABASE_URL and SUPABASE_ANON_KEY are not set on the server');
    }
    if (path === 'health') return json({ ok: true });

    database = await authorise(req, env);
    const d = database;

    if (path === 'status' && req.method === 'GET') {
      return json({ integrations: integrationStatus(env) });
    }

    if (path === 'push/key' && req.method === 'GET') {
      return json({ key: vapidOf(env)?.publicKey ?? null, background: !!env.CRON_SECRET });
    }

    if (req.method !== 'POST') {
      throw new HttpError(405, 'Method not allowed');
    }

    const body: any = await req.json().catch(() => {
      throw new HttpError(400, 'Invalid request body');
    });

    // A draft, its research, and a save that refuses to overwrite anything changed or approved meanwhile.
    const draftJob = async (id: unknown) => {
      const [c] = await d.get(`content?id=eq.${uuid(id)}`);
      if (!c) throw new HttpError(404, 'Content not found');
      if (!['draft', 'pending'].includes(c.status)) throw new HttpError(409, 'Only a draft can be checked or rewritten, so approved work stays as it is');
      const [research] = c.research_id ? await d.get(`research?id=eq.${c.research_id}`) : [];
      if (!research) throw new HttpError(409, 'This content has no research to check against');
      const sources: Source[] = await d.get(`sources?research_id=eq.${research.id}&order=ref`);
      const claims = auditClaims(research.claims, sources);
      const save = async (patch: object) => {
        const rows = await d.patch(`content?id=eq.${c.id}&status=in.(draft,pending)&updated_at=eq.${encodeURIComponent(c.updated_at)}`, patch);
        if (!rows.length) throw new HttpError(409, 'This item changed while it was being worked on, so nothing was overwritten. Try again.');
      };
      const job: Job = { agent: c.agent, language: c.language, series: c.series, topic: research.topic, summary: research.summary, claims, sources, investigation: research.investigation };
      return { c, research, claims, job, data: normalizeData(c.data), save };
    };

    switch (path) {
      case 'test': {
        const id = str(body.id, 'id', 30);
        if (id === 'gemini' || id === 'workersai') {
          const only: Env =
            id === 'gemini' ? { ...env, AI: undefined } : { ...env, GEMINI_API_KEY: undefined };
          const r = await complete(only, 'Reply with JSON only.', 'Return {"ok": true}');
          if (!r) throw new HttpError(409, 'Not configured');
          return json({ message: `Working (${r.provider})` });
        }
        if (id === 'azure' || id === 'geminivoice') {
          const r = await speak(
            env,
            'Habari, karibu.',
            'sw',
            id === 'azure' ? 'azure' : 'gemini'
          );
          return json({ message: `Working: ${r.provider}, ${r.audio.length} bytes of audio` });
        }
        if (id === 'linkedin') {
          const me = await linkedinWhoami(env);
          return json({
            message: `Token valid for ${me.name ?? me.sub}. Posting is proven only by a first real post.`,
          });
        }
        if (id === 'youtube') {
          await youtubeStats(env, ['jNQXAC9IVRw']);
          return json({ message: 'Working' });
        }
        if (id === 'tavily') {
          if (!env.TAVILY_API_KEY) throw new HttpError(409, 'Not configured');
          await fetchJson(
            'https://api.tavily.com/search',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${env.TAVILY_API_KEY}`,
              },
              body: JSON.stringify({ query: 'GIS', max_results: 1 }),
            },
            'Tavily'
          );
          return json({ message: 'Working' });
        }
        throw new HttpError(400, 'Unknown integration');
      }
      case 'push/test': {
        const vapid = vapidOf(env);
        if (!vapid) throw new HttpError(409, 'Notification keys are not configured on the server');
        const subs: any[] = await d.get('push_subscriptions?select=endpoint,p256dh,auth');
        if (!subs.length) throw new HttpError(409, 'Turn notifications on first');
        const results = await Promise.all(subs.slice(0, 8).map((s) => push(s, { title: 'FIDEL MEDIA HQ', body: 'Test notification. Reminders will look like this.', url: '/calendar' }, vapid)));
        const sent = results.filter((r) => r.ok).length;
        if (!sent) throw new HttpError(502, results[0].error ?? 'Not delivered');
        return json({ message: `Accepted by the push service for ${sent} device(s)` });
      }
      case 'youtube/public':
        return json(await publicChannel(str(body.channel, 'Channel', 200)));
      case 'trends':
        return json(await trends(agentOf(body.agent)));
      case 'inspect':
        return json(await inspectPage(str(body.url, 'url', 2000)));
      case 'research': {
        const agent = agentOf(body.agent);
        const topic = str(body.topic, 'Topic');
        const officialUrl = body.url ? str(body.url, 'Website', 2000) : undefined;
        const { sources, failures } = await gather(agent, topic, env, officialUrl);
        let aiError = '';
        const a = await analyse(env, agent, topic, sources).catch(async (e) => {
          aiError = e.message;
          return analyse({ ...env, AI: undefined, GEMINI_API_KEY: undefined }, agent, topic, sources);
        });
        const [row] = await d.insert('research', {
          agent,
          topic,
          summary: a.summary,
          claims: a.claims,
          gaps: a.gaps,
          ai_provider: a.provider,
        });
        if (sources.length) {
          await d.insert('sources', sources.map((s) => ({ ...s, research_id: row.id, agent })));
        }
        if (a.ideas.length) {
          await d.insert('ideas', a.ideas.map((i: any) => ({ ...i, agent, research_id: row.id })));
        }
        return json({
          id: row.id,
          sources: sources.length,
          failures: aiError ? [...failures, 'AI: ' + aiError] : failures,
        });
      }
      case 'generate': {
        const agent = agentOf(body.agent);
        const format = body.format as FormatId;
        if (!Object.hasOwn(FORMATS, format)) throw new HttpError(400, 'Unknown format');
        const language = body.language === 'en' ? 'en' : 'sw';
        const series = AGENTS[agent].series.includes(body.series)
          ? body.series
          : AGENTS[agent].series[0];
        const [research] = await d.get(`research?id=eq.${uuid(body.research_id)}&agent=eq.${agent}`);
        if (!research) throw new HttpError(404, 'Research not found for this agent');
        const sources: Source[] = await d.get(`sources?research_id=eq.${research.id}&order=ref`);
        const out = await writeContent(env, {
          agent,
          format,
          language,
          series,
          topic: research.topic,
          summary: research.summary,
          claims: auditClaims(research.claims, sources),
          sources,
          investigation: research.investigation,
        });
        if (out.skipped) await note(d, 'generate', `Preferred model skipped: ${out.skipped}`);
        const [row] = await d.insert('content', {
          agent,
          research_id: research.id,
          series,
          format,
          language,
          platform: FORMATS[format].platform,
          title: (out.data.titles[0] || research.topic).slice(0, 300),
          data: out.data,
          ai_provider: out.provider,
        });
        return json({ id: row.id, provider: out.provider });
      }
      // Long-form: read the sources in full, plan, then write one section per request so nothing is cut short.
      case 'deepen':
      case 'plan': {
        const agent = agentOf(body.agent);
        const [research] = await d.get(`research?id=eq.${uuid(body.research_id)}&agent=eq.${agent}`);
        if (!research) throw new HttpError(404, 'Research not found for this agent');
        const sources: Source[] = await d.get(`sources?research_id=eq.${research.id}&order=ref`);
        const claims = auditClaims(research.claims, sources);
        if (path === 'deepen') {
          const more = await deepen(env, agent, research.topic, sources, claims);
          for (const x of more.sources) await d.patch(`sources?research_id=eq.${research.id}&ref=eq.${encodeURIComponent(x.ref)}`, { excerpt: x.excerpt });
          if (more.claims.length) await d.patch(`research?id=eq.${research.id}`, { claims: [...research.claims, ...more.claims] });
          return json({ pages: more.sources.length, claims: more.claims.length });
        }
        const length: LengthId = Object.hasOwn(LENGTHS, body.length) ? body.length : 'standard';
        const series = AGENTS[agent].series.includes(body.series) ? body.series : AGENTS[agent].series[0];
        const language = body.language === 'en' ? 'en' : 'sw';
        const earlier: any[] = await d.get(`content?agent=eq.${agent}&status=in.(approved,scheduled,published)&research.topic=ilike.${encodeURIComponent(research.topic.replace(/[*%]/g, ' '))}&select=title,data,research!inner(topic)&order=created_at.desc&limit=8`);
        const out = await planVideo(env, { agent, language, series, topic: research.topic, summary: research.summary, claims, sources, investigation: research.investigation, covered: covered(earlier) }, length);
        if (out.skipped) await note(d, 'plan', `Preferred model skipped: ${out.skipped}`);
        const [row] = await d.insert('content', {
          agent, research_id: research.id, series, format: 'youtube', language, platform: 'youtube',
          title: (out.data.titles[0] || research.topic).slice(0, 300), data: out.data, ai_provider: out.provider,
        });
        return json({ id: row.id, sections: out.data.plan!.sections.length, targetWords: out.data.plan!.targetWords, covered: earlier.length });
      }
      case 'section': {
        const { c, job, data, save } = await draftJob(body.content_id);
        const plan = data.plan;
        const index = Number(body.index);
        if (!plan || !Number.isInteger(index) || !plan.sections[index]) throw new HttpError(400, 'There is no such planned section');
        const out = await writeSection(env, job, plan, index, data.scenes);
        if (out.skipped) await note(d, 'section', `Preferred model skipped: ${out.skipped}`);
        const next = { ...data, scenes: placeSection(data.scenes, index, out.scenes) };
        delete next.review;
        await save({ data: next, ai_provider: out.provider });
        return json({ id: c.id, scenes: out.scenes.length });
      }
      // One model call per request: check, then rewrite if needed, then check again.
      case 'review':
      case 'revise': {
        const { c, job, data, save, research, claims } = await draftJob(body.content_id);
        const items = evidenceItems(claims, research.investigation), product = research.investigation?.product ?? '';
        const all = (x: typeof data) => [...problemsOf(x, items, product), ...(x.plan ? [...editorialIssues(x), ...weakEnds(x)] : [])];
        if (path === 'review') {
          const review = await reviewContent(env, { data, claims, investigation: research.investigation, language: c.language });
          await save({ data: { ...data, grounded: true, review } });
          return json({ problems: all({ ...data, review }) });
        }
        const problems = all(data);
        if (!problems.length) return json({ changed: false });
        if (data.plan) {
          // A long script is repaired section by section: rewriting it whole would shorten it.
          const { bySection, rest } = problemSections(problems, data.scenes);
          const [first] = [...bySection.keys()].sort((a, b) => a - b);
          if (first === undefined && !rest.length) return json({ changed: false });
          const next = { ...data };
          if (first !== undefined) {
            const out = await writeSection(env, job, data.plan, first, data.scenes, bySection.get(first));
            next.scenes = placeSection(data.scenes, first, out.scenes);
            // A score of text that no longer exists must not keep steering the repairs here.
            if (next.review?.scores) {
              const scores = { ...next.review.scores };
              if (first === 0) delete scores.introduction;
              if (first === data.plan.sections.length - 1) delete scores.conclusion;
              next.review = { ...next.review, scores };
            }
          } else Object.assign(next, await writePackage(env, job, data, rest));
          // What was fixed no longer applies; what is left waits for its own request.
          const left = [...bySection.keys()].filter(k => k !== first).length + (first !== undefined && rest.length ? 1 : 0);
          if (next.review) next.review = { ...next.review, issues: openIssues(next) };
          // Keep a title the editor chose; follow the rewrite only if it was still the first suggestion.
          await save({ title: c.title === data.titles[0]?.slice(0, 300) ? (next.titles[0] || c.title).slice(0, 300) : c.title, data: next });
          return json({ changed: true, more: left > 0 });
        }
        const out = await writeContent(env, {
          agent: c.agent, format: c.format, language: c.language, series: c.series, topic: research.topic,
          summary: research.summary, claims, sources: job.sources, investigation: research.investigation, fix: { previous: data, problems },
        });
        if (!out.provider) throw new HttpError(409, 'No AI provider is configured for a rewrite');
        await save({ title: (out.data.titles[0] || c.title).slice(0, 300), data: out.data, ai_provider: out.provider });
        return json({ changed: true });
      }
      case 'tts': {
        const only = ['azure', 'gemini', 'workers'].includes(body.voice) ? body.voice : undefined;
        const out = await speak(env, str(body.text, 'Narration', 3000), body.language === 'en' ? 'en' : 'sw', only);
        return new Response(out.audio as Uint8Array<ArrayBuffer>, {
          headers: { 'Content-Type': out.mime, 'X-Voice': out.provider, 'X-Voice-Id': out.id, ...CORS_HEADERS },
        });
      }
      case 'visual': {
        const scene = { heading: String(body.heading ?? '').slice(0, 200), narration: String(body.narration ?? '').slice(0, 3000), visual: String(body.visual ?? '').slice(0, 600) };
        if (!scene.heading && !scene.narration && !scene.visual) throw new HttpError(400, 'The scene is empty');
        const out = await findVisual(env, {
          topic: str(body.topic, 'Title'), agent: agentOf(body.agent), scene, illustrate: body.illustrate === true,
          exclude: Array.isArray(body.exclude) ? body.exclude.map(String).slice(0, 40) : [],
        });
        return new Response(out.body as ArrayBuffer, {
          headers: { 'Content-Type': out.mime, 'X-Name': encodeURIComponent(out.name), 'X-Credit': encodeURIComponent(out.credit), 'X-License': out.license, ...CORS_HEADERS },
        });
      }
      case 'publish/linkedin': {
        const [c] = await d.get(`content?id=eq.${uuid(body.content_id)}`);
        if (!c) throw new HttpError(404, 'Content not found');
        if (!['approved', 'scheduled', 'failed'].includes(c.status)) {
          throw new HttpError(409, 'Approve the content before publishing');
        }
        const base = { content_id: c.id, agent: c.agent, platform: 'linkedin', method: 'api' };
        const text = [c.data.linkedin || c.data.caption, (c.data.hashtags ?? []).join(' ')]
          .filter(Boolean)
          .join('\n\n');
        try {
          const url = await linkedinPost(env, text);
          await d.insert('publications', { ...base, status: 'published', url: url || null });
          await d.patch(`content?id=eq.${c.id}`, { status: 'published' });
          return json({ url });
        } catch (e: any) {
          await d.insert('publications', { ...base, status: 'failed', error: e.message });
          await d.patch(`content?id=eq.${c.id}`, { status: 'failed' });
          throw e;
        }
      }
      case 'metrics/youtube': {
        const pubs: any[] = await d.get(
          'publications?platform=eq.youtube&status=eq.published&url=not.is.null'
        );
        const withId = pubs.map((p) => ({ p, id: youtubeId(p.url) })).filter((x) => x.id);
        if (!withId.length) return json({ updated: 0 });
        const stats = await youtubeStats(env, withId.map((x) => x.id!));
        const today = new Date().toISOString().slice(0, 10);
        let updated = 0;
        for (const { p, id } of withId) {
          const s = stats.find((x: any) => x.id === id);
          if (!s) continue;
          const row = {
            publication_id: p.id,
            recorded_on: today,
            views: s.views,
            likes: s.likes,
            comments: s.comments,
            source: 'youtube-api',
          };
          const [existing] = await d.get(
            `metrics?publication_id=eq.${p.id}&recorded_on=eq.${today}`
          );
          await (existing
            ? d.patch(`metrics?id=eq.${existing.id}`, row)
            : d.insert('metrics', row));
          updated++;
        }
        return json({ updated });
      }
      default:
        throw new HttpError(404, 'Unknown endpoint');
    }
  } catch (e: any) {
    const status = e instanceof HttpError ? e.status : 500;
    const message = e instanceof HttpError ? e.message : (e?.message || String(e) || 'Unexpected server error');
    console.error(path, status, e.message);
    if ((status >= 500 || status === 429) && database) {
      await database
        .insert('logs', { level: 'error', event: path, detail: String(e.message).slice(0, 500) })
        .catch(() => {});
    }
    return json({ error: message, ...(e instanceof HttpError ? { code: e.code, retryAfter: e.retryAfter } : {}) }, status);
  }
}
