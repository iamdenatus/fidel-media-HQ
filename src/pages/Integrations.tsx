import { useState } from 'react';
import { api, useLoad } from '../lib';
import { Badge, Button, Card, Loading, Page, Problem, useAction } from '../ui';

export default function Integrations() {
  const { data, error } = useLoad(() => api<{ integrations: any[] }>('status'), []);
  return (
    <Page title="API & Integrations" intro="Keys are stored as encrypted secrets in Cloudflare (Pages project, Settings, Variables and Secrets), never in this browser or the code. Redeploy after changing one.">
      <Problem error={error} />
      {!data ? !error && <Loading /> : [...new Set(data.integrations.map(i => i.group))].map(g => (
        <Card key={g} title={g}>{data.integrations.filter(i => i.group === g).map(i => <Row key={i.id} i={i} />)}</Card>
      ))}
      <Card title="Instagram and YouTube uploading">
        <p className="text-sm">Not connected. Instagram publishing needs a professional account and a Meta app, and YouTube uploads from an unaudited app are restricted to private. Use the download package in the Publishing Centre and post by hand.</p>
      </Card>
    </Page>
  );
}

function Row({ i }: { i: any }) {
  const { busy, run, feedback } = useAction();
  const [tested, setTested] = useState<boolean>();
  return (
    <div className="border-b border-line last:border-0 py-3">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <span className="font-semibold text-sm">{i.name}</span>
        <span className="flex gap-2 items-center">
          <Badge tone={tested ? 'good' : tested === false ? 'bad' : i.configured ? 'warn' : 'plain'}>{tested ? 'tested: working' : tested === false ? 'test failed' : i.configured ? 'configured, not tested' : 'not configured'}</Badge>
          <Button variant="quiet" disabled={!i.configured || !!busy} onClick={() => run('t', async () => { setTested(undefined); try { const r = await api('test', { id: i.id }); setTested(true); return r.message; } catch (e) { setTested(false); throw e; } })}>{busy ? 'Testing…' : 'Test'}</Button>
        </span>
      </div>
      <p className="text-xs text-muted mt-1">{i.note}<br />Variables: <code>{i.vars}</code></p>
      {feedback}
    </div>
  );
}
