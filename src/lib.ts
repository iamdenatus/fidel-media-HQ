import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

declare global { interface Window { FMHQ_CONFIG?: { url: string; anonKey: string } } }
const cfg = window.FMHQ_CONFIG?.url ? window.FMHQ_CONFIG : { url: import.meta.env?.VITE_SUPABASE_URL, anonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY };
export const configured = !!(cfg.url && cfg.anonKey);
export const supabase: SupabaseClient = configured ? createClient(cfg.url!, cfg.anonKey!) : (null as never);

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public retryAfter?: number) { super(message); }
}

export async function apiRaw(path: string, body?: unknown): Promise<Response> {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const res = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => null);
    throw new ApiError(j?.error ?? `Server error ${res.status}`, res.status, j?.code, j?.retryAfter);
  }
  return res;
}
export const api = async <T = any>(path: string, body?: unknown): Promise<T> => (await apiRaw(path, body)).json();

/** Unwraps a Supabase result, turning errors into exceptions. */
export async function q<T = any>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setData(await fn()); setError(''); } catch (e: any) { setError(e.message); }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(undefined); reload(); }, [reload]);
  return { data, error, reload };
}

export function download(name: string, content: Blob | string | Uint8Array, type = 'text/plain') {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'file';

export interface Brand { name: string; handle: string; accent_tech: string; accent_spatial: string }
export const DEFAULT_BRAND: Brand = { name: 'FIDEL MEDIA HQ', handle: '', accent_tech: '#a4431f', accent_spatial: '#0f625c' };
export async function loadBrand(): Promise<Brand> {
  const row = await q<{ value: Partial<Brand> } | null>(supabase.from('settings').select('value').eq('key', 'brand').maybeSingle());
  return { ...DEFAULT_BRAND, ...row?.value };
}
