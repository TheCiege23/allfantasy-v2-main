import 'server-only'

import { prisma } from '@/lib/prisma'
import { keeperCostsFromDrafts, keeperPickFromFact } from '@/lib/keeper/importedKeeperCost'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { KeeperCost, PointsKeeperCosts } from './sportPointsKeeper'

/**
 * Keeper costs for a points-sport KEEPER league's trade grade (`./sportPointsKeeper.ts`), from the same two sources the
 * NFL keeper grade reads (`footballTradeFormatGrade.ts` `loadKeeperCosts`):
 *
 *  - SLEEPER: the league's own drafts (`dw_draft_facts`), under the cost rule MEASURED from its flagged keepers
 *    (`keeperCostsFromDrafts`: same round, or last season's auction price plus a raise).
 *  - NATIVE: `KeeperEligibility` for the league's season — eligibility, projected cost round, or "Free".
 *  - Anything else: no costs on file. DB-first; no provider call.
 *
 * `ok: false` does not stop the grade: it is graded on this season, and the reason says keeper value is not in it.
 */
type Db = {
  draftFact: { findMany(args: unknown): Promise<Array<{ playerId: string; season: number | null; round: number; metadata: unknown }>> }
  keeperEligibility: { findMany(args: unknown): Promise<Array<{ playerId: string; isEligible: boolean; projectedCostRound: number | null; projectedCost: string | null }>> }
}

export async function loadPointsKeeperCosts(
  league: { id: string; platform?: string | null; season?: number | null },
  db: Db = prisma as unknown as Db,
): Promise<PointsKeeperCosts> {
  const platform = String(league.platform ?? '').trim().toLowerCase()
  if (platform === 'sleeper') {
    const rows = await db.draftFact.findMany({
      where: { leagueId: league.id, season: { lte: league.season ?? undefined, not: null } },
      select: { playerId: true, season: true, round: true, metadata: true },
    })
    const picks = rows.flatMap((r) => keeperPickFromFact(r) ?? [])
    const latest = picks.reduce((max, p) => Math.max(max, p.season), 0)
    const measured = keeperCostsFromDrafts(picks, league.season ?? latest)
    if (!measured.ok) return { ok: false, reason: `${measured.reason}.` }
    const byId = new Map<string, KeeperCost>()
    if (measured.by === 'round') for (const [id, c] of measured.byId) byId.set(id, { eligible: true, round: c.round, free: false })
    else for (const [id, c] of measured.byId) byId.set(id, { eligible: true, round: null, free: false, price: c.price })
    return { ok: true, byId, source: 'sleeper_measured', ...(measured.by === 'price' ? { auction: { season: measured.season, raise: measured.raise, openBuys: measured.openBuys } } : {}) }
  }
  if (isNativePlatform(league.platform)) {
    if (!league.season) return { ok: false, reason: 'The league season is needed to read its keeper costs.' }
    const rows = await db.keeperEligibility.findMany({
      where: { leagueId: league.id, season: { season: league.season } },
      select: { playerId: true, isEligible: true, projectedCostRound: true, projectedCost: true },
    })
    if (rows.length === 0) return { ok: false, reason: 'No keeper costs have been worked out for this season yet.' }
    const byId = new Map<string, KeeperCost>()
    const duplicates = new Set<string>()
    for (const row of rows) {
      const id = row.playerId.replace(/^sleeper:/, '')
      if (byId.has(id)) duplicates.add(id)
      byId.set(id, { eligible: row.isEligible, round: row.projectedCostRound, free: row.projectedCost === 'Free' })
    }
    for (const id of duplicates) byId.delete(id)
    return { ok: true, byId, source: 'native' }
  }
  return { ok: false, reason: `Keeper costs for ${platform || 'this platform'}’s leagues are not on file.` }
}
