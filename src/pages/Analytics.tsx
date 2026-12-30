import { useState } from 'react';
import { api, q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS } from '../../shared/agents';
import { todayEat } from '../../shared/schedule';
import { Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

const FIELDS = ['views', 'likes', 'comments', 'shares', 'followers'] as const;
const latest = (m: any[]) => [...m].sort((a, b) => b.recorded_on.localeCompare(a.recorded_on))[0];

export default function Analytics() {
  const { data, error, reload } = useLoad(async () => ({
    content: await q<any[]>(supabase.from('content').select('id,agent,title,status,created_at')),
    pubs: await q<any[]>(supabase.from('publications').select('*,metrics(*)').eq('status', 'published')),
  }), []);
  const { busy, run, feedback } = useAction();
  const [form, setForm] = useState<Record<string, string>>({ publication_id: '', recorded_on: todayEat() });
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const title = (id: string) => data.content.find(c => c.id === id)?.title ?? '';
  const sum = (pubs: any[], k: 'views' | 'likes' | 'comments' | 'shares') => {
    const values = pubs.map(p => latest(p.metrics)?.[k]).filter(v => v != null);
    return values.length ? values.reduce((a, b) => a + b, 0) : 'no data';
  };
  const table = (label: string, groups: [string, any[]][]) => (
    <Card title={label}>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted"><th></th><th>Published</th><th>Views</th><th>Likes</th><th>Comments</th><th>Shares</th></tr></thead>
        <tbody>{groups.map(([name, pubs]) => <tr key={name} className="border-t border-line"><td className="py-1">{name}</td><td>{pubs.length}</td><td>{sum(pubs, 'views')}</td><td>{sum(pubs, 'likes')}</td><td>{sum(pubs, 'comments')}</td><td>{sum(pubs, 'shares')}</td></tr>)}</tbody></table></div>
    </Card>
  );
  const best = data.pubs.map(p => ({ p, m: latest(p.metrics) })).filter(x => x.m?.views != null).sort((a, b) => b.m.views - a.m.views).slice(0, 5);
  const months = [...new Set(data.content.map(c => c.created_at.slice(0, 7)))].sort().reverse();
  const growth = (['youtube', 'instagram', 'linkedin'] as const).map(platform => ({
    platform,
    points: data.pubs.filter(p => p.platform === platform).flatMap(p => p.metrics).filter((m: any) => m.followers != null).sort((a: any, b: any) => a.recorded_on.localeCompare(b.recorded_on)),
  })).filter(g => g.points.length);
  return (
    <Page title="Analytics" intro="Only real figures: what you record, and public YouTube statistics when a key is configured." actions={
      <Button disabled={!!busy} onClick={() => run('yt', async () => { const r = await api('metrics/youtube', {}); await reload(); return `Updated ${r.updated} YouTube item(s).`; })}>Refresh YouTube figures</Button>}>
      {feedback}
      <p className="text-sm">{data.content.length} items produced, {data.content.filter(c => c.status === 'published').length} published.</p>
      <PublicChannel />
      {table('Performance by agent', AGENT_IDS.map(a => [AGENTS[a].name, data.pubs.filter(p => p.agent === a)]))}
      {table('Performance by platform', ['youtube', 'instagram', 'linkedin'].map(x => [x, data.pubs.filter(p => p.platform === x)]))}
      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Best-performing topics">{best.length ? <ol className="list-decimal pl-5 text-sm">{best.map(b => <li key={b.p.id}>{title(b.p.content_id)} ({b.m.views} views on {b.p.platform})</li>)}</ol> : <Empty>No view figures yet.</Empty>}</Card>
        <Card title="Audience growth">{growth.length ? <ul className="text-sm">{growth.map(g => <li key={g.platform}>{g.platform}: {g.points[0].followers} on {g.points[0].recorded_on}, {g.points.at(-1).followers} on {g.points.at(-1).recorded_on}</li>)}</ul> : <Empty>Record follower counts to see growth.</Empty>}</Card>
        <Card title="Production history">{months.length ? <ul className="text-sm">{months.map(m => <li key={m}>{m}: {data.content.filter(c => c.created_at.startsWith(m)).length} items</li>)}</ul> : <Empty>Nothing produced yet.</Empty>}</Card>
        <Card title="Record figures">
          {!data.pubs.length ? <Empty>Mark something as published first.</Empty> : <form className="grid grid-cols-2 gap-2" onSubmit={e => {
            e.preventDefault();
            run('rec', async () => {
              const row: Record<string, unknown> = { publication_id: form.publication_id, recorded_on: form.recorded_on };
              for (const f of FIELDS) if (form[f]) row[f] = Number(form[f]);
              await q(supabase.from('metrics').upsert(row, { onConflict: 'publication_id,recorded_on' }));
              await reload(); return 'Recorded';
            });
          }}>
            <div className="col-span-2"><Field label="Post"><select required value={form.publication_id} onChange={e => setForm({ ...form, publication_id: e.target.value })}><option value="">Choose…</option>{data.pubs.map(p => <option key={p.id} value={p.id}>{p.platform}: {title(p.content_id)}</option>)}</select></Field></div>
            <Field label="Date"><input type="date" required value={form.recorded_on} onChange={e => setForm({ ...form, recorded_on: e.target.value })} /></Field>
            {FIELDS.map(f => <Field key={f} label={f}><input type="number" min={0} value={form[f] ?? ''} onChange={e => setForm({ ...form, [f]: e.target.value })} /></Field>)}
            <Button type="submit" disabled={!!busy} className="col-span-2">Save figures</Button>
          </form>}
        </Card>
      </div>
    </Page>
  );
}

/** Other channels' public figures, read from YouTube's RSS feed (latest 15 uploads). */
function PublicChannel() {
  const [name, setName] = useState('');
  const [data, setData] = useState<any>();
  const { busy, run, feedback } = useAction();
  return (
    <Card title="Research a YouTube channel">
      <form className="flex flex-wrap gap-2 items-end" onSubmit={e => { e.preventDefault(); run('c', async () => setData(await api('youtube/public', { channel: name }))); }}>
        <div className="flex-1 min-w-48"><Field label="@handle, channel link or channel ID"><input required value={name} onChange={e => setName(e.target.value)} placeholder="@channelname" /></Field></div>
        <Button type="submit" disabled={!!busy}>Look up</Button>
      </form>
      {feedback}
      {data && <>
        <p className="text-sm mt-3"><strong>{data.channel}</strong>: latest {data.videos.length} uploads</p>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted"><th>Video</th><th>Published</th><th>Views</th><th>Likes</th><th>Views a day*</th><th>Likes per 100 views*</th></tr></thead>
          <tbody>{[...data.videos].sort((a, b) => (b.viewsPerDay ?? 0) - (a.viewsPerDay ?? 0)).map(v => <tr key={v.id} className="border-t border-line"><td className="py-1"><a className="underline" href={v.url} target="_blank" rel="noreferrer">{v.title}</a></td><td>{v.published.slice(0, 10)}</td><td>{v.views ?? '-'}</td><td>{v.likes ?? '-'}</td><td>{v.viewsPerDay ?? '-'}</td><td>{v.likeRate ?? '-'}</td></tr>)}</tbody></table></div>
        <p className="text-xs text-muted mt-2">* Calculated by this app from the public figures. Comments, subscribers and duration are not in this source. Watch time, retention, click rate and revenue are private to each channel.</p>
      </>}
    </Card>
  );
}
