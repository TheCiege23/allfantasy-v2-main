/**
 * Where the frozen demo week lives, and the one function that takes it.
 *
 * Stored in `platform_config` beside the demo's other keys, so this needs NO migration:
 *
 *   demo_league.frozen.v1 → FrozenDemo (see freezeWeek.ts)
 *
 * ⚠ SERVER-ONLY, and the value is REAL, identifying league data — the same rows the demo already
 * reads from `League`/`LeagueTeam`/`AppUser`, held so the redactor knows what to hide. It must only
 * ever be handed to `buildDemoLeagueView`, exactly like a live `SourceSnapshot`. Never log it.
 *
 * DB-only: taking a snapshot reads the source the way the live demo does and calls no provider.
 */
import 'server-only'
import { prisma } from '@/lib/prisma'
import { loadDemoSource } from './source'
import { freezableWeeks, freezeSnapshotAtWeek, parseFrozenDemo, serializeFrozenDemo, type FreezeRefusal, type FrozenDemo } from './freezeWeek'

const FROZEN_KEY = 'demo_league.frozen.v1'
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000

export async function getFrozenDemo(): Promise<FrozenDemo | null> {
  const row = await prisma.platformConfig.findUnique({ where: { key: FROZEN_KEY }, select: { value: true } })
  return parseFrozenDemo(row?.value)
}

export async function clearFrozenDemo(): Promise<void> {
  await prisma.platformConfig.deleteMany({ where: { key: FROZEN_KEY } })
}

/**
 * When week N stopped being "this week": the first kickoff of week N+1, else two days after week
 * N's last kickoff. Null when the schedule cannot say (not NFL, or no games stored) — the caller
 * then keeps every trade rather than guessing a date.
 */
async function tradeCutoffForWeek(sport: string, season: number | null, week: number): Promise<Date | null> {
  if (sport.toUpperCase() !== 'NFL' || season == null) return null
  const where = { sport: 'NFL', season, seasonType: 'regular', startTime: { not: null } }
  const next = await prisma.sportsGame.findFirst({ where: { ...where, week: week + 1 }, orderBy: { startTime: 'asc' }, select: { startTime: true } })
  if (next?.startTime) return next.startTime
  const last = await prisma.sportsGame.findFirst({ where: { ...where, week }, orderBy: { startTime: 'desc' }, select: { startTime: true } })
  return last?.startTime ? new Date(last.startTime.getTime() + TWO_DAYS_MS) : null
}

export type FreezeDemoResult =
  | { ok: true; frozen: FrozenDemo }
  | { ok: false; reason: FreezeRefusal | 'source_missing'; finishedWeeks: number[] }

/** Read the source league as it is now, trim it to the end of `week`, and store it. */
export async function freezeDemoAtWeek(leagueId: string, week: number, userId: string, now = new Date()): Promise<FreezeDemoResult> {
  const src = await loadDemoSource(leagueId)
  if (!src) return { ok: false, reason: 'source_missing', finishedWeeks: [] }

  const season = src.weekRows.length ? Math.max(...src.weekRows.map((r) => r.seasonYear)) : null
  const cutoff = await tradeCutoffForWeek(src.league.sport, season, week).catch(() => null)
  const trimmed = freezeSnapshotAtWeek(src, week, cutoff)
  if (!trimmed.ok) return { ok: false, reason: trimmed.reason, finishedWeeks: freezableWeeks(src) }

  const frozen: FrozenDemo = {
    v: 1, leagueId, week, season, capturedAt: now.toISOString(), frozenByUserId: userId, snapshot: trimmed.snapshot,
  }
  const value = serializeFrozenDemo(frozen)
  // Read back through the parser before trusting the write: a snapshot the reader would reject
  // must fail HERE, loudly, not turn into a demo that silently goes back to live.
  const reread = parseFrozenDemo(value)
  if (!reread) throw new Error('frozen demo snapshot does not round-trip')
  await prisma.platformConfig.upsert({ where: { key: FROZEN_KEY }, create: { key: FROZEN_KEY, value }, update: { value } })
  return { ok: true, frozen: reread }
}

/** The weeks the admin screen may offer. Empty when the source cannot be read. */
export async function listFreezableWeeks(leagueId: string): Promise<number[]> {
  const src = await loadDemoSource(leagueId).catch(() => null)
  return src ? freezableWeeks(src) : []
}
