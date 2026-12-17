import { default as handler } from "./.open-next/worker.js";

// Cron schedule (wrangler.jsonc "triggers") → the route it runs, as Vercel Cron did.
const CRON_ROUTES: Record<string, string> = {
  "0 3 * * *": "/api/cron/notifications",
  "30 3 * * *": "/api/cron/quotes",
};

export default {
  fetch: handler.fetch,
  async scheduled(event: { cron: string }, env: Record<string, string>, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const path = CRON_ROUTES[event.cron];
    if (!path) return;
    const req = new Request(new URL(path, env.APP_URL), { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    ctx.waitUntil(
      handler.fetch(req, env, ctx).then(async (res: Response) => {
        if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
      }),
    );
  },
};

export { DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";
