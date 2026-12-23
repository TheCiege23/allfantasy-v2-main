import 'server-only'

import { prisma } from '@/lib/prisma'
import { waiverWire } from '@/lib/trade-value/faabValue'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { LeagueFaab } from './boardFaabValue'

/**
 * A league's FAAB budget and each team's balance, from our own tables (no provider call). Null when the
 * league cannot be read; never throws. A league with no balances on file still returns its budget, and the
 * FAAB price falls back to a share of that budget (`./boardFaabValue.ts`).
 */
export async function loadLeagueFaab(leagueId: string | null | undefined): Promise<LeagueFaab | null> {
  if (!leagueId) return null
  try {
    const [league, rosters] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { waiverBudget: true, sport: true } }),
      prisma.roster.findMany({ where: { leagueId }, select: { faabRemaining: true, playerData: true } }),
    ])
    const budget = typeof league?.waiverBudget === 'number' && league.waiverBudget > 0 ? league.waiverBudget : null
    const balances = (rosters ?? [])
      .map((r) => r.faabRemaining)
      .filter((b): b is number => typeof b === 'number' && Number.isFinite(b) && b >= 0)
    // Every balance must be on file, or a share of "what the league holds" is a share of part of it.
    const held = (rosters ?? []).reduce((n, r) => n + getRosterPlayerIds(r.playerData).length, 0)
    return { budget, balances: balances.length === (rosters ?? []).length ? balances : [], wire: waiverWire(held, league?.sport) }
  } catch {
    return null
  }
}
