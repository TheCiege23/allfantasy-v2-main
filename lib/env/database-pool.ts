const DEFAULT_CONNECTION_LIMIT = 5;

/**
 * The website: one process answering every visitor, where a single home page makes 800+ reads.
 *
 * With 5, any page that fires many reads at once makes everyone else queue. 2026-12-25 16:08 UTC: the admin
 * page's counts held all five and 330 reads from other requests failed after waiting 30 s, while the server was
 * 21% busy and the database averaged 0.5 ms a query. Neon had 10 of 1,802 connections open.
 */
const WEB_CONNECTION_LIMIT = 15;

type PoolEnv = { NODE_ENV?: string; RAILWAY_SERVICE_NAME?: string };

/** The cron service is excluded: it has two replicas and no visitor waiting. */
function isProductionWebsite(env: PoolEnv): boolean {
  const service = env.RAILWAY_SERVICE_NAME?.trim();
  return env.NODE_ENV === "production" && Boolean(service) && !/worker/i.test(service ?? "");
}

/** Bound each Prisma Rust-engine process pool, including production replicas.
 * Explicit operator settings win; non-Postgres/Accelerate URLs are untouched.
 */
export function applyDatabasePoolGuardrails(
  rawUrl: string,
  // Read by name: an all-optional type does not accept the whole of process.env.
  env: PoolEnv = { NODE_ENV: process.env.NODE_ENV, RAILWAY_SERVICE_NAME: process.env.RAILWAY_SERVICE_NAME },
): string {
  if (!/^postgres(ql)?:\/\//i.test(rawUrl)) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname) return rawUrl;
    if (!parsed.searchParams.has("connection_limit")) {
      // More than one is needed by helpers that read outside a transaction.
      parsed.searchParams.set("connection_limit", String(isProductionWebsite(env) ? WEB_CONNECTION_LIMIT : DEFAULT_CONNECTION_LIMIT));
    }
    if (!parsed.searchParams.has("pool_timeout")) {
      parsed.searchParams.set("pool_timeout", "30");
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}
