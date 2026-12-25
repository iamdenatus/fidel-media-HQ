import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AGENTS, type AgentId } from '../shared/agents';

export function Page({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-ink pb-3">
        <div><h1 className="text-2xl sm:text-3xl">{title}</h1>{intro && <p className="text-sm text-muted mt-1 max-w-2xl">{intro}</p>}</div>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </header>
      {children}
    </div>
  );
}
export const Card = ({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) => (
  <section className={`bg-white border border-line rounded-md p-4 min-w-0 ${className}`}>
    {title && <h2 className="text-lg mb-3">{title}</h2>}
    {children}
  </section>
);
export function Button({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'danger' }) {
  const style = variant === 'primary' ? 'bg-ink text-paper border-ink' : variant === 'danger' ? 'text-red-800 border-red-300 bg-white' : 'bg-white border-line';
  return <button type="button" {...p} className={`border rounded px-3 py-1.5 text-sm font-medium disabled:opacity-40 cursor-pointer disabled:cursor-default ${style} ${className}`} />;
}
export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-xs font-semibold uppercase tracking-wide text-muted">{label}<div className="mt-1 normal-case tracking-normal font-normal text-ink">{children}</div></label>
);
export const Badge = ({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'good' | 'warn' | 'bad' }) => (
  <span className={`inline-block text-xs px-2 py-0.5 rounded-full border whitespace-nowrap ${{ plain: 'border-line text-muted', good: 'border-green-700 text-green-800', warn: 'border-amber-600 text-amber-800', bad: 'border-red-600 text-red-800' }[tone]}`}>{children}</span>
);
export const AgentTag = ({ agent }: { agent: AgentId }) => (
  <span className={`text-xs font-semibold uppercase tracking-wide ${agent === 'tech' ? 'text-tech' : 'text-spatial'}`}>{AGENTS[agent].id === 'tech' ? 'Tech Apps' : 'Spatial Tech'}</span>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted py-4">{children}</p>;
export const Problem = ({ error }: { error?: string }) => (error ? <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-3">{error}</p> : null);
export const Loading = () => <p className="text-sm text-muted">Loading…</p>;

/** Runs an async action with a busy flag and visible success or failure. */
export function useAction() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const run = async (name: string, fn: () => Promise<string | void>) => {
    setBusy(name); setError(''); setMessage('');
    try { setMessage((await fn()) || ''); } catch (e: any) { setError(e.message); }
    setBusy('');
  };
  const feedback = <>{<Problem error={error} />}{message && <p role="status" className="text-sm text-green-800 bg-green-50 border border-green-200 rounded p-3">{message}</p>}</>;
  return { busy, run, feedback };
}
