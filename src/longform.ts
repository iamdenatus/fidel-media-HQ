/** Drives the long-form pipeline one request at a time, so every step is saved and nothing is cut short. */
import { api, q, supabase } from './lib';
import { patiently } from './assets';
import { normalizeData } from '../shared/types';
import { unwritten } from '../shared/longform';

const stored = async (id: string) => normalizeData((await q<{ data: unknown }>(supabase.from('content').select('data').eq('id', id).single())).data);

export async function writeSections(id: string, onStage: (text: string) => void) {
  const data = await stored(id);
  const todo = unwritten(data);
  for (const i of todo) {
    onStage(`Writing section ${i + 1} of ${data.plan!.sections.length}: ${data.plan!.sections[i].title}`);
    const write = () => patiently(() => api('section', { content_id: id, index: i }));
    // A model sometimes answers with damaged data; one more try usually fixes it.
    await write().catch(write);
  }
}

/** Checks the whole script, then repairs one section at a time, at most `rounds` repairs. */
export async function reviewAndRepair(id: string, onStage: (text: string) => void, rounds = 4) {
  onStage('Reviewing facts and storytelling…');
  let { problems } = await patiently(() => api('review', { content_id: id }));
  for (let n = 0; n < rounds && problems.length; n++) {
    onStage(`Revising (${n + 1}): ${problems.length} problem(s) left…`);
    const r = await patiently(() => api('revise', { content_id: id }));
    if (!r.changed) break;
    if (r.more) continue;
    onStage('Reviewing again…');
    ({ problems } = await patiently(() => api('review', { content_id: id })));
  }
  return problems as string[];
}

export async function writeLong(input: { agent: string; research_id: string; series: string; language: string; length: string }, onStage: (text: string) => void) {
  onStage('Reading the sources in full…');
  // Deeper reading is a bonus: research that cannot be re-read is still usable.
  await api('deepen', { agent: input.agent, research_id: input.research_id }).catch(e => console.warn('Deeper research: ' + e.message));
  onStage('Planning the story…');
  const { id } = await api('plan', input);
  // From here the draft exists: a failure leaves it, blocked from approval, to be finished in the editor.
  try { await writeSections(id, onStage); await reviewAndRepair(id, onStage); }
  catch (e: any) { console.warn('Long script: ' + e.message); sessionStorage.setItem('fmhq-long-error', e.message); }
  return id as string;
}
