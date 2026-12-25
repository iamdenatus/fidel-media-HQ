import { useState } from 'react';
import { q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS, type AgentId } from '../../shared/agents';
import { Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

export default function Knowledge() {
  const [agent, setAgent] = useState<AgentId>('tech');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ title: '', body: '', source_url: '' });
  const { busy, run, feedback } = useAction();
  const { data, error, reload } = useLoad(() => q<any[]>(supabase.from('knowledge').select('*').eq('agent', agent).order('created_at', { ascending: false })), [agent]);
  const rows = data?.filter(k => (k.title + ' ' + k.body).toLowerCase().includes(search.toLowerCase()));
  return (
    <Page title="Knowledge Base" intro="A separate collection for each agent." actions={AGENT_IDS.map(a => <Button key={a} variant={a === agent ? 'primary' : 'quiet'} onClick={() => setAgent(a)}>{AGENTS[a].name}</Button>)}>
      <Card title={`Add to ${AGENTS[agent].name}`}>
        <form className="space-y-2" onSubmit={e => { e.preventDefault(); run('a', async () => { await q(supabase.from('knowledge').insert({ agent, ...form })); setForm({ title: '', body: '', source_url: '' }); await reload(); return 'Saved'; }); }}>
          <Field label="Title"><input required maxLength={300} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Notes"><textarea rows={3} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} /></Field>
          <Field label="Source link"><input type="url" value={form.source_url} onChange={e => setForm({ ...form, source_url: e.target.value })} /></Field>
          <Button type="submit" disabled={!!busy}>Save</Button>
        </form>
        {feedback}
      </Card>
      <Problem error={error} />
      <Card>
        <input aria-label="Search knowledge" placeholder="Search this collection" value={search} onChange={e => setSearch(e.target.value)} />
        {!rows ? <Loading /> : !rows.length ? <Empty>Nothing found.</Empty> : <ul className="divide-y divide-line">{rows.map(k => (
          <li key={k.id} className="py-3 text-sm">
            <div className="flex justify-between gap-2"><strong>{k.title}</strong><Button variant="danger" aria-label={`Delete ${k.title}`} onClick={() => { if (confirm('Delete this entry?')) run('d', async () => { await q(supabase.from('knowledge').delete().eq('id', k.id)); await reload(); }); }}>Delete</Button></div>
            <p className="whitespace-pre-wrap">{k.body}</p>
            {k.source_url && <a className="underline text-xs break-all" href={k.source_url} target="_blank" rel="noreferrer">{k.source_url}</a>}
          </li>))}</ul>}
      </Card>
    </Page>
  );
}
