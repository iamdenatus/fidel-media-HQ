import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS, FORMATS, type AgentId, type FormatId } from '../../shared/agents';
import { importInvestigation } from '../investigation';
import type { Investigation } from '../../shared/investigation';
import { kindLabel } from '../../shared/sources';
import { LENGTHS, type LengthId } from '../../shared/longform';
import { writeLong } from '../longform';
import { AgentTag, Badge, Button, Card, Empty, Field, Page, Problem, useAction } from '../ui';

export default function Research() {
  const [params] = useSearchParams();
  const [agent, setAgent] = useState<AgentId>(params.get('agent') === 'spatial' ? 'spatial' : 'tech');
  const [topic, setTopic] = useState(params.get('topic') ?? '');
  const [url, setUrl] = useState('');
  const [open, setOpen] = useState('');
  const [failures, setFailures] = useState<string[]>([]);
  const [step, setStep] = useState('');
  const { busy, run, feedback } = useAction();
  const { data, error, reload } = useLoad(() => q<any[]>(supabase.from('research').select('*').eq('agent', agent).order('created_at', { ascending: false }).limit(50)), [agent]);
  const current = data?.find(r => r.id === open) ?? data?.[0];
  return (
    <Page title="Research Centre" intro="Each agent searches its own sources and keeps its own records.">
      <Card>
        <form className="grid md:grid-cols-[200px_1fr_1fr_auto] gap-3 items-end" onSubmit={e => {
          e.preventDefault();
          run('r', async () => {
            const same = data?.find(x => x.topic.trim().toLowerCase() === topic.trim().toLowerCase());
            if (same && !confirm(`You researched "${same.topic}" on ${same.created_at.slice(0, 10)}. Research it again for new developments?`)) { setOpen(same.id); return 'Opened the earlier research.'; }
            const r = await api('research', { agent, topic, url: url || undefined });
            setFailures(r.failures); await reload(); setOpen(r.id);
            return `Saved with ${r.sources} sources.`;
          });
        }}>
          <Field label="Agent"><select value={agent} onChange={e => { setAgent(e.target.value as AgentId); setOpen(''); }}>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select></Field>
          <Field label="Topic"><input required minLength={2} maxLength={300} value={topic} onChange={e => setTopic(e.target.value)} placeholder={agent === 'tech' ? 'e.g. Obsidian' : 'e.g. Sentinel-2 NDVI'} /></Field>
          <Field label="Official website (optional)"><input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" /></Field>
          <Button type="submit" disabled={!!busy}>{busy === 'r' ? 'Researching…' : 'Research'}</Button>
        </form>
      </Card>
      <Card title="Import an application investigation">
        <p className="text-sm text-muted mb-2">Choose the .zip the investigation runner produced. It is saved under the agent selected above.</p>
        <input type="file" accept=".zip,application/zip" aria-label="Investigation bundle" disabled={!!busy} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (file) run('i', async () => {
            const r = await importInvestigation(agent, file, setStep);
            setStep(''); await reload(); setOpen(r.id);
            return `Imported ${r.inv.product}: ${r.inv.findings.filter(f => f.status === 'tested').length} features tested.`;
          });
        }} />
        {busy === 'i' && <p className="text-sm mt-2">{step}</p>}
      </Card>
      {feedback}
      <Problem error={error} />
      {failures.length > 0 && <Problem error={'Some providers failed: ' + failures.join(' | ')} />}
      {data && !data.length && <Empty>No research for this agent yet.</Empty>}
      {current && (
        <div className="grid lg:grid-cols-[240px_1fr] gap-4">
          <Card title="Records"><ul className="space-y-1 max-h-96 overflow-auto">{data!.map(r => (
            <li key={r.id}><button onClick={() => setOpen(r.id)} className={`text-left text-sm w-full rounded px-2 py-1 cursor-pointer ${r.id === current.id ? 'bg-ink text-paper' : 'hover:bg-paper'}`}>{r.topic}</button></li>))}</ul></Card>
          <Record key={current.id} record={current} onDeleted={async () => { setOpen(''); await reload(); }} />
        </div>
      )}
    </Page>
  );
}

function Record({ record, onDeleted }: { record: any; onDeleted: () => void }) {
  const agent = record.agent as AgentId;
  const nav = useNavigate();
  const [format, setFormat] = useState<FormatId>('short');
  const [series, setSeries] = useState(AGENTS[agent].series[0]);
  const [language, setLanguage] = useState('sw');
  const [length, setLength] = useState<LengthId>('standard');
  const [stage, setStage] = useState('Writing…');
  const { busy, run, feedback } = useAction();
  const { data: sources } = useLoad(() => q<any[]>(supabase.from('sources').select('*').eq('research_id', record.id).order('accessed_at')), [record.id]);
  const sorted = [...(sources ?? [])].sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)));
  const tone = (s: string) => (s === 'verified' ? 'good' : s === 'opinion' ? 'warn' : 'bad');
  return (
    <div className="space-y-4 min-w-0">
      <Card>
        <AgentTag agent={agent} />
        <h2 className="text-xl">{record.topic}</h2>
        <p className="text-xs text-muted mb-2">{record.ai_provider ? `Analysed by ${record.ai_provider}` : 'Sources collected without AI analysis'}</p>
        <p className="text-sm whitespace-pre-wrap">{record.summary}</p>
        {record.claims.length > 0 && <><h3 className="mt-4 mb-1">Claims</h3><ul className="space-y-2">{record.claims.map((c: any, i: number) => (
          <li key={i} className="text-sm"><Badge tone={tone(c.status)}>{c.status}</Badge> {c.text} <span className="text-muted">{c.refs.join(', ')}{c.note ? `. ${c.note}` : ''}</span></li>))}</ul></>}
        {record.gaps.length > 0 && <><h3 className="mt-4 mb-1">Research gaps</h3><ul className="list-disc pl-5 text-sm">{record.gaps.map((g: string) => <li key={g}>{g}</li>)}</ul></>}
      </Card>
      {record.investigation && <Evidence inv={record.investigation} />}
      <Card title="Create content from this research">
        <div className="grid sm:grid-cols-4 gap-3 items-end">
          <Field label="Format"><select value={format} onChange={e => setFormat(e.target.value as FormatId)}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select></Field>
          <Field label="Series"><select value={series} onChange={e => setSeries(e.target.value)}>{AGENTS[agent].series.map(s => <option key={s}>{s}</option>)}</select></Field>
          {format === 'youtube' && <Field label="Length"><select value={length} onChange={e => setLength(e.target.value as LengthId)}>{Object.entries(LENGTHS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}</select></Field>}
          <Field label="Language"><select value={language} onChange={e => setLanguage(e.target.value)}><option value="sw">Kiswahili</option><option value="en">English</option></select></Field>
          <Button disabled={!!busy} onClick={() => run('g', async () => {
            setStage('Writing…');
            if (format === 'youtube' && record.ai_provider) {
              const id = await writeLong({ agent, research_id: record.id, series, language, length }, setStage);
              nav(`/studio/${id}`);
              return;
            }
            const r = await api('generate', { agent, research_id: record.id, format, series, language });
            // Check the draft against its evidence, and rewrite once if it fails. A failure here leaves a draft that stays blocked.
            if (r.provider) try {
              setStage('Checking facts…');
              const first = await api('review', { content_id: r.id });
              if (first.problems.length) {
                setStage('Fixing what the check found…');
                await api('revise', { content_id: r.id });
                setStage('Checking again…');
                await api('review', { content_id: r.id });
              }
            } catch (e: any) { console.warn('Fact check: ' + e.message); }
            nav(`/studio/${r.id}`);
          })}>{busy === 'g' ? stage : 'Write draft'}</Button>
        </div>
        <div className="mt-3 flex gap-2 flex-wrap">
          <Button variant="quiet" disabled={!!busy} onClick={() => run('k', async () => {
            await q(supabase.from('knowledge').insert({ agent, title: record.topic, body: record.summary + '\n\n' + record.claims.filter((c: any) => c.status === 'verified').map((c: any) => '- ' + c.text).join('\n'), source_url: sorted[0]?.url ?? null }));
            return 'Added to this agent\'s knowledge base';
          })}>Add to knowledge base</Button>
          <Button variant="danger" disabled={!!busy} onClick={() => { if (confirm('Delete this research and its sources?')) run('x', async () => { await q(supabase.from('research').delete().eq('id', record.id)); onDeleted(); }); }}>Delete</Button>
        </div>
        {format === 'youtube' && <p className="text-xs text-muted mt-2">A YouTube video is researched further, planned, written section by section and reviewed. It takes several minutes; keep this tab open. If it stops, the draft keeps what was written and the editor can finish it.</p>}
        {feedback}
      </Card>
      <Card title={`Sources (${sorted.length})`}>
        <ul className="divide-y divide-line">{sorted.map(s => (
          <li key={s.id} className="py-2 text-sm"><strong>{s.ref}</strong> <a className="underline break-words" href={s.url} target="_blank" rel="noreferrer">{s.title}</a> <Badge>{kindLabel(s.kind)}</Badge>
            <p className="text-xs text-muted">{s.publisher}. {s.excerpt?.slice(0, 220)}</p></li>))}</ul>
      </Card>
    </div>
  );
}

function Evidence({ inv }: { inv: Investigation }) {
  return (
    <Card title={`Investigation evidence, ${inv.researchDate}`}>
      <p className="text-xs text-muted mb-2">{inv.environment}</p>
      <ul className="divide-y divide-line max-h-96 overflow-auto">{inv.findings.map(f => (
        <li key={f.id} className="py-1.5 text-sm"><Badge tone={f.status === 'tested' ? 'good' : f.status === 'unverified' ? 'bad' : 'warn'}>{f.status}</Badge> {f.feature}
          {f.note && <span className="block text-xs text-muted">{f.note}</span>}</li>))}</ul>
      <p className="text-xs text-muted mt-2">Open the screenshots in Video Production and check them before approving. A passed test is only as good as what it checked.</p>
    </Card>
  );
}
