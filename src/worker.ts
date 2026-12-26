import { handle } from '../server/router';
import type { Env } from '../server/env';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      return handle(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
