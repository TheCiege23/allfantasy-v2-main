import 'server-only'

import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import {
  KOTH_CROWN_ACTOR,
  SCORE_ADJUSTMENTS_KEY,
  crownBonusApplied,
  readScoreAdjustments,
  type ScoreAdjustment,
} from '@/lib/score-adjustments/scoreAdjustments'

/**
 * The King of the Hill's weekly bonus, written into his score.
 *
 * It is a score adjustment (lib/score-adjustments), which is the one way to add points to a team that
 * survives every rescore: the scoring engine adds the league's adjustment list on top of the points it
 * computes from stats, for a head-to-head game and for a bye alike. So the King's +10 shows on the live
 * scoreboard from the first kickoff, decides his matchup, and lands in the standings with the score.
 *
 * TARGET, NOT INCREMENT. The caller says what the King's bonus in a week should BE; only the difference
 * from what is already recorded is added, under the league row lock, with the stored score moved by the
 * same amount in the same transaction. Calling it twice is a no-op the second time, and calling it with
 * 0 takes a bonus back off (the crown moved before the week was played).
 */

export type CrownBonusResult =
  | { ok: true; changed: boolean; matchupId: string; net: number }
  | { ok: false; reason: 'no_matchup' | 'no_league' }

type Row = { id: string; seasonId: string; week: number; homeRosterId: string; awayRosterId: string | null; status: string; isMedianMatchup?: boolean | null; type?: string | null }

const round2 = (n: number) => Math.round(n * 100) / 100

/** The King's own row for a week: his head-to-head game, or his bye. Never the league-median row. */
export function crownMatchupFor<T extends Pick<Row, 'homeRosterId' | 'awayRosterId' | 'isMedianMatchup'>>(rows: readonly T[], rosterId: string): T | null {
  const own = rows.filter((m) => !m.isMedianMatchup && (m.homeRosterId === rosterId || m.awayRosterId === rosterId))
  return own.find((m) => m.awayRosterId != null) ?? own[0] ?? null
}

export async function setCrownBonus(input: {
  leagueId: string
  seasonId: string
  week: number
  rosterId: string
  /** What the King's bonus in this week should be. 0 removes it. */
  points: number
}): Promise<CrownBonusResult> {
  const rows = (await prisma.redraftMatchup.findMany({
    where: { seasonId: input.seasonId, week: input.week },
    select: { id: true, seasonId: true, week: true, homeRosterId: true, awayRosterId: true, status: true, isMedianMatchup: true },
  })) as Row[]
  const matchup = crownMatchupFor(rows, input.rosterId)
  if (!matchup) return { ok: false, reason: 'no_matchup' }
  const side: 'home' | 'away' = matchup.homeRosterId === input.rosterId ? 'home' : 'away'
  const target = round2(Math.max(0, input.points))

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${input.leagueId} FOR UPDATE`
    const league = await tx.league.findUnique({ where: { id: input.leagueId }, select: { settings: true } })
    if (!league) return null
    const settings = (league.settings as Record<string, unknown> | null) ?? {}
    const list = readScoreAdjustments(settings)
    const delta = round2(target - crownBonusApplied(list, matchup.id, input.rosterId))
    if (delta === 0) return { changed: false, net: target }
    const adjustment: ScoreAdjustment = {
      id: randomUUID(),
      matchupId: matchup.id,
      rosterId: input.rosterId,
      week: matchup.week,
      points: delta,
      reason: delta > 0 ? 'King of the Hill crown bonus' : 'King of the Hill crown bonus removed',
      byUserId: KOTH_CROWN_ACTOR,
      at: new Date().toISOString(),
      source: 'koth_crown',
    }
    await tx.league.update({
      where: { id: input.leagueId },
      data: { settings: { ...settings, [SCORE_ADJUSTMENTS_KEY]: [...list, adjustment] } as object },
    })
    await tx.redraftMatchup.update({
      where: { id: matchup.id },
      data: side === 'home' ? { homeScore: { increment: delta } } : { awayScore: { increment: delta } },
    })
    return { changed: true, net: target }
  })
  if (!result) return { ok: false, reason: 'no_league' }

  // A week already final: its result and points-for may have just moved, so the standings are rebuilt.
  if (result.changed && matchup.status === 'final') {
    try {
      await updateStandings(matchup.seasonId, matchup.week)
    } catch (e) {
      console.warn('[king-of-the-hill] standings refresh failed; the next standings run picks it up', e instanceof Error ? e.message : e)
    }
  }
  return { ok: true, changed: result.changed, matchupId: matchup.id, net: result.net }
}
