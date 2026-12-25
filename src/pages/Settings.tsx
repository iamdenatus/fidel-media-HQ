import { useState } from 'react';
import { Link } from 'react-router-dom';
import { download, loadBrand, q, supabase, useLoad, type Brand } from '../lib';
import { todayEat } from '../../shared/schedule';
import { Button, Card, Empty, Field, Loading, Page, Problem, useAction } from '../ui';

const TABLES = ['settings', 'research', 'sources', 'knowledge', 'ideas', 'content', 'corrections', 'media', 'publications', 'metrics', 'slots'];

export default function Settings() {
  const { data, error } = useLoad(async () => ({ brand: await loadBrand(), logs: await q<any[]>(supabase.from('logs').select('*').order('id', { ascending: false }).limit(20)) }), []);
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  return (
    <Page title="Settings" actions={<Link className="border border-line bg-white rounded px-3 py-1.5 text-sm" to="/integrations">API & Integrations</Link>}>
      <BrandForm initial={data.brand} />
      <Backup />
      <Card title="Recent server errors">{data.logs.length ? <ul className="text-xs space-y-1">{data.logs.map(l => <li key={l.id}>{l.created_at.slice(0, 16).replace('T', ' ')} UTC, {l.event}: {l.detail}</li>)}</ul> : <Empty>No errors logged.</Empty>}</Card>
    </Page>
  );
}

function BrandForm({ initial }: { initial: Brand }) {
  const [b, setB] = useState(initial);
  const { busy, run, feedback } = useAction();
  return (
    <Card title="Brand identity (shared by both agents)">
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={e => { e.preventDefault(); run('s', async () => { await q(supabase.from('settings').upsert({ key: 'brand', value: b })); return 'Saved'; }); }}>
        <Field label="Brand name"><input required maxLength={60} value={b.name} onChange={e => setB({ ...b, name: e.target.value })} /></Field>
        <Field label="Handle"><input maxLength={60} value={b.handle} onChange={e => setB({ ...b, handle: e.target.value })} /></Field>
        <Field label="Tech Apps accent"><input type="color" className="h-10" value={b.accent_tech} onChange={e => setB({ ...b, accent_tech: e.target.value })} /></Field>
        <Field label="Spatial accent"><input type="color" className="h-10" value={b.accent_spatial} onChange={e => setB({ ...b, accent_spatial: e.target.value })} /></Field>
        <Button type="submit" disabled={!!busy}>Save brand</Button>
      </form>
      {feedback}
    </Card>
  );
}

function Backup() {
  const { busy, run, feedback } = useAction();
  return (
    <Card title="Backup">
      <p className="text-sm mb-2">Downloads all records as JSON. Uploaded media files are kept in Supabase Storage and are not included.</p>
      <Button disabled={!!busy} onClick={() => run('b', async () => {
        const out: Record<string, unknown[]> = {};
        for (const t of TABLES) {
          const rows: unknown[] = [];
          for (let from = 0; ; from += 1000) {
            const page = await q<unknown[]>(supabase.from(t).select('*').order(t === 'settings' ? 'key' : 'id').range(from, from + 999));
            rows.push(...page);
            if (page.length < 1000) break;
          }
          out[t] = rows;
        }
        download(`fmhq-backup-${todayEat()}.json`, JSON.stringify(out, null, 2), 'application/json');
        return 'Backup downloaded';
      })}>{busy ? 'Exporting…' : 'Export backup'}</Button>
      {feedback}
    </Card>
  );
}
