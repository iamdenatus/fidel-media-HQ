import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, q, supabase, useLoad } from '../lib';
import { AGENTS, type AgentId } from '../../shared/agents';
import { Badge, Button, Card, Empty, Loading, Page, Problem, useAction } from '../ui';

export default function AgentPage() {
  const id = useParams().agent as AgentId;
  const agent = AGENTS[id];
  if (!agent) return <p>Unknown agent.</p>;
  return <Workspace key={id} id={id} />;
}

function Workspace({ id }: { id: AgentId }) {
  const agent = AGENTS[id];
  const [trends, setTrends] = useState<{ items: any[]; failures: string[] }>();
  const { busy, run, feedback } = useAction();
  const { data, error, reload } = useLoad(async () => ({
    ideas: await q<any[]>(supabase.from('ideas').select('*').eq('agent', id).order('created_at', { ascending: false }).limit(20)),
    content: await q<any[]>(supabase.from('content').select('id,title,status,format').eq('agent', id).order('updated_at', { ascending: false })),
    slots: await q<any[]>(supabase.from('slots').select('*').eq('agent', id).eq('active', true).order('weekday')),
    known: await q<{ url: string; accessed_at: string }[]>(supabase.from('sources').select('url,accessed_at').eq('agent', id).order('accessed_at', { ascending: false }).limit(500)),
    metrics: await q<any[]>(supabase.from('publications').select('id,metrics(views,recorded_on)').eq('agent', id).eq('status', 'published')),
  }), [id]);
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const views = data?.metrics.reduce((s, p) => s + (([...p.metrics].sort((a: any, b: any) => b.recorded_on.localeCompare(a.recorded_on))[0]?.views) ?? 0), 0);
  return (
    <Page title={agent.name} intro={agent.identity} actions={<Link to={`/research?agent=${id}`} className="bg-ink text-paper rounded px-3 py-1.5 text-sm">New research</Link>}>
      <Problem error={error} />
      {feedback}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Research workflow">
          <ol className="list-decimal pl-5 text-sm space-y-1">{agent.workflow.map(w => <li key={w}>{w}</li>)}</ol>
          <p className="text-xs text-muted mt-3">Series: {agent.series.join(', ')}.</p>
          <p className="text-xs text-muted mt-1">Categories: {agent.categories.join(', ')}.</p>
        </Card>
        <Card title="Trend discovery">
          <Button disabled={!!busy} onClick={() => run('t', async () => setTrends(await api('trends', { agent: id })))}>{busy ? 'Looking…' : 'Find what is trending now'}</Button>
          {trends && <>
            {trends.failures.length > 0 && <Problem error={'Some sources failed: ' + trends.failures.join(' | ')} />}
            <ul className="divide-y divide-line mt-3 max-h-80 overflow-auto">{trends.items.map(t => (
              <li key={t.url} className="py-2 text-sm flex gap-2 justify-between">
                <span className="min-w-0"><a className="underline break-words" href={t.url} target="_blank" rel="noreferrer">{t.title}</a><span className="block text-xs text-muted">{t.publisher}. {t.excerpt}</span>{(k => k && <span className="block text-xs text-amber-800">Already in your research since {k.accessed_at.slice(0, 10)}: look only for what is new.</span>)(data?.known.find(k => k.url === t.url))}</span>
                <Button variant="quiet" onClick={() => run('i', async () => { await q(supabase.from('ideas').insert({ agent: id, title: t.title.slice(0, 250), angle: t.url })); await reload(); return 'Saved as an idea'; })}>Save</Button>
              </li>))}</ul>
          </>}
        </Card>
        <Card title="Topic ideas">
          {!data ? <Loading /> : data.ideas.length ? <ul className="divide-y divide-line max-h-80 overflow-auto">{data.ideas.map(i => (
            <li key={i.id} className="py-2 text-sm flex justify-between gap-2">
              <span className="min-w-0 break-words"><Link className="underline" to={`/research?agent=${id}&topic=${encodeURIComponent(i.title)}`}>{i.title}</Link><span className="block text-xs text-muted">{i.series}</span></span>
              <Button variant="quiet" aria-label={`Delete idea ${i.title}`} onClick={() => run('d', async () => { await q(supabase.from('ideas').delete().eq('id', i.id)); await reload(); })}>✕</Button>
            </li>))}</ul> : <Empty>No ideas yet. Run research or trend discovery.</Empty>}
        </Card>
        <Card title="Production and performance">
          {data && <>
            <p className="text-sm mb-2">{data.content.length} items, {data.content.filter(c => c.status === 'published').length} published, {views ?? 0} recorded views.</p>
            <ul className="divide-y divide-line max-h-60 overflow-auto">{data.content.map(c => (
              <li key={c.id} className="py-2 text-sm flex justify-between gap-2"><Link className="underline truncate" to={`/studio/${c.id}`}>{c.title}</Link><Badge>{c.status}</Badge></li>))}</ul>
            <h3 className="mt-3 text-base">Publishing schedule</h3>
            <ul className="text-sm">{data.slots.map(s => <li key={s.id}>{days[s.weekday]} {s.at_time.slice(0, 5)}: {s.label}</li>)}</ul>
            <Link to="/calendar" className="text-sm underline">Edit schedule</Link>
          </>}
        </Card>
      </div>
    </Page>
  );
}
