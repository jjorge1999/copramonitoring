// Every /api/* request goes to the same handler the Worker uses.
import api, { type Env } from '../../../api/src/index.ts';

export const onRequest: PagesFunction<Env> = (ctx) => api.fetch(ctx.request, ctx.env);
