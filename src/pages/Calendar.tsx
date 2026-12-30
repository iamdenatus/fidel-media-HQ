import { useState } from 'react';
import { Link } from 'react-router-dom';
import { download, q, supabase, useLoad } from '../lib';
import { measuredSlots, plan, toIcs, viewsPerDay, type History } from '../../shared/planner';
import { Reminders } from '../reminders';
import { AGENTS, AGENT_IDS } from '../../shared/agents';
import { eatToIso, isoToEat, occurrences, todayEat, ymd, type Slot } from '../../shared/schedule';
import { Badge, Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function Calendar() {
  const [month, setMonth] = useState(todayEat().slice(0, 7));
  const [agent, setAgent] = useState('all');
  const { busy, run, feedback } = useAction();
  const { data, error, reload } = useLoad(async () => ({
    slots: await q<Slot[]>(supabase.from('slots').select('*').order('weekday').order('at_time')),
    content: await q<any[]>(supabase.from('content').select('id,agent,title,series,format,platform,status').order('updated_at', { ascending: false })),
    items: await q<any[]>(supabase.from('schedule_items').select('*').order('publish_at')),
    pubs: await q<any[]>(supabase.from('publications').select('content_id,platform,status,created_at,metrics(views,recorded_on)').eq('status', 'published')),
    log: await q<any[]>(supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(12)),
  }), []);
  const first = month + '-01';
  const last = ymd(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)));
  const shift = (n: number) => setMonth(ymd(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1))).slice(0, 7));
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const byId = new Map(data.content.map(c => [c.id, c]));
  const show = (a?: string) => agent === 'all' || a === agent;
  const items = data.items.filter(i => show(byId.get(i.content_id)?.agent));
  const occ = occurrences(data.slots.filter(s => show(s.agent)), first, last);
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const color = (a: string) => (a === 'tech' ? 'border-tech' : 'border-spatial');
  const live = items.filter(i => ['planned', 'paused', 'failed'].includes(i.state));
  const history: History[] = data.pubs.flatMap(p => {
    const m = [...p.metrics].filter((x: any) => x.views != null).sort((a: any, b: any) => b.recorded_on.localeCompare(a.recorded_on))[0];
    const item = data.items.find(i => i.content_id === p.content_id && i.platform === p.platform && i.state === 'published');
    return m ? [{ platform: p.platform, published_at: item?.published_at ?? p.created_at, views: m.views, recorded_on: m.recorded_on, basis: item?.basis } as History & { basis?: string }] : [];
  });
  const waiting = data.content.filter(c => c.status !== 'published' && !data.items.some(i => i.content_id === c.id));
  const planNow = () => run('plan', async () => {
    const planned = plan(waiting, data.items.filter(i => ['planned', 'paused'].includes(i.state)), history, Date.now());
    if (!planned.length) return 'Everything is already scheduled';
    await q(supabase.from('schedule_items').insert(planned));
    await reload(); return `Scheduled ${planned.length} item(s). Check the times below.`;
  });
  return (
    <Page title="Content Calendar" intro="All times are East Africa Time (Dar es Salaam)." actions={<>
      <Button variant="quiet" aria-label="Previous month" onClick={() => shift(-1)}>←</Button>
      <span className="font-serif self-center">{new Date(first).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
      <Button variant="quiet" aria-label="Next month" onClick={() => shift(1)}>→</Button>
      <select aria-label="Filter by agent" className="!w-auto" value={agent} onChange={e => setAgent(e.target.value)}><option value="all">Both agents</option>{AGENT_IDS.map(a => <option key={a} value={a}>{AGENTS[a].name}</option>)}</select>
    </>}>
      <div className="flex flex-wrap gap-2 items-center">
        <Button disabled={!!busy} onClick={planNow}>Schedule unscheduled content ({waiting.length})</Button>
        <Button variant="quiet" disabled={!live.length} onClick={() => download('publishing-reminders.ics', toIcs(live.filter(i => i.state === 'planned').map(i => ({ ...i, title: byId.get(i.content_id)?.title ?? '' }))), 'text/calendar')}>Add to phone calendar</Button>
        {feedback}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-7 gap-px bg-line border border-line">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="hidden md:block bg-paper text-xs font-semibold p-1">{d}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={'x' + i} className="hidden md:block bg-paper" />)}
        {days.map(date => {
          const booked = items.filter(i => i.state !== 'cancelled' && isoToEat(i.publish_at).startsWith(date));
          return (
            <div key={date} className={`bg-white p-1.5 md:min-h-24 text-xs space-y-1 ${date === todayEat() ? 'ring-2 ring-ink ring-inset' : ''}`}>
              <div className="text-muted">{Number(date.slice(8))}<span className="md:hidden"> {DAYS[new Date(date).getUTCDay()]}</span></div>
              {occ.filter(o => o.date === date).map(o => <div key={o.slot.id} className={`border-l-4 ${color(o.slot.agent)} pl-1 text-muted`}>{o.slot.at_time.slice(0, 5)} {o.slot.label}</div>)}
              {booked.map(i => <Link key={i.id} to={`/studio/${i.content_id}`} className={`block border-l-4 ${color(byId.get(i.content_id)?.agent)} pl-1 bg-paper underline`}>{isoToEat(i.publish_at).slice(11)} {i.platform}: {byId.get(i.content_id)?.title} ({statusOf(i)})</Link>)}
            </div>
          );
        })}
      </div>
      <Card title="Upcoming and missed">
        {live.length ? <div className="space-y-3">{live.map(i => <ItemRow key={i.id} item={i} content={byId.get(i.content_id)} reload={reload} />)}</div> : <Empty>Nothing scheduled. Approved content is scheduled automatically.</Empty>}
      </Card>
      <Reminders log={data.log} />
      <Card title="How times are chosen">
        {(['youtube', 'instagram', 'linkedin'] as const).map(p => {
          const best = measuredSlots(history, p);
          return <p key={p} className="text-sm"><strong>{p}</strong>: {best.length ? 'measured from your posts. ' + best.map(b => `${DAYS[b.slot[0]]} ${b.slot[1]} (median ${Math.round(b.score)} views a day, ${b.posts} posts)`).join('; ')
            : `starting estimates, not measured. ${history.filter(h => h.platform === p).length} of 8 posts with view figures needed before your own data is used.`}</p>;
        })}
        {(() => {
          const group = (b: string) => (history as (History & { basis?: string })[]).filter(h => h.basis === b).map(viewsPerDay);
          const m = group('measured'), e = group('estimate'), avg = (v: number[]) => Math.round(v.reduce((a, b) => a + b, 0) / v.length);
          return <p className="text-sm mt-2 text-muted">{m.length >= 3 && e.length >= 3 ? `Average views a day: ${avg(m)} on measured times, ${avg(e)} on estimated times.` : 'Whether measured times do better will show after at least 3 posts of each kind.'} Record view figures in Analytics.</p>;
        })()}
      </Card>
      <Card title="Weekly content themes">
        <div className="space-y-3">{data.slots.map(s => <SlotRow key={s.id} slot={s} reload={reload} />)}</div>
        <Button variant="quiet" className="mt-3" onClick={async () => { await supabase.from('slots').insert({ agent: 'tech', weekday: 1, label: 'New slot' }); await reload(); }}>Add slot</Button>
      </Card>
    </Page>
  );
}

const statusOf = (i: any) => i.state === 'planned' && Date.parse(i.publish_at) < Date.now() - 3600000 ? 'missed' : i.state;

function ItemRow({ item, content, reload }: { item: any; content: any; reload: () => Promise<void> }) {
  const [when, setWhen] = useState(isoToEat(item.publish_at));
  const [url, setUrl] = useState('');
  const { busy, run, feedback } = useAction();
  const save = (patch: object, message: string) => run('s', async () => { await q(supabase.from('schedule_items').update(patch).eq('id', item.id)); await reload(); return message; });
  const approved = ['approved', 'scheduled', 'published', 'failed'].includes(content?.status);
  const state = statusOf(item);
  return (
    <div className="border-b border-line pb-3 text-sm">
      <div className="flex flex-wrap gap-2 items-baseline">
        <Link to={`/studio/${item.content_id}`} className="underline font-semibold">{content?.title}</Link>
        <Badge>{item.platform}</Badge><Badge>{content?.series || content?.format}</Badge>
        <Badge tone={state === 'planned' ? 'good' : 'bad'}>{state}</Badge>
        {!approved && <Badge tone="bad">needs approval</Badge>}
        <span className="text-muted">{item.basis === 'manual' ? 'time chosen by you' : item.basis === 'measured' ? 'time from your data' : 'estimated time'}</span>
      </div>
      {item.last_error && <p className="text-tech">{item.last_error}</p>}
      <div className="flex flex-wrap gap-2 mt-2 items-end">
        <Field label="Publish at"><input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} /></Field>
        <Button variant="quiet" disabled={!when || !!busy} onClick={() => save({ publish_at: eatToIso(when), basis: 'manual', state: 'planned', claimed_at: null, attempts: 0, last_error: null }, 'Rescheduled')}>Reschedule</Button>
        <Button variant="quiet" disabled={!!busy} onClick={() => save({ state: item.state === 'paused' ? 'planned' : 'paused' }, item.state === 'paused' ? 'Resumed' : 'Paused')}>{item.state === 'paused' ? 'Resume' : 'Pause'}</Button>
        <Button variant="danger" disabled={!!busy} onClick={() => { if (confirm('Cancel this scheduled post? The content itself is kept.')) save({ state: 'cancelled' }, 'Cancelled'); }}>Cancel</Button>
        {item.platform === 'linkedin' && <label className="flex gap-1 items-center"><input type="checkbox" checked={item.auto_publish} onChange={e => save({ auto_publish: e.target.checked }, e.target.checked ? 'Will post automatically once approved' : 'Automatic posting off')} />Post automatically when approved</label>}
      </div>
      <div className="flex flex-wrap gap-2 mt-2 items-end">
        {PUBLISH_LINKS[item.platform] && <a className="underline" href={PUBLISH_LINKS[item.platform]} target="_blank" rel="noreferrer">Open {item.platform} to publish</a>}
        <Link className="underline" to="/publishing">Download package</Link>
        {content?.format !== 'linkedin' && content?.format !== 'carousel' && <Link className="underline" to={`/video/${item.content_id}`}>Video</Link>}
        {approved && <><input aria-label="Link to the published post" type="url" className="!w-56" placeholder="Paste the post link" value={url} onChange={e => setUrl(e.target.value)} />
          <Button variant="quiet" disabled={!/^https:\/\//.test(url) || !!busy} onClick={() => run('p', async () => {
            await q(supabase.from('publications').insert({ content_id: item.content_id, agent: content.agent, platform: item.platform, method: 'manual', status: 'published', url }));
            await q(supabase.from('content').update({ status: 'published' }).eq('id', item.content_id));
            await reload(); return 'Recorded as published';
          })}>Mark published</Button></>}
      </div>
      {feedback}
    </div>
  );
}

const PUBLISH_LINKS: Record<string, string> = { youtube: 'https://studio.youtube.com/', instagram: 'https://www.instagram.com/', linkedin: 'https://www.linkedin.com/feed/?shareActive=true' };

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
