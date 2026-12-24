import type { PrismaClient } from '@prisma/client'

import { REFERENCE_TEAMS } from '@/lib/pick-curve'
import { leaguePickValue, type PickRows } from '@/lib/trade-value/pickChart'
import { nextDraftYear, parsePicks, type ParsedPick } from './pickMarketLearner'

/**
 * WHAT A TRADED PICK WAS WORTH ON THE CHART, ON A GIVEN DAY: the price the grade itself would have given it.
 *
 * 🛑 TWO PRICE LISTS FOR ONE PICK (found on the live Trade Center, 2026-12-24). The grade prices a pick from
 * FantasyCalc's own pick rows: a superflex 2027 1st is about 2,900. Everything that LEARNS from trades still priced it
 * on `lib/pick-curve.ts`, where a 1st is 950. Measured, that did two things:
 *
 *   PICKS WERE RAISED TWICE. The pick market learned "a 2nd sells for 2x its price" against the old list, and the grade
 *   applied that 2x to the real one: a 2028 2nd listed at 1,356 graded at 2,712, the same as a 2027 1st. On 807 later
 *   superflex trades, those with a 2028 or 2029 pick missed by 26% of the trade; the plain list price missed by 15%.
 *
 *   PLAYERS TRADED FOR PICKS WERE MISPRICED. A player sold for a 1st was recorded as fetching 950. On 1,904 later
 *   superflex trades the learned player prices made the grade 8-9% WORSE than no learning at all; with the picks priced
 *   here instead, that harm is gone (-0.4%, inside the error bar). The test that approved those prices had used the old
 *   list for the later trades too, so it could not see this.
 *
 * So the pick, posture, need and player learners all price a pick HERE, with the grade's own function
 * (`lib/trade-value/pickChart.ts`), the league's size included. A pick with no price is a trade not used, never a guess.
 */

/** How far back the saved pick rows are read. Captures of them began 2026-09-20. */
const PICK_ROWS_LOOKBACK_DAYS = 400
/** 24 rows a day per book: more than two years of them, so the read stays bounded whatever the window becomes. */
const PICK_ROWS_LIMIT = 20_000
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The list price of `pick` for a trade made on `tradeDate` in a league of `teams`, read off the chart of `on`.
 * Null when the pick was already drafted, or that chart prices no such pick.
 */
export type PickListPrice = (pick: ParsedPick, tradeDate: Date, teams: number | null, on: Date) => number | null

export type PickSnapshotRow = { name: string | null; value: number; capturedAt: Date }

/**
 * A pricer over the saved daily pick rows, or null when there are none. PURE.
 *
 * The chart of a day is the newest capture on or before it, else the oldest there is. What carries across years is how
 * far away the draft is, not its calendar year: a 2025 1st traded in October 2024 was a next-draft 1st, and is read off
 * the row for whichever draft was next when the chart was captured.
 */
export function pickListPricer(rows: readonly PickSnapshotRow[]): PickListPrice | null {
  const byDay = new Map<number, Array<PickRows[number]>>()
  for (const r of rows) {
    const value = Number(r.value)
    if (!r.name || !(value > 0)) continue
    const day = Math.floor(r.capturedAt.getTime() / DAY_MS) * DAY_MS
    const list = byDay.get(day) ?? []
    list.push({ player: { name: r.name, position: 'PICK' }, value } as PickRows[number])
    byDay.set(day, list)
  }
  const days = [...byDay.keys()].sort((a, b) => a - b)
  if (days.length === 0) return null

  const memo = new Map<string, number | null>()
  return (pick, tradeDate, teams, on) => {
    const draftsAway = pick.season - nextDraftYear(tradeDate)
    if (draftsAway < 0) return null
    let day = days[0]!
    for (const d of days) {
      if (d > on.getTime()) break
      day = d
    }
    const size = teams != null && Number.isInteger(teams) && teams >= 2 ? teams : REFERENCE_TEAMS
    const season = nextDraftYear(new Date(day)) + draftsAway
    const key = `${day}|${season}|${pick.round}|${size}`
    const known = memo.get(key)
    if (known !== undefined) return known
    const value = leaguePickValue(byDay.get(day)!, season, pick.round, null, size)
    const price = value != null && value > 0 ? value : null
    memo.set(key, price)
    return price
  }
}

/** What a trade's stored pick column was worth, or null when a pick in it cannot be read or priced. No picks is 0. PURE. */
export function pickColumnWorth(column: unknown, priceOf: (pick: ParsedPick) => number | null): number | null {
  let total = 0
  for (const p of parsePicks(column) ?? [null]) {
    const value = p && priceOf(p)
    if (value == null || !(value > 0)) return null
    total += value
  }
  return total
}

/** The pricer for one dynasty book, from its saved FantasyCalc pick rows. Null when there are none. */
export async function loadPickListPricer(
  prisma: Pick<PrismaClient, 'playerValueSnapshot'>,
  qbFormat: 'ONE_QB' | 'SUPERFLEX',
  now: Date,
): Promise<PickListPrice | null> {
  const rows = await prisma.playerValueSnapshot.findMany({
    where: {
      source: 'FANTASYCALC', format: 'DYNASTY', qbFormat, position: 'PICK',
      capturedAt: { gte: new Date(now.getTime() - PICK_ROWS_LOOKBACK_DAYS * DAY_MS) },
    },
    orderBy: { capturedAt: 'desc' },
    take: PICK_ROWS_LIMIT,
    select: { name: true, value: true, capturedAt: true },
  })
  return pickListPricer(rows.map((r) => ({ name: r.name, value: Number(r.value), capturedAt: new Date(r.capturedAt) })))
}
