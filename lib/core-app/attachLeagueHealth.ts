import { prisma } from '@/lib/prisma'
import { comparableHealthHistory } from '@/lib/league-health/healthMeter'
import { healthTone } from '@/lib/league-media/redraftDeck'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { nativeSeasonStages } from '@/lib/commissioner/weeklyChecklistService'
import { importedScoreGate } from '@/lib/league-health/importedScoreGate'

/**
 * League health on My Leagues (2026-12-02): a commissioner sees each league's health at a glance, without opening it.
 *
 * Read from the weekly points the league's health meter already saves (`health_history` in League.settings,
 * lib/league-health/healthMeter) — one query for the whole list, nothing scored here. So a chip is exactly the number
 * the league's own Commissioner Hub showed, and a league whose meter has not run lately shows no chip rather than an
 * old number dressed as current.
 *
 * And it shows exactly when the hub does (2026-12-05): an AllFantasy league that is not in its season gets no score on
 * its hub ("Not scored yet"), so it gets no chip here either. Same season test (`nativeSeasonStages`), not a second one.
 * An imported league follows its hub too (`importedScoreGate`): none outside its season or once its sync has stopped.
 *
 * The points come from the daily job for every league (lib/league-health/healthAlerts for AllFantasy leagues,
 * importedHealthPoints beside it for imported ones), so a commissioner never has to open the hub to get one.
 */
export type LeagueHealthChip = { score: number; tone: 'good' | 'warn' | 'bad'; change: number | null }

const DAY_MS = 86_400_000
/** Older than this, the score is not "how the league is"; the meter saves a point at least weekly while it is read. */
const STALE_AFTER_MS = 14 * DAY_MS

export function leagueHealthChip(settings: unknown, now: Date, imported = false): LeagueHealthChip | null {
  const history = comparableHealthHistory(settings, imported)
  const last = history[history.length - 1]
  if (!last || now.getTime() - Date.parse(last.at) > STALE_AFTER_MS) return null
  const prev = history[history.length - 2]
  return { score: last.score, tone: healthTone(last.score), change: prev ? last.score - prev.score : null }
}

/** Fills `health` on the leagues this user commissions; everyone else's stays null. Fails quiet: no chip, no error. */
export async function attachLeagueHealth(
  leagues: Array<{ id: string; isCommissioner?: boolean; health?: LeagueHealthChip | null }>,
  now: Date = new Date(),
): Promise<void> {
  for (const l of leagues) l.health = null
  const mine = leagues.filter((l) => l.isCommissioner)
  if (mine.length === 0) return
  let rows: Array<{ id: string; platform: string | null; settings: unknown; status: string | null; lifecycleState: string | null; lastSyncedAt: Date | null }>
  try {
    rows = await prisma.league.findMany({
      where: { id: { in: mine.map((l) => l.id) } },
      select: { id: true, platform: true, settings: true, status: true, lifecycleState: true, lastSyncedAt: true },
    })
  } catch {
    return
  }
  const nativeIds = rows.filter((r) => resolveWriteAuthority(r) === 'NATIVE').map((r) => r.id)
  const native = new Set(nativeIds)
  // A failed season read keeps the chips, as the hub keeps its score when its own season read fails.
  const stages = nativeIds.length ? await nativeSeasonStages(nativeIds).catch(() => null) : null
  const byId = new Map(
    rows.map((r) => {
      const unscored = native.has(r.id)
        ? stages != null && stages.get(r.id) !== 'in_season'
        : importedScoreGate(r, now) !== 'ok'
      return [r.id, unscored ? null : leagueHealthChip(r.settings, now, !native.has(r.id))]
    }),
  )
  for (const l of mine) l.health = byId.get(l.id) ?? null
}
