import { Link } from 'react-router-dom';
import { q, supabase, useLoad } from '../lib';
import { AGENTS, AGENT_IDS } from '../../shared/agents';
import { occurrences, todayEat, ymd } from '../../shared/schedule';
import { AgentTag, Badge, Card, Empty, Loading, Page, Problem } from '../ui';

export default function Overview() {
  const { data, error } = useLoad(async () => ({
    content: await q<any[]>(supabase.from('content').select('id,agent,title,status,updated_at').order('updated_at', { ascending: false })),
    research: await q<any[]>(supabase.from('research').select('id,agent')),
    slots: await q<any[]>(supabase.from('slots').select('*')),
    due: await q<any[]>(supabase.from('schedule_items').select('id,publish_at').eq('state', 'planned').lt('publish_at', new Date(Date.now() + 86400000).toISOString())),
  }), []);
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const count = (s: string) => data.content.filter(c => c.status === s).length;
  const today = todayEat();
  const week = occurrences(data.slots, today, ymd(new Date(Date.parse(today) + 6 * 86400000)));
  return (
    <Page title="Overview" intro="Two independent agents, one editorial desk.">
      {data.due.length > 0 && <Card><p className="text-sm">{data.due.filter(i => Date.parse(i.publish_at) < Date.now()).length} post(s) overdue, {data.due.filter(i => Date.parse(i.publish_at) >= Date.now()).length} due within 24 hours. <Link to="/calendar" className="underline">Open the calendar</Link></p></Card>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Drafts', 'draft'], ['Waiting for approval', 'pending'], ['Approved or scheduled', 'approved'], ['Published', 'published']].map(([label, s]) => (
          <Card key={s}><p className="text-3xl font-serif">{s === 'approved' ? count('approved') + count('scheduled') : count(s)}</p><p className="text-sm text-muted">{label}</p></Card>
        ))}
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {AGENT_IDS.map(a => (
          <Card key={a}>
            <AgentTag agent={a} />
            <h2 className="text-xl mt-1"><Link to={`/agent/${a}`} className="underline">{AGENTS[a].name}</Link></h2>
            <p className="text-sm text-muted my-2">{AGENTS[a].identity}</p>
            <p className="text-sm">{data.research.filter(r => r.agent === a).length} research records, {data.content.filter(c => c.agent === a).length} content items</p>
          </Card>
        ))}
        <Card title="Next seven days">
          {week.length ? <ul className="divide-y divide-line">{week.map(o => (
            <li key={o.date + o.slot.id} className="py-2 flex flex-wrap gap-x-3 items-baseline text-sm">
              <span className="w-24 text-muted">{new Date(o.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>
              <AgentTag agent={o.slot.agent} /><span>{o.slot.label}</span><span className="text-muted">{o.slot.at_time.slice(0, 5)} EAT</span>
            </li>))}</ul> : <Empty>No active schedule. Add one in Content Calendar.</Empty>}
        </Card>
        <Card title="Recently edited">
          {data.content.length ? <ul className="divide-y divide-line">{data.content.slice(0, 7).map(c => (
            <li key={c.id} className="py-2 flex justify-between gap-2 text-sm"><Link className="underline truncate" to={`/studio/${c.id}`}>{c.title}</Link><Badge>{c.status}</Badge></li>
          ))}</ul> : <Empty>Nothing yet. Start in the <Link to="/research" className="underline">Research Centre</Link>.</Empty>}
        </Card>
      </div>
    </Page>
  );
}
