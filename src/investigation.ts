/** Imports a runner's evidence bundle: one research record, its sources, and the screenshots as scene visuals. */
import { strFromU8, unzipSync } from 'fflate';
import { q, slug, supabase } from './lib';
import { readInvestigation, toResearch } from '../shared/investigation';

export async function importInvestigation(agent: string, file: File, onStep: (t: string) => void) {
  if (file.size > 80e6) throw new Error('That bundle is larger than 80 MB');
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!zip['investigation.json']) throw new Error('That is not an investigation bundle');
  const inv = readInvestigation(JSON.parse(strFromU8(zip['investigation.json'])), new Set(Object.keys(zip)));
  const r = toResearch(inv);
  const row = await q<{ id: string }>(supabase.from('research').insert({ agent, topic: r.topic, summary: r.summary, claims: r.claims, gaps: r.gaps, investigation: inv, ai_provider: null }).select('id').single());
  try {
    if (r.sources.length) await q(supabase.from('sources').insert(r.sources.map(x => ({ ...x, research_id: row.id, agent }))));
    const upload = async (name: string, mime: string, label: string) => {
      const path = `${agent}/evidence/${row.id}/${slug(name)}-${crypto.randomUUID().slice(0, 8)}.${mime.split('/')[1]}`;
      await q(supabase.storage.from('media').upload(path, new Blob([zip[name] as BlobPart], { type: mime }), { contentType: mime }));
      const m = await q<{ id: string }>(supabase.from('media').insert({ agent, name: label.slice(0, 200), path, mime, license: 'own',
        credit: `Captured by FIDEL MEDIA HQ: ${inv.product} ${inv.appVersion}, ${inv.researchDate}. Interface © its developer` }).select('id').single());
      return m.id;
    };
    for (const [i, f] of inv.findings.entries()) {
      onStep(`Uploading evidence ${i + 1} of ${inv.findings.length}`);
      const last = f.screenshots.at(-1);
      if (last) f.mediaId = await upload(last, 'image/jpeg', `${f.status.toUpperCase()}: ${f.feature}`);
      if (f.recording) f.videoId = await upload(f.recording, 'video/webm', `RECORDING: ${f.feature}`);
    }
    await q(supabase.from('research').update({ investigation: inv }).eq('id', row.id));
  } catch (e) {
    await supabase.from('research').delete().eq('id', row.id);
    throw e;
  }
  return { id: row.id, inv };
}
