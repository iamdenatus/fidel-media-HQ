import { handle } from '../../server/router';
import type { Env } from '../../server/env';

export const onRequest = (ctx: { request: Request; env: Env }) => handle(ctx.request, ctx.env);
