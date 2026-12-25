import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS, FORMATS, type AgentId, type FormatId } from '../../shared/agents';
import { emptyData } from '../../shared/types';
import { AgentTag, Badge, Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

export default function Studio() {
  const [agent, setAgent] = useState<AgentId>('tech');
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<FormatId>('short');
  const [filter, setFilter] = useState('all');
  const nav = useNavigate();
  const { busy, run, feedback } = useAction();
  const { data, error } = useLoad(() => q<any[]>(supabase.from('content').select('id,agent,title,format,status,updated_at').order('updated_at', { ascending: false })), []);
  const rows = data?.filter(c => filter === 'all' || c.agent === filter);
  return (
    <Page title="Content Studio" intro="Scripts, captions, carousels and posts. Drafts from research keep their sources.">
      <Card title="Start a blank draft">
        <form className="grid sm:grid-cols-[1fr_200px_200px_auto] gap-3 items-end" onSubmit={e => {
          e.preventDefault();
          run('n', async () => {
            const data = { ...emptyData(), scenes: [{ heading: title, narration: '', visual: '' }] };
            const row = await q<any>(supabase.from('content').insert({ agent, title, format, platform: FORMATS[format].platform, series: AGENTS[agent].series[0], data }).select('id').single());
            nav(`/studio/${row.id}`);
          });
        }}>
          <Field label="Title"><input required maxLength={300} value={title} onChange={e => setTitle(e.target.value)} /></Field>
          <Field label="Agent"><select value={agent} onChange={e => setAgent(e.target.value as AgentId)}>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select></Field>
          <Field label="Format"><select value={format} onChange={e => setFormat(e.target.value as FormatId)}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select></Field>
          <Button type="submit" disabled={!!busy}>Create</Button>
        </form>
        {feedback}
      </Card>
      <Problem error={error} />
      <Card>
        <div className="max-w-xs mb-3"><Field label="Show"><select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Both agents</option>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select></Field></div>
        {!rows ? <Loading /> : !rows.length ? <Empty>No content yet.</Empty> : <ul className="divide-y divide-line">{rows.map(c => (
          <li key={c.id} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <AgentTag agent={c.agent} /><Link to={`/studio/${c.id}`} className="underline text-sm flex-1 min-w-40">{c.title}</Link>
            <span className="text-xs text-muted">{FORMATS[c.format as FormatId].label}</span><Badge>{c.status}</Badge>
          </li>))}</ul>}
      </Card>
    </Page>
  );
}
