import { useState } from 'react';
import { Link } from 'react-router-dom';
import { q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS } from '../../shared/agents';
import { isoToEat, occurrences, todayEat, ymd, type Slot } from '../../shared/schedule';
import { Button, Card, Field, Loading, Page, Problem, useAction } from '../ui';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function Calendar() {
  const [month, setMonth] = useState(todayEat().slice(0, 7));
  const [agent, setAgent] = useState('all');
  const { data, error, reload } = useLoad(async () => ({
    slots: await q<Slot[]>(supabase.from('slots').select('*').order('weekday').order('at_time')),
    content: await q<any[]>(supabase.from('content').select('id,agent,title,scheduled_at,status').not('scheduled_at', 'is', null)),
  }), []);
  const first = month + '-01';
  const last = ymd(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)));
  const shift = (n: number) => setMonth(ymd(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1))).slice(0, 7));
  const show = (a: string) => agent === 'all' || a === agent;
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const occ = occurrences(data.slots.filter(s => show(s.agent)), first, last);
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const color = (a: string) => (a === 'tech' ? 'border-tech' : 'border-spatial');
  return (
    <Page title="Content Calendar" intro="All times are East Africa Time." actions={<>
      <Button variant="quiet" aria-label="Previous month" onClick={() => shift(-1)}>←</Button>
      <span className="font-serif self-center">{new Date(first).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
      <Button variant="quiet" aria-label="Next month" onClick={() => shift(1)}>→</Button>
      <select aria-label="Filter by agent" className="!w-auto" value={agent} onChange={e => setAgent(e.target.value)}><option value="all">Both agents</option>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select>
    </>}>
      <div className="grid grid-cols-1 md:grid-cols-7 gap-px bg-line border border-line">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="hidden md:block bg-paper text-xs font-semibold p-1">{d}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={'x' + i} className="hidden md:block bg-paper" />)}
        {days.map(date => {
          const items = occ.filter(o => o.date === date);
          const booked = data.content.filter(c => show(c.agent) && isoToEat(c.scheduled_at).startsWith(date));
          return (
            <div key={date} className={`bg-white p-1.5 md:min-h-24 text-xs space-y-1 ${date === todayEat() ? 'ring-2 ring-ink ring-inset' : ''}`}>
              <div className="text-muted">{Number(date.slice(8))}<span className="md:hidden"> {DAYS[new Date(date).getUTCDay()]}</span></div>
              {items.map(o => <div key={o.slot.id} className={`border-l-4 ${color(o.slot.agent)} pl-1`}>{o.slot.at_time.slice(0, 5)} {o.slot.label}</div>)}
              {booked.map(c => <Link key={c.id} to={`/studio/${c.id}`} className={`block border-l-4 ${color(c.agent)} pl-1 bg-paper underline`}>{isoToEat(c.scheduled_at).slice(11)} {c.title}</Link>)}
            </div>
          );
        })}
      </div>
      <Card title="Weekly schedule">
        <div className="space-y-3">{data.slots.map(s => <SlotRow key={s.id} slot={s} reload={reload} />)}</div>
        <Button variant="quiet" className="mt-3" onClick={async () => { await supabase.from('slots').insert({ agent: 'tech', weekday: 1, label: 'New slot' }); await reload(); }}>Add slot</Button>
      </Card>
    </Page>
  );
}

function SlotRow({ slot, reload }: { slot: Slot; reload: () => Promise<void> }) {
  const [s, setS] = useState({ ...slot, at_time: slot.at_time.slice(0, 5) });
  const { busy, run, feedback } = useAction();
  return (
    <div className="border-b border-line pb-3">
      <div className="grid grid-cols-2 lg:grid-cols-[1fr_130px_110px_110px_1fr] gap-2">
        <Field label="Label"><input value={s.label} onChange={e => setS({ ...s, label: e.target.value })} /></Field>
        <Field label="Day"><select value={s.weekday} onChange={e => setS({ ...s, weekday: +e.target.value })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
        <Field label="Time"><input type="time" required value={s.at_time} onChange={e => setS({ ...s, at_time: e.target.value })} /></Field>
        <Field label="Every N weeks"><input type="number" min={1} max={8} value={s.every_weeks} onChange={e => setS({ ...s, every_weeks: +e.target.value })} /></Field>
        <Field label="Agent"><select value={s.agent} onChange={e => setS({ ...s, agent: e.target.value as Slot['agent'] })}>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select></Field>
      </div>
      <div className="flex flex-wrap gap-4 mt-2 items-center text-sm">
        <label className="flex items-center gap-1">Starts <input type="date" className="!w-auto" value={s.starts_on} onChange={e => setS({ ...s, starts_on: e.target.value })} /></label>
        {['youtube', 'instagram', 'linkedin'].map(p => <label key={p} className="flex gap-1 items-center"><input type="checkbox" checked={s.platforms.includes(p)} onChange={e => setS({ ...s, platforms: e.target.checked ? [...s.platforms, p] : s.platforms.filter(x => x !== p) })} />{p}</label>)}
        <label className="flex gap-1 items-center"><input type="checkbox" checked={s.active} onChange={e => setS({ ...s, active: e.target.checked })} />Active</label>
        <Button disabled={!!busy} onClick={() => run('s', async () => { await q(supabase.from('slots').update(s).eq('id', s.id)); await reload(); return 'Saved'; })}>Save</Button>
        <Button variant="danger" disabled={!!busy} onClick={() => { if (confirm('Delete this slot?')) run('d', async () => { await q(supabase.from('slots').delete().eq('id', s.id)); await reload(); }); }}>Delete</Button>
      </div>
      {feedback}
    </div>
  );
}
