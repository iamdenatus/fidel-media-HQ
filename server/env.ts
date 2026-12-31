export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  AI?: { run(model: string, input: unknown, options?: unknown): Promise<any> };
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_TTS_MODEL?: string;
  GEMINI_TTS_VOICE?: string;
  WORKERS_AI_MODEL?: string;
  AZURE_SPEECH_KEY?: string;
  AZURE_SPEECH_REGION?: string;
  TAVILY_API_KEY?: string;
  YOUTUBE_API_KEY?: string;
  LINKEDIN_ACCESS_TOKEN?: string;
  CRON_SECRET?: string;
  VAPID_PRIVATE_JWK?: string;
  VAPID_PUBLIC_KEY?: string;
  APP_URL?: string;
}

export class HttpError extends Error {
  constructor(public status: number, message: string,
    /** quota_daily, rate_limit, auth, model or temporary: tells the browser whether trying again can help. */
    public code?: string, public retryAfter?: number) { super(message); }
}

export async function fetchJson(url: string, init?: RequestInit, label = 'Request'): Promise<any> {
  let res: Response;
  try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(60000) }); }
  catch (e: any) { throw new HttpError(502, `${label} could not connect: ${e.message}`); }
  const text = await res.text();
  if (!res.ok) throw new HttpError(502, `${label} failed (${res.status}): ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { throw new HttpError(502, `${label} returned an unreadable response`); }
}
