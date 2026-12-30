import { useState } from 'react';
import { Link } from 'react-router-dom';
import { strToU8, zipSync } from 'fflate';
import { api, download, q, slug, supabase, useLoad } from '../lib';
import { normalizeData } from '../../shared/types';
import { buildCues, estimateSeconds, toSrt } from '../../shared/subtitles';
import { eatToIso, isoToEat } from '../../shared/schedule';
import { AgentTag, Badge, Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

const TABS = [['draft', 'Drafts'], ['pending', 'Pending approval'], ['approved', 'Approved'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['failed', 'Failed']] as const;

export default function Publishing() {
  const [tab, setTab] = useState<string>('pending');
  const { data, error, reload } = useLoad(async () => ({
    content: await q<any[]>(supabase.from('content').select('*').order('updated_at', { ascending: false })),
    pubs: await q<any[]>(supabase.from('publications').select('*').order('created_at', { ascending: false })),
  }), []);
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const rows = data.content.filter(c => c.status === tab);
  return (
    <Page title="Publishing Centre" intro="Nothing goes out without your approval. Scheduled items send reminders; only LinkedIn can post by itself, and only when you switch that on in the Calendar.">
      <div role="tablist" className="flex flex-wrap gap-1">{TABS.map(([k, label]) => (
        <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'primary' : 'quiet'} onClick={() => setTab(k)}>{label} ({data.content.filter(c => c.status === k).length})</Button>))}</div>
      {!rows.length ? <Empty>Nothing here.</Empty> : rows.map(c => <Item key={c.id} c={c} pubs={data.pubs.filter(p => p.content_id === c.id)} reload={reload} />)}
    </Page>
  );
}

function Item({ c, pubs, reload }: { c: any; pubs: any[]; reload: () => Promise<void> }) {
  const d = normalizeData(c.data);
  const [when, setWhen] = useState(c.scheduled_at ? isoToEat(c.scheduled_at) : '');
  const [url, setUrl] = useState('');
  const [platform, setPlatform] = useState<string>(c.platform);
  const { busy, run, feedback } = useAction();
  const ready = ['approved', 'scheduled', 'failed'].includes(c.status);
  const act = (name: string, fn: () => Promise<unknown>) => run(name, async () => { await fn(); await reload(); });
  const update = (patch: object) => q(supabase.from('content').update(patch).eq('id', c.id));
  const exportPackage = async () => {
    const sources = c.research_id ? await q<any[]>(supabase.from('sources').select('title,url,ref').eq('research_id', c.research_id)) : [];
    const narr = d.scenes.map(s => s.narration);
    const files: Record<string, Uint8Array> = {
      'title.txt': strToU8([c.title, ...d.titles].join('\n')),
      'youtube-description.txt': strToU8(`${d.caption}\n\n${d.hashtags.join(' ')}\n\nVyanzo:\n${sources.map(s => s.url).join('\n')}`),
      'instagram-caption.txt': strToU8(`${d.caption}\n\n${d.hashtags.join(' ')}`),
      'linkedin-post.txt': strToU8(`${d.linkedin}\n\n${d.hashtags.join(' ')}`),
      'script.txt': strToU8(d.scenes.map(s => `${s.heading}\n${s.narration}\n`).join('\n')),
      'carousel.txt': strToU8(d.carousel.map((s, i) => `${i + 1}. ${s.title}\n${s.body}\n`).join('\n')),
      'subtitles-estimated.srt': strToU8(toSrt(buildCues(narr, narr.map(estimateSeconds)))),
      'sources.txt': strToU8(sources.map(s => `${s.ref} ${s.title} ${s.url}`).join('\n')),
    };
    download(`${slug(c.title)}-package.zip`, zipSync(files), 'application/zip');
  };
  return (
    <Card>
      <div className="flex flex-wrap gap-3 items-baseline"><AgentTag agent={c.agent} /><Link to={`/studio/${c.id}`} className="underline font-semibold">{c.title}</Link><Badge>{c.platform}</Badge>{c.quality && <Badge>quality {c.quality.overall}</Badge>}</div>
      <div className="flex flex-wrap gap-2 mt-3 items-end">
        {c.status === 'pending' && <><Button disabled={!!busy || c.quality?.blockers?.length > 0} onClick={() => act('a', () => update({ status: 'approved' }))}>Approve</Button><Button variant="quiet" onClick={() => act('r', () => update({ status: 'draft' }))}>Return to draft</Button></>}
        {ready && <>
          <Field label="Planned time (EAT)"><input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} /></Field>
          <Button variant="quiet" disabled={!when || !!busy} onClick={() => act('s', async () => {
            const at = eatToIso(when);
            const entry = { publish_at: at, state: 'planned', basis: 'manual', claimed_at: null, attempts: 0, last_error: null };
            const found = await q<any[]>(supabase.from('schedule_items').select('id').eq('content_id', c.id).eq('platform', c.platform).in('state', ['planned', 'paused', 'failed']));
            await q(found.length ? supabase.from('schedule_items').update(entry).eq('id', found[0].id) : supabase.from('schedule_items').insert({ ...entry, content_id: c.id, platform: c.platform }));
            await update({ status: 'scheduled', scheduled_at: at });
          })}>Schedule</Button>
          <Button variant="quiet" onClick={() => run('z', exportPackage)}>Download package</Button>
          <Button disabled={!!busy} onClick={() => { if (confirm('Post the LinkedIn text publicly now?')) act('li', () => api('publish/linkedin', { content_id: c.id }).catch(async e => { await reload(); throw e; })); }}>Post to LinkedIn</Button>
        </>}
      </div>
      {(ready || c.status === 'published') && <div className="flex flex-wrap gap-2 mt-3 items-end">
        <Field label="Posted by hand on"><select value={platform} onChange={e => setPlatform(e.target.value)}><option value="youtube">YouTube</option><option value="instagram">Instagram</option><option value="linkedin">LinkedIn</option></select></Field>
        <div className="flex-1 min-w-48"><Field label="Link to the post"><input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" /></Field></div>
        <Button variant="quiet" disabled={!/^https:\/\//.test(url) || !!busy} onClick={() => act('m', async () => {
          await q(supabase.from('publications').insert({ content_id: c.id, agent: c.agent, platform, method: 'manual', status: 'published', url }));
          if (c.status !== 'published') await update({ status: 'published' });
          setUrl('');
        })}>Mark as published</Button>
      </div>}
      {pubs.length > 0 && <ul className="mt-3 text-sm space-y-1">{pubs.map(p => <li key={p.id}><Badge tone={p.status === 'failed' ? 'bad' : 'good'}>{p.status}</Badge> {p.platform} ({p.method}) {p.created_at.slice(0, 10)} {p.url && <a className="underline" href={p.url} target="_blank" rel="noreferrer">open</a>} {p.error}</li>)}</ul>}
      {feedback}
    </Card>
  );
}
