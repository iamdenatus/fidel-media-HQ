import { useEffect, useState } from 'react';
import { api, q, supabase } from './lib';
import { Badge, Button, Card, Empty, useAction } from './ui';
import { isoToEat } from '../shared/schedule';

const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function Reminders({ log }: { log: any[] }) {
  const [on, setOn] = useState<boolean>();
  const [server, setServer] = useState<{ key: string | null; background: boolean }>();
  const { busy, run, feedback } = useAction();
  useEffect(() => {
    api('push/key').then(setServer).catch(() => setServer({ key: null, background: false }));
    if (supported()) navigator.serviceWorker.getRegistration().then(async r => setOn(!!(await r?.pushManager.getSubscription()) && Notification.permission === 'granted'));
  }, []);
  const enable = () => run('on', async () => {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings, then try again.');
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(server!.key!) })).toJSON();
    await q(supabase.from('push_subscriptions').upsert({ endpoint: sub.endpoint, p256dh: sub.keys!.p256dh, auth: sub.keys!.auth, device: navigator.userAgent.slice(0, 200) }, { onConflict: 'endpoint' }));
    setOn(true);
    return 'Notifications are on for this device';
  });
  return (
    <Card title="Reminders">
      {!supported() ? <p className="text-sm">This browser cannot receive push notifications. On iPhone, first add the site to your Home Screen (Share, then Add to Home Screen) and open it from there. You can also use “Add to phone calendar” above.</p>
        : server && !server.key ? <p className="text-sm">The server has no notification keys yet, so reminders show only here.</p>
        : <div className="flex flex-wrap gap-2 items-center text-sm">
          <Badge tone={on ? 'good' : 'bad'}>{on ? 'On for this device' : 'Off on this device'}</Badge>
          {!on && <Button disabled={!!busy || !server?.key} onClick={enable}>Turn on notifications</Button>}
          {on && <Button variant="quiet" disabled={!!busy} onClick={() => run('t', async () => (await api('push/test', {})).message)}>Send test</Button>}
          <span className="text-muted">Sent 30 minutes before, at the time, and if missed. Works with the dashboard closed.</span>
        </div>}
      {feedback}
      {log.length ? <ul className="mt-3 text-sm space-y-1">{log.map(n => <li key={n.id}>
        <span className="text-muted">{isoToEat(n.created_at).replace('T', ' ')}</span> {n.title} <Badge tone={n.delivered ? 'good' : 'bad'}>{n.delivered ? `sent to ${n.delivered} device(s)` : n.last_error || 'not sent to a device'}</Badge></li>)}</ul> : <Empty>No reminders yet.</Empty>}
    </Card>
  );
}
