import 'server-only'

import { prisma } from '@/lib/prisma'
import { keeperCostsBySleeperId, measureKeeperCostRule } from '@/lib/keeper/importedKeeperCost'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { KeeperCost, PointsKeeperCosts } from './sportPointsKeeper'

/**
 * Keeper costs for a points-sport KEEPER league's trade grade (`./sportPointsKeeper.ts`), from the same two sources the
 * NFL keeper grade reads (`footballTradeFormatGrade.ts` `loadKeeperCosts`):
 *
 *  - SLEEPER: the league's own drafts (`dw_draft_facts`), under the cost rule MEASURED from its flagged keepers
 *    (`measureKeeperCostRule`: same round, or nothing). An unmeasured rule withholds the grade with that rule's reason.
 *  - NATIVE: `KeeperEligibility` for the league's season — eligibility, projected cost round, or "Free".
 *  - Anything else: no costs on file, withheld. DB-first; no provider call.
 */
type Db = {
  draftFact: { findMany(args: unknown): Promise<Array<{ playerId: string; season: number | null; round: number; metadata: unknown }>> }
  keeperEligibility: { findMany(args: unknown): Promise<Array<{ playerId: string; isEligible: boolean; projectedCostRound: number | null; projectedCost: string | null }>> }
}

const isKeeperFlag = (metadata: unknown) =>
  !!metadata && typeof metadata === 'object' && !Array.isArray(metadata) && (metadata as Record<string, unknown>).isKeeper === true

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
    const picks = rows.flatMap((r) => (r.season == null ? [] : [{ playerId: r.playerId, season: r.season, round: r.round, isKeeper: isKeeperFlag(r.metadata) }]))
    const rule = measureKeeperCostRule(picks)
    if (rule.rule !== 'same_round') return { ok: false, reason: `${rule.reason}. Keeper deals in this league are not graded until it is.` }
    if (league.season != null && rule.season !== league.season) {
      return { ok: false, reason: `This league’s ${league.season} draft is not on file, so next season’s keeper costs are unknown and keeper deals are not graded.` }
    }
    const byId = new Map<string, KeeperCost>()
    for (const [id, row] of keeperCostsBySleeperId(picks, rule)) byId.set(id, { eligible: true, round: row.costRound, free: false })
    return { ok: true, byId, source: 'sleeper_measured' }
  }
  if (isNativePlatform(league.platform)) {
    if (!league.season) return { ok: false, reason: 'The league season is needed to read its keeper costs.' }
    const rows = await db.keeperEligibility.findMany({
      where: { leagueId: league.id, season: { season: league.season } },
      select: { playerId: true, isEligible: true, projectedCostRound: true, projectedCost: true },
    })
    if (rows.length === 0) return { ok: false, reason: 'No keeper eligibility has been computed for this season yet, so keeper deals are not graded.' }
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
  return { ok: false, reason: `Keeper costs for ${platform || 'this platform'}’s leagues are not on file, so keeper deals are not graded.` }
}
