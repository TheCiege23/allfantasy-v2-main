import type { PrismaClient } from '@prisma/client'

import { leftOutRulesNote } from '@/lib/core-app/leftOutRulesNote'
import { findMyRoster } from '@/lib/core-app/myRoster'
import { canFillSlotForSport, isStartableInSport } from '@/lib/core-app/sportSlotEligibility'
import { startingSeats } from '@/lib/core-app/slotEligibility'
import { extractScoringSettings } from '@/lib/projections/leagueScoring'

import {
  allRosterIds,
  leagueIdColumn,
  leagueIdOf,
  loadIdentityForKeys,
  loadSeasonRatePool,
  loadSeasonRateRows,
  newestSeasonRateSeason,
  priceSeasonRate,
  resolveRosterIdsToKeys,
  rosteredUnderUnknownId,
  SEASON_RATE_ID_FLOOR,
} from './seasonRatePool'
import { bestLineup, type Scored, type WaiverBoard, type WaiverBoardState, type WaiverCandidate } from './waiverBoard'
import { noSeasonProjectionsReason, waiverBasisSentence, waiverSportLabel, type WaiverSportPlan } from './waiverSportBasis'
import { boardPerGame, boardRateRows, boardSample, loadLeagueValueBoard, type LeagueValueBoard } from '@/lib/sport-values/leagueValueBoard'

/**
 * The one-league "Worth adding" board for the sports priced on a SEASON RATE — NBA, NCAAB, NHL,
 * MLB and NCAAF. `loadWaiverBoard` hands over here for any league whose sport is not the NFL; the
 * NFL path there is untouched.
 *
 * Same question, same answer shape: solve your best lineup, solve it again with the candidate, and
 * the difference is what he is worth to you — marginal, so flex handling falls out without a rule.
 * What differs is only where the numbers come from, and every board says which:
 *
 *   - the value is a PER-GAME rate from AllFantasy's season projection (`AFProjectionSnapshot`,
 *     season-baseline rows), not a weekly projection — no such row exists outside the NFL;
 *   - college football is re-scored under the league's own `scoring_settings`; the category sports
 *     use AllFantasy's default scoring (see waiverSportBasis.ts for why a league re-score would be
 *     partial there, which is worse than a stated default);
 *   - ids are hopped through the league's own identity column and never read as Sleeper ids.
 *
 * 🛑 A SPORT ON A LEAGUE VALUE BOARD (NBA first, 2026-11-16) IS PRICED ON THAT BOARD INSTEAD: the trade
 * grade's board, scored under THIS league's points or categories (lib/sport-values/leagueValueBoard.ts).
 * So the Waivers board, the FAAB plan, the player card and the Trade Center read one number per player.
 * A free agent whose projection rests on too few games is not offered (the grade's sample bar), and
 * every add shows the games behind it. When the board cannot be built here, the default basis below
 * prices the wire as before and a note says why.
 */

/** How many projected players to consider. Well past the depth of any real wire. */
export const SEASON_RATE_POOL = 600

const empty = (
  state: WaiverBoardState,
  plan: WaiverSportPlan,
  notes: string[] = [],
  season: number | null = null,
): WaiverBoard => ({
  state,
  season: season != null ? String(season) : null,
  week: null,
  currentLineupPoints: null,
  candidates: [],
  notes,
  sport: plan.sport,
  ...(plan.kind === 'per_game' ? { basis: plan.basis } : {}),
})

export async function loadSeasonRateWaiverBoard(args: {
  prisma: PrismaClient
  league: { id: string; settings: unknown; platform: string | null }
  plan: WaiverSportPlan
  userId: string
  limit: number
  /** The league's value board. Injectable for tests; defaults to `loadLeagueValueBoard`. */
  valueBoard?: (leagueId: string) => Promise<LeagueValueBoard>
}): Promise<WaiverBoard> {
  const { prisma, league, userId, limit } = args
  const label = waiverSportLabel(args.plan.sport)

  if (args.plan.kind !== 'per_game') {
    return empty('no_producer', args.plan, args.plan.kind === 'none' ? [args.plan.reason] : [])
  }
  const sport = args.plan.sport

  /* The league's own value board, for a sport valued on one. Not a board sport: nothing is read. */
  const valueBoard = await (args.valueBoard ?? loadLeagueValueBoard)(league.id).catch((): LeagueValueBoard => ({ kind: 'not_board_sport' }))
  if (args.plan.basis === 'league_value_board' && valueBoard.kind !== 'ok') {
    const reason = valueBoard.kind === 'unavailable' ? valueBoard.reason : noSeasonProjectionsReason(sport)
    return empty('no_projections', args.plan, [reason])
  }
  const onBoard = valueBoard.kind === 'ok' ? valueBoard : null
  const basis: Extract<WaiverSportPlan, { kind: 'per_game' }>['basis'] = onBoard ? 'league_value_board' : args.plan.basis
  const plan: WaiverSportPlan = { sport, kind: 'per_game', basis }
  const boardNote =
    valueBoard.kind === 'unavailable'
      ? `This league's own ${label} value board is not available (${valueBoard.reason.replace(/[.]\s*$/, '')}), so the wire is priced on the basis below instead.`
      : null

  const scoring = extractScoringSettings(league.settings)
  if (!onBoard && basis === 'season_per_game_league' && !scoring) return empty('no_scoring_settings', plan)

  const slots = startingSeats(league.settings, sport)
  if (!slots || slots.length === 0) return empty('no_slots', plan)

  const mine = await findMyRoster(prisma, league.id, userId)
  if (!mine.found) return empty(mine.reason === 'no_team_claimed' ? 'no_team_claimed' : 'no_roster', plan)
  const myIds = allRosterIds(mine.playerData)
  if (myIds.length === 0) return empty('no_roster', plan)

  const column = leagueIdColumn(league.platform, sport)
  const unreadable = `This league's ${label} player ids can't be matched to our projections yet, so free agents cannot be told apart from rostered players.`
  if (!column) return empty('ids_unreadable', plan, [unreadable])

  const season = onBoard?.ctx.window.season ?? await newestSeasonRateSeason(prisma, sport)
  if (season == null) return empty('no_projections', plan, [noSeasonProjectionsReason(sport)])

  const myKeys = await resolveRosterIdsToKeys(prisma, sport, column, myIds)
  for (const id of myIds) {
    const key = onBoard?.ctx.rosterIndex?.get(id)?.id
    if (key) myKeys.set(id, key)
  }
  if (myKeys.size / myIds.length < SEASON_RATE_ID_FLOOR) return empty('ids_unreadable', plan, [unreadable], season)

  /* Everyone rostered anywhere in the league, in the LEAGUE's id space — the only space a roster speaks. */
  const allRosters = await prisma.roster
    .findMany({ where: { leagueId: league.id }, select: { playerData: true } })
    .catch(() => [] as Array<{ playerData: unknown }>)
  const taken = new Set<string>(myIds)
  for (const r of allRosters) for (const id of allRosterIds(r.playerData)) taken.add(id)
  const heldByName = rosteredUnderUnknownId(column, [mine.playerData, ...allRosters.map((r) => r.playerData)])

  const boardRows = onBoard ? boardRateRows(onBoard) : null
  const [pool, rosterRows] = boardRows ? [boardRows, new Map(boardRows.map(r => [r.key, r]))] as const : await Promise.all([
    loadSeasonRatePool(prisma, sport, season, SEASON_RATE_POOL),
    loadSeasonRateRows(prisma, sport, season, [...myKeys.values()]),
  ])
  const identity = await loadIdentityForKeys(prisma, sport, pool.map((r) => r.key))

  const fits = (slot: string, position: string | null) => canFillSlotForSport(sport, slot, position)

  /* One pricing path for both sides of the comparison: the board, or the season rate — never a mix. */
  const priceOf = (key: string, row: { perGame: number; components?: unknown } | undefined, use: 'wire' | 'roster'): number | null =>
    onBoard ? boardPerGame(onBoard, key, use) : row ? priceSeasonRate(row as never, basis, scoring, sport) : null
  /*
   * On a board, the board's position: it files a baseball pitcher SP or RP by his innings per outing and an
   * outfielder as OF, where the projection files every pitcher `P` — which would let a reliever fill a
   * starter's slot. Off a board, the projection's position, as before.
   */
  const positionOf = (key: string, filed: string | null) => onBoard?.byId.get(key)?.position ?? filed
  const sampleOf = (key: string) => {
    const p = onBoard?.byId.get(key)
    return p ? boardSample(p) : null
  }

  const roster: Scored[] = []
  for (const key of new Set(myKeys.values())) {
    const row = rosterRows.get(key)
    if (!row) continue
    const pts = priceOf(key, row, 'roster')
    if (pts == null) continue
    roster.push({ sleeperId: key, name: row.name, position: positionOf(key, row.position), team: null, points: Math.round(pts * 100) / 100 })
  }
  if (roster.length === 0) {
    return empty('no_projections', plan, [`None of your rostered players has a ${label} season projection we can price here.`], season)
  }

  const myKeySet = new Set(myKeys.values())
  let unprovable = 0
  let ineligible = 0
  const candidatesPool: Scored[] = []
  for (const row of pool) {
    if (myKeySet.has(row.key)) continue
    const leagueId = onBoard?.byId.get(row.key)?.rosterAlias ?? leagueIdOf(identity.get(row.key), column)
    if (!leagueId) {
      // Cannot be looked for on this league's rosters, so cannot be called a free agent.
      unprovable++
      continue
    }
    if (taken.has(leagueId) || heldByName(row.name)) continue
    if (!isStartableInSport(sport, slots, positionOf(row.key, row.position))) {
      ineligible++
      continue
    }
    const pts = priceOf(row.key, row, 'wire')
    if (pts == null) continue
    candidatesPool.push({
      sleeperId: row.key,
      name: row.name,
      position: positionOf(row.key, row.position),
      team: identity.get(row.key)?.team ?? null,
      points: Math.round(pts * 100) / 100,
    })
  }

  const base = bestLineup(roster, slots, fits)
  const candidates: WaiverCandidate[] = []
  for (const cand of candidatesPool) {
    const withCand = bestLineup([...roster, cand], slots, fits)
    const gain = Math.round((withCand.total - base.total) * 100) / 100
    if (gain <= 0) continue
    const dropped = roster.find((p) => base.used.has(p.sleeperId) && !withCand.used.has(p.sleeperId))
    candidates.push({
      // 🛑 Not a Sleeper id and never labelled one: the projection key rides in `playerKey`.
      sleeperId: null,
      playerKey: cand.sleeperId,
      name: cand.name,
      position: cand.position,
      team: cand.team,
      projectedPoints: cand.points,
      gain,
      displaces: dropped
        ? { sleeperId: null, playerKey: dropped.sleeperId, name: dropped.name, projectedPoints: dropped.points }
        : null,
      basis: 'season_rate',
      ...(sampleOf(cand.sleeperId) ? { sample: sampleOf(cand.sleeperId)! } : {}),
    })
  }
  candidates.sort((a, b) => b.gain - a.gain)

  const notes: string[] = [
    `Ranked by how much each adds to your best starting lineup per game, not by raw projection — ` +
      `a big name who would not crack your lineup is worth nothing here.`,
    ...(boardNote ? [boardNote] : []),
    waiverBasisSentence(basis, sport, onBoard ? { categoryList: onBoard.ctx.valueKind === 'categories' ? (onBoard.ctx.categoryList ?? 'as configured') : null } : null),
  ]
  const leftOut = leftOutRulesNote(onBoard?.ctx.rulesLeftOut)
  if (leftOut) notes.push(leftOut)
  if (onBoard?.ctx.window.baselineSeasonLabel) {
    notes.push(`Values still lean on the ${onBoard.ctx.window.baselineSeasonLabel} season while this one has few games; each add shows what its value rests on.`)
  }
  if (candidates.length > limit) {
    notes.push(`${candidates.length} free agents would improve your lineup; showing the top ${limit}.`)
  }
  if (unprovable > 0) {
    notes.push(
      `${unprovable} projected ${label} players could not be matched to this league's player ids, so we cannot tell ` +
        `whether they are free agents and they are not shown.`,
    )
  }
  if (ineligible > 0) {
    notes.push(`${ineligible} other projected players were skipped because no slot in this league can hold them.`)
  }

  return {
    state: 'ok',
    season: String(season),
    week: null,
    currentLineupPoints: base.total,
    candidates: candidates.slice(0, limit),
    notes,
    sport,
    basis,
  }
}

