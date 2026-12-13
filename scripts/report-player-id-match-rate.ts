/**
 * Player-ID match rate, by platform and sport (build plan Phase 1 gate: "99% or more of rostered
 * players match a canonical ID").
 *
 *   npm run report:player-id-match-rate            # reads DATABASE_URL / DIRECT_URL from the env
 *
 * READ-ONLY, ENFORCED THREE WAYS, because the obvious target for this report is production:
 *   1. one connection (`connection_limit=1`) on the DIRECT endpoint, put into
 *      `default_transaction_read_only = on` before anything else runs, and re-checked after every
 *      batch, so a silent reconnect (which would drop the setting) stops the run;
 *   2. a Prisma extension that refuses any operation that is not a read, before it reaches the server;
 *   3. a control at start: a CREATE TEMP TABLE must be refused by the server (SQLSTATE 25006).
 *
 * It measures with the app's OWN matching code, `resolveRosterPlayerIdentities` (which covers native
 * `manual` leagues too, since 2026-12-12), so the number is what users and Chimmy see rather than a
 * second implementation of it. That code swallows query errors and
 * returns "no match" (on purpose, for the app), which would make a dropped connection read as
 * unmatched players. So every failed query is counted here, and a run with any failure prints no
 * rate at all.
 *
 * Outcomes per rostered id:
 *   registry  - matched a player record (has a position, team, image or a linked provider id)
 *   name-only - only a display name was found (the resolver's fallback; NOT a canonical match)
 *   none      - nothing
 * The plan's gate counts `registry` only. Sleeper's empty-slot marker "0" is not a player and is
 * counted apart. Team defenses (ESPN's negative ids, `CIN`, `nfl:def:ARI`) ARE counted, as misses.
 */
import { writeFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'

const READS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany',
  'count', 'aggregate', 'groupBy', '$queryRaw', '$queryRawUnsafe',
])

type Outcome = 'registry' | 'nameOnly' | 'none'
type Bucket = { leagues: Set<string>; rosters: number; emptyRosters: number; unreadableRosters: number; emptySlots: number; slots: Record<Outcome, number>; ids: Map<string, number>; labels: Record<string, Record<string, unknown>> }

function directUrl(): string {
  const raw = process.env.DIRECT_URL || process.env.DATABASE_URL || ''
  if (!raw) throw new Error('Set DIRECT_URL or DATABASE_URL.')
  const u = new URL(raw)
  // Session settings do not survive a transaction-pooled connection; use the direct endpoint.
  u.hostname = u.hostname.replace('-pooler.', '.')
  u.searchParams.set('connection_limit', '1')
  u.searchParams.delete('pgbouncer')
  return u.toString()
}

async function readOnlyClient() {
  const url = directUrl()
  console.log(`database host: ${new URL(url).hostname}`)
  const base = new PrismaClient({ datasourceUrl: url, log: [] })
  await base.$executeRawUnsafe('SET SESSION default_transaction_read_only = on')
  const errors: string[] = []
  const client = base.$extends({
    query: {
      async $allOperations({ operation, model, args, query }) {
        if (!READS.has(operation)) {
          // Counted as a failure too: the resolver would swallow this throw and report a miss.
          errors.push(`refused write ${model ?? 'raw'}.${operation}`)
          throw new Error(`report is read-only: refused ${model ?? ''}.${operation}`)
        }
        try {
          return await query(args)
        } catch (error) {
          errors.push(`${model ?? 'raw'}.${operation}: ${(error as Error).message.split('\n').slice(-1)[0].slice(0, 200)}`)
          throw error
        }
      },
    },
  })
  return { base, client, errors }
}

async function assertReadOnly(base: PrismaClient) {
  const rows = await base.$queryRawUnsafe<Array<{ default_transaction_read_only: string }>>('SHOW default_transaction_read_only')
  if (rows[0]?.default_transaction_read_only !== 'on') throw new Error('connection is no longer read-only; stopping')
}

async function main() {
  const { base, client, errors } = await readOnlyClient()
  await assertReadOnly(base)
  // Control: the server itself must refuse a write.
  const refused = await base.$executeRawUnsafe('CREATE TEMP TABLE af_report_write_probe (x int)').then(() => false, (e: Error) => /25006|read-only/i.test(e.message))
  if (!refused) throw new Error('control failed: the server accepted a write; stopping')
  console.log('read-only: confirmed (server refused a write)')

  // The app's modules take `globalThis.prisma` when it is set (lib/prisma.ts), so they use this client.
  ;(globalThis as { prisma?: unknown }).prisma = client
  // The matcher queues misses for review; this report must not write, so that is switched off here.
  process.env.PLAYER_ID_REVIEW_QUEUE = 'off'
  const { resolveRosterPlayerIdentities, isRegistryMatch } = await import('@/lib/player-identity/resolveRosterPlayerIdentities')
  const { rosterPlayerIds } = await import('@/lib/core-app/myRoster')

  const leagues = await client.league.findMany({ select: { id: true, platform: true, sport: true, season: true } })
  const leagueById = new Map(leagues.map((l) => [l.id, l]))
  const buckets = new Map<string, Bucket>()
  const bucket = (platform: string, sport: string) => {
    const key = `${platform}|${sport}`
    let b = buckets.get(key)
    if (!b) buckets.set(key, (b = { leagues: new Set(), rosters: 0, emptyRosters: 0, unreadableRosters: 0, emptySlots: 0, slots: { registry: 0, nameOnly: 0, none: 0 }, ids: new Map(), labels: {} }))
    return b
  }

  let cursor: string | undefined
  let rosterCount = 0
  for (;;) {
    const rosters = await client.roster.findMany({
      select: { id: true, leagueId: true, playerData: true },
      orderBy: { id: 'asc' }, take: 1000, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    })
    if (rosters.length === 0) break
    cursor = rosters.at(-1)!.id
    for (const r of rosters) {
      const league = leagueById.get(r.leagueId)
      if (!league) continue
      const pd = r.playerData && typeof r.playerData === 'object' && !Array.isArray(r.playerData) ? (r.playerData as Record<string, unknown>) : null
      const platform = (typeof pd?.source_provider === 'string' && pd.source_provider.trim() ? pd.source_provider : league.platform).trim().toLowerCase()
      const b = bucket(platform, String(league.sport))
      b.leagues.add(league.id)
      b.rosters += 1
      rosterCount += 1
      const ids = rosterPlayerIds(r.playerData)
      // A roster with an empty player list (a league before its draft) is empty, not unreadable.
      if (ids.length === 0) {
        if (Array.isArray(pd?.players) && pd.players.length === 0) b.emptyRosters += 1
        else b.unreadableRosters += 1
      }
      const meta = pd?.player_metadata
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        for (const [id, label] of Object.entries(meta as Record<string, unknown>)) {
          if (label && typeof label === 'object' && !Array.isArray(label)) b.labels[id] = label as Record<string, unknown>
        }
      }
      for (const id of ids) {
        // Sleeper marks an empty lineup slot with the id "0"; it is not a player.
        if (id === '0') { b.emptySlots += 1; continue }
        b.ids.set(id, (b.ids.get(id) ?? 0) + 1)
      }
    }
  }
  console.log(`rosters read: ${rosterCount}`)

  const unmatched: Array<{ platform: string; sport: string; id: string; rosters: number; outcome: Outcome }> = []
  for (const [key, b] of buckets) {
    const [platform, sport] = key.split('|')
    const ids = [...b.ids.keys()]
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      const found = await resolveRosterPlayerIdentities(platform, sport, chunk, b.labels as never)
      for (const id of chunk) {
        const hit = found.get(id)
        const outcome: Outcome = isRegistryMatch(hit) ? 'registry' : hit?.name ? 'nameOnly' : 'none'
        const slots = b.ids.get(id) ?? 0
        b.slots[outcome] += slots
        if (outcome !== 'registry') unmatched.push({ platform, sport, id, rosters: slots, outcome })
      }
      await assertReadOnly(base)
    }
  }

  if (errors.length > 0) {
    console.log(`\n${errors.length} database queries FAILED, so the rates below would count failures as misses. No rate reported.`)
    for (const e of errors.slice(0, 10)) console.log('  ' + e)
    process.exitCode = 2
    await base.$disconnect()
    return
  }

  const pct = (n: number, d: number) => (d === 0 ? '-' : `${((100 * n) / d).toFixed(1)}%`)
  const rows = [...buckets.entries()].map(([key, b]) => {
    const [platform, sport] = key.split('|')
    const total = b.slots.registry + b.slots.nameOnly + b.slots.none
    return { platform, sport, leagues: b.leagues.size, rosters: b.rosters, emptyRosters: b.emptyRosters, unreadableRosters: b.unreadableRosters, emptySlots: b.emptySlots, slots: total, ...b.slots, matchRate: pct(b.slots.registry, total) }
  }).sort((a, b) => b.slots - a.slots)

  const all = rows.reduce((t, r) => ({ slots: t.slots + r.slots, registry: t.registry + r.registry, nameOnly: t.nameOnly + r.nameOnly, none: t.none + r.none }), { slots: 0, registry: 0, nameOnly: 0, none: 0 })
  console.log('\nplatform     sport    leagues rosters  empty unreadable  slots  matched  name-only   none   match')
  for (const r of rows) {
    console.log(`${r.platform.padEnd(12)} ${r.sport.padEnd(8)} ${String(r.leagues).padStart(7)} ${String(r.rosters).padStart(7)} ${String(r.emptyRosters).padStart(6)} ${String(r.unreadableRosters).padStart(10)} ${String(r.slots).padStart(6)} ${String(r.registry).padStart(8)} ${String(r.nameOnly).padStart(10)} ${String(r.none).padStart(6)} ${r.matchRate.padStart(7)}`)
  }
  console.log(`\nALL: ${all.slots} rostered slots, ${all.registry} matched (${pct(all.registry, all.slots)}), ${all.nameOnly} name-only, ${all.none} none`)

  const out = process.env.REPORT_OUT
  if (out) {
    unmatched.sort((a, b) => b.rosters - a.rosters)
    writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), rows, all, unmatched }, null, 2))
    console.log(`details: ${out}`)
  }
  await base.$disconnect()
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
