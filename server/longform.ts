/** Planning, deepening research and writing long videos. Every function makes at most one model call. */
import { AGENTS, type AgentId } from '../shared/agents';
import { auditClaims } from '../shared/evidence';
import { assignEvidence, evidenceItems } from '../shared/grounding';
import { LENGTHS, WPM, normalizePlan, unspoken, type LengthId, type Plan } from '../shared/longform';
import { normalizeData, type Claim, type ContentData, type Scene, type Source } from '../shared/types';
import type { Investigation } from '../shared/investigation';
import { GUARD, complete, evidenceBlock, sourceBlock } from './ai';
import { Env, HttpError } from './env';
import { inspectPage } from './research';

const need = async (env: Env, system: string, user: string) => {
  const out = await complete(env, system, user);
  if (!out) throw new HttpError(409, 'No AI provider is configured for writing');
  return out;
};

/** Reads the pages behind the best sources in full and extracts further claims from them. */
export async function deepen(env: Env, agent: AgentId, topic: string, sources: Source[], claims: Claim[]) {
  const rank = (s: Source) => ['official', 'documentation', 'paper', 'repository', 'store', 'web', 'encyclopedia'].indexOf(s.kind) >>> 0;
  const chosen = [...sources].sort((a, b) => rank(a) - rank(b)).slice(0, 5);
  const read = (await Promise.all(chosen.map(s => inspectPage(s.url, 6000)
    // Added to, never replaced: earlier claims were checked against the original text.
    .then(p => ({ ...s, excerpt: p.excerpt.length > s.excerpt.length && !s.excerpt.includes(p.excerpt.slice(0, 200)) ? `${s.excerpt} ${p.excerpt}`.slice(0, 7000) : s.excerpt }))
    .catch(() => null)))).filter((s): s is Source => !!s);
  if (!read.length) return { sources: [] as Source[], claims: [] as Claim[] };
  const out = await need(env,
    `${AGENTS[agent].persona}\nYou are reading source pages closely before a documentary script. ${GUARD} Use ONLY the sources.
Extract the facts a knowledgeable explainer needs: how it works, what each important feature does, practical uses, setup steps with the exact place named, limits, costs, and disagreements. One fact per claim, in plain English.
"verified" means the cited source states it; marketing language is "opinion".
Return JSON: {"claims":[{"text":string,"status":"verified"|"opinion"|"unverified","refs":["S1"]}]} with up to 30 claims not already listed.`,
    `Topic: ${topic}\nAlready listed:\n${claims.map(c => '- ' + c.text).join('\n')}\n<sources>\n${sourceBlock(read)}\n</sources>`);
  const have = new Set(claims.map(c => c.text.toLowerCase()));
  return { sources: read, claims: auditClaims(out.json?.claims, sources.map(s => read.find(r => r.ref === s.ref) ?? s)).filter(c => !have.has(c.text.toLowerCase())) };
}

export interface Job { agent: AgentId; language: 'sw' | 'en'; topic: string; series: string; summary: string; claims: Claim[]; sources: Source[]; investigation?: Investigation | null; covered?: string[] }

const voice = (p: Job) => `${AGENTS[p.agent].persona}
You write for FIDEL MEDIA HQ, a documentary and explainer channel narrated by one male presenter. ${GUARD}
Language: ${p.language === 'sw' ? 'natural spoken Tanzanian Kiswahili, not translated English; keep technical terms in English and explain each in Kiswahili the first time; keep menu and button names exactly as the evidence writes them' : 'clear international English; explain each technical term the first time'}.`;
const tested = (p: Job) => evidenceItems(p.claims, p.investigation).some(x => x.status === 'tested');
const truth = (p: Job) => `YOU MUST NOT INVENT features, settings locations, prices, offline behaviour, integrations, speed, security, devices, endorsements, numbers, quotes, demonstrations or firsthand experience. If the evidence does not say it, leave it out or say it is not confirmed.
Attribute documented claims to the makers, say a demonstration was a demonstration, and never present an opinion as fact.${tested(p) ? ' Only DIRECTLY TESTED items may be called our test.' : ' Nothing was tested by us, so never say or imply that we tried it.'}
Imagined examples are welcome if introduced as imagined ("Tuseme", "Fikiria" / "Suppose").`;
const material = (p: Job) => `Topic: ${p.topic}\nSeries: ${p.series}\nResearch summary: ${p.summary}\nEvidence:\n${evidenceBlock(evidenceItems(p.claims, p.investigation), p.investigation) || '(none audited: use only what the sources state)'}\n<sources>\n${sourceBlock(p.sources.map(s => ({ ...s, excerpt: s.excerpt.slice(0, 900) })))}\n</sources>`;

const packageShape = `"value": string (one sentence: what the viewer will understand), "titles":[3 strings], "thumbnail":{"headline":string (max 6 words),"concept":string}, "caption":string, "hashtags":[strings], "linkedin":string`;

export async function planVideo(env: Env, p: Job, length: LengthId): Promise<{ data: ContentData; provider: string; skipped?: string }> {
  const items = evidenceItems(p.claims, p.investigation);
  const minutes = LENGTHS[length].minutes;
  const out = await need(env,
    `${voice(p)}
First understand the subject, then plan the video. Do not write the script yet.
Find the one question a viewer wants answered. Choose the structure that suits this subject (documentary: problem, origin, how it works, developments, impact, limits, what next; review: viewer's problem, the product, use, features, strengths, weaknesses, alternatives, who it is for, verdict; explainer: problem, background, step by step, example, misconceptions, implications) and adapt it freely.
Plan for about ${minutes} minutes (${minutes * WPM} words). Use fewer sections if the evidence cannot fill that without repetition.
The first section is the introduction: a specific observation, problem or discovery, why it matters, what the viewer will understand, without giving away the conclusion. The last section is the conclusion: it returns to the question, weighs the findings, gives a justified assessment and a final insight, with no new major facts and no request to subscribe.
Each body section must add something the others do not: how it works, a practical example, a limitation, a comparison or a less obvious insight. Cite evidence ids in "refs".
${p.covered?.length ? `Already covered by this channel, so do not retell it; build on what is new:\n- ${p.covered.join('\n- ')}` : ''}
${truth(p)}
Return JSON: {"question":string,"structure":string,"unknowns":[what the evidence leaves open],"sections":[{"title":string,"goal":string,"points":[string],"refs":["F1"]}] (5 to 10), ${packageShape}}`,
    material(p));
  const plan = normalizePlan(out.json, length, items.length, new Set(items.map(x => x.id)));
  if (plan.sections.length < 3) throw new HttpError(502, 'The AI returned no usable plan. Try again.');
  const data = normalizeData({ ...out.json, scenes: [], carousel: [] });
  data.plan = plan; data.grounded = true;
  return { data, provider: out.provider, skipped: out.skipped };
}

export async function writeSection(env: Env, p: Job, plan: Plan, index: number, scenes: Scene[], fix?: string[]): Promise<{ scenes: Scene[]; provider: string; skipped?: string }> {
  const sec = plan.sections[index];
  if (!sec) throw new HttpError(400, 'There is no such section');
  const before = scenes.filter(s => (s.section ?? 0) < index).map(s => s.narration);
  const own = scenes.filter(s => s.section === index).map(s => s.narration);
  const outline = plan.sections.map((s, i) => `${i + 1}. ${s.title}: ${s.goal}${i === index ? '   <-- write this one' : ''}`).join('\n');
  const out = await need(env,
    `${voice(p)}
You are writing ONE section of a longer video. Write only that section, ${Math.round(sec.words * 1.2)} words of narration (not fewer than ${sec.words}), connected and split into ${Math.max(2, Math.round(sec.words / 55))} or more scenes of 45 to 70 words.
${sec.role === 'introduction' ? 'This is the opening. Begin with a specific observation or situation. Never begin with "Leo tutazungumzia", "Je, umewahi", "Katika video hii", a welcome, or their English equivalents. Do not reveal the conclusion.' : sec.role === 'conclusion' ? 'This is the ending. Return to the central question, bring the findings together, give a justified assessment and who it suits or not, and finish on one deliberate insight. No new major facts, no "asante kwa kutazama", no subscribe or comment request.' : 'Continue directly from the previous section without greeting, recap or announcing the topic. Do not summarise at the end of the section.'}
Explain rather than list: what it is, why it matters, how it is used, with a concrete example. Vary sentence length. Few rhetorical questions. Say nothing already said.
${truth(p)}
For every scene give "refs" (evidence ids its statements rest on), "visual" (what must be seen), "visualType" and "points".
visualType: "screenshot" or "recording" only for a real capture of the product; "diagram" for a process or relationship, with "points" as 2 to 5 short steps in order; "list" with "points" as 2 to 5 short key phrases; "image" for a real-world scene; "map" or "chart" only when the evidence gives the data. Prefer diagram or list whenever words explain an idea. "points" are at most 4 words each, in the same language as the narration, and say only what the narration says.
${fix?.length ? `This section failed review. Rewrite it so every problem is gone; remove what cannot be supported.\nProblems:\n- ${fix.slice(0, 12).join('\n- ')}\nCurrent text:\n${own.join('\n')}` : ''}
Return JSON: {"scenes":[{"heading":string (max 6 words),"narration":string,"visual":string,"visualType":string,"points":[string],"refs":[string],"recording":string}]}`,
    `${material(p)}\nCentral question: ${plan.question}\nOutline:\n${outline}\nThis section's points:\n- ${sec.points.join('\n- ')}\nIts evidence: ${sec.refs.join(', ') || 'any that fits'}\n${before.length ? `The script so far ends:\n...${before.join(' ').slice(-1200)}` : ''}`);
  const made = normalizeData(out.json).scenes.filter(s => s.narration.trim());
  if (!made.length) throw new HttpError(502, 'The AI returned no scenes for this section. Try again.');
  const items = evidenceItems(p.claims, p.investigation);
  made.forEach((s, i) => {
    assignEvidence(s, out.json?.scenes?.[i] ?? {}, items);
    s.narration = unspoken(s.narration);
  });
  return { scenes: made, provider: out.provider, skipped: out.skipped };
}

/** Rewrites titles, caption and post when the review faults them rather than a scene. */
export async function writePackage(env: Env, p: Job, data: ContentData, fix: string[]) {
  const out = await need(env,
    `${voice(p)}\n${truth(p)}\nRewrite the video's titles and descriptions so every problem is gone. Return JSON: {${packageShape}}`,
    `${material(p)}\nProblems:\n- ${fix.slice(0, 12).join('\n- ')}\nCurrent:\n${JSON.stringify({ titles: data.titles, caption: data.caption, linkedin: data.linkedin, thumbnail: data.thumbnail, value: data.value })}`);
  const n = normalizeData({ ...out.json });
  return { value: n.value || data.value, titles: n.titles.length ? n.titles : data.titles, caption: n.caption || data.caption, linkedin: n.linkedin || data.linkedin, hashtags: n.hashtags.length ? n.hashtags : data.hashtags, thumbnail: n.thumbnail.headline ? n.thumbnail : data.thumbnail };
}

/** Which sections the problems point at; anything that names no scene belongs to the titles and descriptions. */
export function problemSections(problems: string[], scenes: Scene[]) {
  const bySection = new Map<number, string[]>(), rest: string[] = [];
  const flat = (t: string) => t.toLowerCase().replace(/\s+/g, ' ');
  for (const x of problems) {
    const n = x.match(/^Scene (\d+)/)?.[1];
    const quote = x.match(/Sentence: "([\s\S]+)"$/)?.[1];
    const scene = n ? scenes[Number(n) - 1] : quote ? scenes.find(s => flat(s.narration).includes(flat(quote))) : undefined;
    // A scene added by hand belongs to no section: that one is the editor's to fix.
    if (!scene) rest.push(x);
    else if (scene.section !== undefined) bySection.set(scene.section, [...(bySection.get(scene.section) ?? []), x]);
  }
  return { bySection, rest };
}

export const covered = (rows: { title: string; data?: any }[]) => rows.map(r => `${r.title}${r.data?.value ? ': ' + r.data.value : ''}`).slice(0, 8);
