#!/usr/bin/env node
/**
 * Idempotent bootstrap for the ISOLATED league-import staging database.
 *
 * A database built with `prisma db push` has the schema and no data, and it does not know
 * about the two raw-SQL queue tables. On 2026-12-14 the first staging imports failed with
 * `leagues_tenantId_fkey` because the `allfantasy` Tenant row did not exist. This script
 * makes that state reproducible from nothing, and safe to run on every deploy:
 *
 *   - inserts the default `allfantasy` Tenant if missing (never updates an existing row)
 *   - creates `af_import_batches` / `af_import_worker_health` and their indexes IF NOT EXISTS
 *     (same definitions as prisma/migrations/20261214180000_import_batches)
 *   - reads everything back and exits 1 if any of it is absent
 *
 * It never drops, truncates or rewrites anything.
 *
 * 🛑 FAILS CLOSED ON THE TARGET. It runs only when BOTH DATABASE_URL and DIRECT_URL name the
 * database `af_import_stage` — the same rule the staging service's pre-deploy guard enforces.
 * `scripts/seed-e2e-tenant.mjs` refuses every remote host by design and has no override; this
 * is a separate script rather than a hole in that one.
 */
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const STAGING_DB = '/af_import_stage'
const TENANT_ID = 'allfantasy'

function fail(msg) {
  process.stderr.write(`bootstrap-import-staging-db: ${msg}\n`)
  process.exit(1)
}

for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
  let path = ''
  try { path = new URL(process.env[key] || '').pathname } catch { /* reported below */ }
  if (path !== STAGING_DB) fail(`${key} must name the ${STAGING_DB.slice(1)} database. Refusing to write.`)
}

// Drift control: the id must match the schema default that every league row uses.
const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'schema.prisma'), 'utf8')
const m = schema.match(/tenantId\s+String\s+@default\("([^"]+)"\)/)
if (!m || m[1] !== TENANT_ID) fail(`schema tenant default is ${m ? `"${m[1]}"` : 'missing'}, expected "${TENANT_ID}".`)

const QUEUE_SQL = `
CREATE TABLE IF NOT EXISTS af_import_batches (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('sleeper','fantrax')),
  items jsonb NOT NULL CHECK (jsonb_array_length(items) BETWEEN 1 AND 250),
  outcomes jsonb NOT NULL DEFAULT '[]',
  attempts integer NOT NULL DEFAULT 0,
  lease_token text,
  due_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  dismissed boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS af_import_one_active ON af_import_batches(owner_id) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS af_import_due ON af_import_batches(due_at) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS af_import_recent ON af_import_batches(owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS af_import_worker_health (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  seen_at timestamptz NOT NULL
);`

// DIRECT_URL: DDL should not go through a pooler.
const client = new pg.Client({ connectionString: process.env.DIRECT_URL })
try {
  await client.connect()
  await client.query(QUEUE_SQL)
  await client.query(
    `INSERT INTO "Tenant" (id, slug, name, status, "planKey", "createdAt", "updatedAt")
     VALUES ($1, $1, 'AllFantasy', 'ACTIVE', 'internal', now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [TENANT_ID],
  )
  // Read back: ON CONFLICT DO NOTHING and IF NOT EXISTS both succeed while doing nothing.
  const { rows: tenant } = await client.query(`SELECT 1 FROM "Tenant" WHERE id = $1`, [TENANT_ID])
  if (tenant.length !== 1) fail(`Tenant "${TENANT_ID}" is still missing.`)
  const { rows: tables } = await client.query(
    `SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'
       AND tablename IN ('af_import_batches','af_import_worker_health')`)
  if (tables[0].n !== 2) fail(`expected 2 queue tables, found ${tables[0].n}.`)
  const { rows: idx } = await client.query(
    `SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname = 'public'
       AND indexname IN ('af_import_one_active','af_import_due','af_import_recent')`)
  if (idx[0].n !== 3) fail(`expected 3 queue indexes, found ${idx[0].n}.`)
  process.stdout.write('bootstrap-import-staging-db: tenant, queue tables and indexes present\n')
} finally {
  await client.end().catch(() => {})
}
