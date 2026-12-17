import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PrismaClient } from "@/generated/prisma/client";
import { runtimeDatabaseUrl } from "./db-url";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** True inside a Cloudflare Worker (production); false under Node (dev, tests, seed, build). */
export const onWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

function createClient() {
  // `npx prisma dev` (PGlite) handles one connection at a time; set DATABASE_POOL_MAX=1 there.
  const max = Number(process.env.DATABASE_POOL_MAX) || undefined;
  // shortcut: a new connection per query on Workers (OpenNext's advice); add Hyperdrive if pages get slow.
  const adapter = new PrismaPg({ connectionString: runtimeDatabaseUrl(), max, ...(onWorkers && { maxUses: 1 }) });
  return new PrismaClient({
    adapter,
    // Serverless cold starts and a small pool can delay acquiring a connection.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  });
}

// A Worker may not reuse a connection opened by another request, so there each request gets its own client.
const perRequest = new WeakMap<object, PrismaClient>();

function client(): PrismaClient {
  if (!onWorkers) return (globalForPrisma.prisma ??= createClient());
  const { ctx } = getCloudflareContext();
  let c = perRequest.get(ctx);
  if (!c) perRequest.set(ctx, (c = createClient()));
  return c;
}

/** The request's Prisma client (one shared client under Node). */
export const db = new Proxy({} as PrismaClient, {
  get(_, prop) {
    const c = client();
    const value = Reflect.get(c, prop, c);
    return typeof value === "function" ? value.bind(c) : value;
  },
});

/** Transaction client type, for services that run inside db.$transaction. */
export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
