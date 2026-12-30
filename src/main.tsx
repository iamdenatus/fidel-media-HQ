import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import './index.css';
import { configured, supabase } from './lib';
import { Button, Field, Loading, Problem, useAction } from './ui';
import Overview from './pages/Overview';
import AgentPage from './pages/Agent';
import Research from './pages/Research';
import Studio from './pages/Studio';
import Editor from './pages/Editor';
import Video from './pages/Video';
import Calendar from './pages/Calendar';
import Publishing from './pages/Publishing';
import Analytics from './pages/Analytics';
import Knowledge from './pages/Knowledge';
import Integrations from './pages/Integrations';
import Settings from './pages/Settings';

const NAV: [string, string][] = [
  ['/', 'Overview'], ['/agent/tech', 'Tech Apps Agent'], ['/agent/spatial', 'Spatial Technology Agent'], ['/research', 'Research Centre'],
  ['/studio', 'Content Studio'], ['/video', 'Video Production'], ['/calendar', 'Content Calendar'], ['/publishing', 'Publishing Centre'],
  ['/analytics', 'Analytics'], ['/knowledge', 'Knowledge Base'], ['/integrations', 'API & Integrations'], ['/settings', 'Settings'],
];

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, run, feedback } = useAction();
  return (
    <main className="max-w-sm mx-auto p-6 pt-20 space-y-4">
      <h1 className="text-3xl border-b-2 border-ink pb-2">FIDEL MEDIA HQ</h1>
      <form className="space-y-3" onSubmit={e => {
        e.preventDefault();
        run('in', async () => { const { error } = await supabase.auth.signInWithPassword({ email, password }); if (error) throw error; });
      }}>
        <Field label="Email"><input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
        <Button type="submit" disabled={!!busy} className="w-full">Sign in</Button>
      </form>
      <p className="text-xs text-muted">Accounts are created by the owner in Supabase. There is no public sign-up.</p>
      <p className="text-xs"><a className="underline" href="/privacy-policy">Privacy Policy</a></p>
      {feedback}
    </main>
  );
}

function Shell({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [location.pathname]);
  return (
    <div className="min-h-screen md:flex">
      <header className="md:hidden flex items-center justify-between p-3 border-b border-line bg-white sticky top-0 z-10">
        <strong className="font-serif">FIDEL MEDIA HQ</strong>
        <Button variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Menu</Button>
      </header>
      <nav aria-label="Main" className={`${open ? 'block' : 'hidden'} md:block md:w-60 md:shrink-0 md:min-h-screen bg-white md:border-r border-b border-line p-4`}>
        <p className="hidden md:block font-serif text-lg font-bold border-b-2 border-ink pb-2 mb-3">FIDEL MEDIA HQ</p>
        <ul className="space-y-0.5">
          {NAV.map(([to, label]) => (
            <li key={to}><NavLink to={to} end={to === '/'} className={({ isActive }) => `block px-2 py-1.5 rounded text-sm ${isActive ? 'bg-ink text-paper' : 'hover:bg-paper'}`}>{label}</NavLink></li>
          ))}
        </ul>
        <div className="mt-6 text-xs text-muted break-all">{email}<br /><button className="underline cursor-pointer" onClick={() => supabase.auth.signOut()}>Sign out</button></div>
      </nav>
      <main className="flex-1 min-w-0 p-4 md:p-8 max-w-6xl">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/agent/:agent" element={<AgentPage />} />
          <Route path="/research" element={<Research />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/studio/:id" element={<Editor />} />
          <Route path="/video" element={<Video />} />
          <Route path="/video/:id" element={<Video />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/publishing" element={<Publishing />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/knowledge" element={<Knowledge />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
    </div>
  );
}

function App() {
  const [session, setSession] = useState<Session | null>();
  const [role, setRole] = useState<string | null>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const userId = session?.user.id;
  useEffect(() => {
    setRole(undefined);
    if (userId) supabase.rpc('claim_ownership').then(({ data, error }) => { setError(error?.message ?? ''); setRole(data ?? null); });
  }, [userId]);

  if (!configured) return <main className="max-w-lg mx-auto p-8"><h1 className="text-2xl mb-2">Setup needed</h1><p>Set <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> in Cloudflare Pages, then redeploy. See docs/DEPLOYMENT.md.</p></main>;
  if (session === undefined) return <main className="p-8"><Loading /></main>;
  if (!session) return <SignIn />;
  if (role === undefined) return <main className="p-8"><Loading /></main>;
  if (!role) return <main className="p-8 space-y-3"><Problem error={error || 'This account has no access to the workspace. Ask the owner to add you.'} /><Button onClick={() => supabase.auth.signOut()}>Sign out</Button></main>;
  return <BrowserRouter><Shell email={session.user.email ?? ''} /></BrowserRouter>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
