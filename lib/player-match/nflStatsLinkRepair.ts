/**
 * Point an NFL player's stats link at the right person.
 *
 * `PlayerIdentityMap` joins a Sleeper id to a Rolling Insights (RI) id. Those pairs were made by name, so
 * a player who shares his name with an earlier one could be joined to the earlier man: Kaleb Johnson
 * the Packers' back to a guard born in 1993. RI also reissues a player under a second id and stops
 * updating the first, which left Kenny Gainwell and Riq Woolen joined to a record that no longer moves.
 * Measured on production 2026-12-27: 31 joined to the wrong person, 24 to an abandoned record.
 *
 * THE EVIDENCE IS THE BIRTH DATE. Sleeper and RI each publish one. A link moves only when the RI record
 * it moves to has the player's name AND his exact birth date, and either
 *   - the record he is on now has a different birth date (`wrong_person`), or
 *   - it is his own, but has left the feed while the other is still in it (`abandoned_record`).
 * A typo in one source therefore changes nothing: with no exact match elsewhere there is nowhere to go.
 *
 * WHAT MOVES. The two rows trade their RI side (RI id, position, team). The Sleeper side, and
 * every id filled from it (ESPN, Fantrax, FantasyCalc), stays put, so nothing keyed by Sleeper id changes.
 * A target already joined to another Sleeper id is left for a person to read.
 *
 * Reads Postgres only. Every change is returned with its before and after, which is also how to undo it.
 */
import type { PrismaClient } from '@prisma/client'
import { normalizePlayerName } from '@/lib/team-abbrev'

type Db = Pick<PrismaClient, 'sportsPlayer' | 'playerIdentityMap' | '$transaction'>

const DAY_MS = 86_400_000
/** RI rewrites every listed player daily, so a week behind the newest row means it dropped him. */
export const ABANDONED_AFTER_MS = 7 * DAY_MS
/** Far above the 55 of the first run, and far below a feed gone wrong. Past it, nothing is written. */
export const MAX_REPAIRS_PER_RUN = 100

export type RiRecord = { externalId: string; name: string; dob: string | null; updatedAt: Date }
export type SleeperRecord = { sleeperId: string; name: string; dob: string | null }
export type LinkRow = {
  id: string
  sleeperId: string | null
  rollingInsightsId: string | null
  position: string | null
  currentTeam: string | null
}
export type StatsLinkRepair = {
  sleeperId: string
  name: string
  reason: 'wrong_person' | 'abandoned_record'
  fromRiId: string
  toRiId: string
  row: LinkRow
  other: LinkRow
}
export type StatsLinkPlan = { repairs: StatsLinkRepair[]; needsReview: string[] }

const day = (value: string | null | undefined) => {
  const t = value ? Date.parse(value) : NaN
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10)
}

export function planStatsLinkRepairs(input: {
  links: LinkRow[]
  sleeper: SleeperRecord[]
  ri: RiRecord[]
}): StatsLinkPlan {
  const plan: StatsLinkPlan = { repairs: [], needsReview: [] }
  const newest = input.ri.reduce((max, r) => Math.max(max, r.updatedAt.getTime()), 0)
  const current = (r: RiRecord) => r.updatedAt.getTime() > newest - ABANDONED_AFTER_MS
  const riById = new Map(input.ri.map((r) => [r.externalId, r]))
  const person = (name: string, dob: string) => `${normalizePlayerName(name)}|${dob}`
  const riByPerson = new Map<string, RiRecord[]>()
  for (const r of input.ri) {
    const dob = day(r.dob)
    if (!dob) continue
    const list = riByPerson.get(person(r.name, dob)) ?? []
    list.push(r)
    riByPerson.set(person(r.name, dob), list)
  }
  const sleeperById = new Map(input.sleeper.map((s) => [s.sleeperId, s]))
  const linkByRiId = new Map(input.links.filter((l) => l.rollingInsightsId).map((l) => [l.rollingInsightsId!, l]))
  const used = new Set<string>()

  for (const row of input.links) {
    const player = row.sleeperId ? sleeperById.get(row.sleeperId) : undefined
    const now = row.rollingInsightsId ? riById.get(row.rollingInsightsId) : undefined
    const dob = day(player?.dob)
    const nowDob = day(now?.dob)
    if (!player || !now || !dob || !nowDob) continue
    const his = (riByPerson.get(person(player.name, dob)) ?? []).filter((r) => r.externalId !== now.externalId)
    if (!his.length) continue
    const live = his.filter(current)
    const reason = nowDob !== dob ? 'wrong_person' as const : !current(now) && live.length ? 'abandoned_record' as const : null
    if (!reason) continue
    const options = live.length ? live : his
    const target = options.length === 1 ? options[0]! : null
    const other = target ? linkByRiId.get(target.externalId) : undefined
    if (!target || !other || other.sleeperId || used.has(row.id) || used.has(other.id)) {
      plan.needsReview.push(`${player.name} (Sleeper ${player.sleeperId}, stats ${now.externalId})`)
      continue
    }
    used.add(row.id)
    used.add(other.id)
    plan.repairs.push({
      sleeperId: player.sleeperId, name: player.name, reason,
      fromRiId: now.externalId, toRiId: target.externalId, row, other,
    })
  }
  return plan
}

export type StatsLinkRepairReport = {
  planned: number
  written: number
  /** `name sleeperId fromRiId>toRiId reason`: enough to read the change, and to reverse it. */
  repairs: string[]
  needsReview: string[]
  errors: string[]
}

export async function repairNflStatsLinks(
  db: Db,
  options: { write: boolean; isExhausted?: () => boolean },
): Promise<StatsLinkRepairReport> {
  const [links, sleeperRows, riRows] = await Promise.all([
    db.playerIdentityMap.findMany({
      where: { sport: 'NFL', rollingInsightsId: { not: null } },
      select: { id: true, sleeperId: true, rollingInsightsId: true, position: true, currentTeam: true },
    }),
    db.sportsPlayer.findMany({
      where: { sport: 'NFL', source: 'sleeper', dob: { not: null } },
      select: { externalId: true, name: true, dob: true },
    }),
    db.sportsPlayer.findMany({
      where: { sport: 'NFL', source: 'rolling_insights' },
      select: { externalId: true, name: true, dob: true, updatedAt: true },
    }),
  ])
  const plan = planStatsLinkRepairs({
    links,
    sleeper: sleeperRows.map((s) => ({ sleeperId: s.externalId.replace(/^sleeper:/, ''), name: s.name, dob: s.dob })),
    ri: riRows,
  })
  const report: StatsLinkRepairReport = {
    planned: plan.repairs.length,
    written: 0,
    repairs: plan.repairs.map((r) => `${r.name} ${r.sleeperId} ${r.fromRiId}>${r.toRiId} ${r.reason}`),
    needsReview: plan.needsReview,
    errors: [],
  }
  if (!options.write || !plan.repairs.length) return report
  if (plan.repairs.length > MAX_REPAIRS_PER_RUN) {
    report.errors.push(`${plan.repairs.length} stats links look wrong at once, more than ${MAX_REPAIRS_PER_RUN}; none were changed`)
    return report
  }
  for (const { row, other, fromRiId, toRiId, name, sleeperId } of plan.repairs) {
    if (options.isExhausted?.()) break
    const at = new Date()
    const side = (l: LinkRow) => ({ position: l.position, currentTeam: l.currentTeam, lastSyncedAt: at })
    try {
      await db.$transaction(async (tx) => {
        // (sport, rollingInsightsId) is unique, so the other row lets go of its id first. Each write also
        // requires the ids this plan was made from, so a row another job moved is refused, not overwritten.
        const freed = await tx.playerIdentityMap.updateMany({
          where: { sport: 'NFL', id: other.id, rollingInsightsId: toRiId, sleeperId: null }, data: { rollingInsightsId: null },
        })
        const moved = await tx.playerIdentityMap.updateMany({
          where: { sport: 'NFL', id: row.id, rollingInsightsId: fromRiId, sleeperId }, data: { rollingInsightsId: toRiId, ...side(other) },
        })
        const returned = await tx.playerIdentityMap.updateMany({
          where: { sport: 'NFL', id: other.id, rollingInsightsId: null, sleeperId: null }, data: { rollingInsightsId: fromRiId, ...side(row) },
        })
        if (freed.count !== 1 || moved.count !== 1 || returned.count !== 1) throw new Error('the row changed since it was read')
      })
      report.written++
    } catch (err) {
      if (report.errors.length < 10) report.errors.push(`${name}: ${err instanceof Error ? err.message.slice(0, 140) : 'failed'}`)
    }
  }
  return report
}
