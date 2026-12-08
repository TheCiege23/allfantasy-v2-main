import 'server-only'

import { prisma } from '@/lib/prisma'

import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { isRosterAbsence, isRuledOut } from '@/lib/core-app/injuryStatus'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { assertWaiverClaimEligibility } from '@/lib/waiver-wire/transaction-eligibility'
import { createLeagueTradeGrader, gradeDeal } from './leagueTradeGrader'
import { gradePlayerFromRoster } from './tradeGradeInputs'
import { playerIdSpaceFor } from './tradePlayers'
import type { GradeInputs } from './tradeGradeInputs'
import { fillLineup } from './rosterImpact'
import { bestTradeWaiver, shortlistTradeOptions, tradeOptionsSchema, type TradeOptions } from './tradeAlternatives'
import type { TradeAdviceLineup } from './tradeAdvice'
import type { TradeGradeView } from './tradeGrade'

type Search = Parameters<typeof shortlistTradeOptions>[0]
type Player = Search['mine']['players'][number]

export async function loadTradeOptions(args: Omit<Search, 'injured'> & {
  leagueId: string; platform: string; sport: string; season: number; unit: string; period: string;
  allMyPlayers: Player[]; nativeInjuries: TradeOptions['injuries']; injuryOnly: boolean; injuredPlayerName?: string;
  opponentId?: string; offeredGetIds: ReadonlySet<string>; offerLineup: TradeAdviceLineup | null; offerGrade: TradeGradeView;
  unavailableReason?: string | null; waiverPlayers?: Player[]; rosterSpace?: boolean;
  compareRoto?: (teamId: string, giveId: string, getId: string) => Promise<{ yours: number; theirs: number } | null>;
  offerRotoDelta?: number;
  checkCap?: (teamId: string, give: GradeInputs['assets'], get: GradeInputs['assets']) => Promise<boolean>;
}): Promise<TradeOptions> {
  const result: TradeOptions = {
    goal: args.goal, unit: args.unit, period: args.period, note: args.unavailableReason ?? null,
    injuries: [], alternatives: [], waiver: null,
  }
  if (result.note) return result

  // Injury facts are used for both sides, so a player ruled out by the feed never appears as help.
  const pool = [...new Map([...args.allMyPlayers, ...args.teams.flatMap((team) => team.players), ...(args.waiverPlayers ?? [])]
    .map((player) => [player.id, player])).values()]
  const injuryById = await resolveCurrentInjuryDesignations({ sport: args.sport,
    players: pool.map((p) => ({ key: p.id, name: p.name, position: p.position })) }).catch(() => new Map())
  const unavailable = new Map(args.nativeInjuries.map((p) => [p.id, p.status]))
  for (const [id, row] of injuryById) {
    if (isRosterAbsence(row.status) || isRuledOut(row.status) || /doubtful/i.test(row.status)) unavailable.set(id, row.status)
  }
  result.injuries = args.allMyPlayers.flatMap(({ id, name, position }) => {
    const status = unavailable.get(id)
    return status ? [{ id, name, position, status }] : []
  })
  const targets = args.injuredPlayerName ? result.injuries.filter((p) =>
    normalizeMatchName(p.name) === normalizeMatchName(args.injuredPlayerName)) : result.injuries
  if (args.injuryOnly && (!targets.length || (args.injuredPlayerName && targets.length !== 1))) {
    result.note = args.injuredPlayerName ? 'A current absence could not be verified for that player on your roster.'
      : 'No current injury or absence could be verified on this roster.'
    return result
  }

  const shortlist = shortlistTradeOptions({ ...args, injured: result.injuries,
    focusPositions: args.injuryOnly ? targets.map((p) => p.position).filter(Boolean) : args.focusPositions,
    focusOnSelected: Boolean(args.injuredPlayerName),
    teams: args.teams.map((team) => ({ ...team, players: team.players.filter((player) => !unavailable.has(player.id)) })) })
  const selected = shortlist.filter(({ give, get, team }) =>
    !(args.offeredGiveIds.size === 1 && args.offeredGetIds.size === 1 && team.id === args.opponentId &&
      args.offeredGiveIds.has(give.id) && args.offeredGetIds.has(get.id)))
  const onePerTeam = selected.filter(({ team }, index) => selected.findIndex((pair) => pair.team.id === team.id) === index)
  const candidates = [...new Set([...onePerTeam.slice(0, 8), ...selected.slice(0, 6)])]
  const waiver = args.goal === 'rebuild' || args.checkCap || args.compareRoto ? null : bestTradeWaiver({
    mine: args.mine.players.filter((p) => !unavailable.has(p.id)), available: (args.waiverPlayers ?? []).filter((p) => !unavailable.has(p.id)),
    slots: args.slots, eligibility: args.eligibility, hasSpace: Boolean(args.rosterSpace),
    droppableIds: new Set(args.mine.players.filter((p) => !p.young).map((p) => p.id)),
    focusPositions: args.injuryOnly ? targets.map((p) => p.position).filter(Boolean) : undefined,
  })
  const waiverCheck = waiver ? assertWaiverClaimEligibility({ leagueId: args.leagueId, rosterId: args.mine.id,
    addPlayerId: waiver.player.id, dropPlayerId: waiver.drop?.id }).then(() => waiver, () => null) : null
  const pickInventory = args.goal === 'rebuild' ? await prisma.futureDraftPick.findMany({
    where: { leagueId: args.leagueId, currentOwnerId: { in: args.teams.map((team) => team.id) }, status: 'active', pickSeason: { gte: args.season } },
    select: { id: true, currentOwnerId: true, originalRosterId: true, pickSeason: true, round: true },
    orderBy: [{ pickSeason: 'asc' }, { round: 'asc' }], take: 48,
  }).catch(() => []) : []
  const grader = candidates.length || pickInventory.length ? await createLeagueTradeGrader({ leagueId: args.leagueId }).catch(() => null) : null
  const space = playerIdSpaceFor({ platform: args.platform, sport: args.sport })
  const asset = (player: Player) => gradePlayerFromRoster({ id: player.id, name: player.name, position: player.position, space })
  const offerPct = args.offerGrade.graded ? args.offerGrade.market?.percentDiff ?? args.offerGrade.percentDiff : null
  const price = async (teamId: string, give: GradeInputs['assets'], get: GradeInputs['assets']) => {
    const grade = await gradeDeal(grader, { give: { assets: give, unpriceable: [] }, get: { assets: get, unpriceable: [] }, viewerSide: false }).catch(() => null)
    if (!grade?.graded || grade.leagueType?.source === 'assumed' || grade.lines.some((line) => line.leagueValue == null)) return null
    const leagueValuePct = grade.market?.percentDiff ?? grade.percentDiff
    if (!Number.isFinite(leagueValuePct) || Math.abs(leagueValuePct) > 18 || leagueValuePct < -10) return null
    if (args.checkCap && !await args.checkCap(teamId, give, get).catch(() => false)) return null
    return { giveValue: grade.giveValue, getValue: grade.getValue, leagueValuePct }
  }

  const priced = await Promise.all((args.compareRoto ? candidates.slice(0, 4) : candidates).map(async (pair) => {
    const values = await price(pair.team.id, [asset(pair.give)], [asset(pair.get)])
    if (!values) return null
    const roto = args.compareRoto ? await args.compareRoto(pair.team.id, pair.give.id, pair.get.id).catch(() => null) : null
    if (args.compareRoto && (!roto || args.goal !== 'rebuild' && roto.yours <= 0)) return null
    const betterRoto = roto && args.offerRotoDelta != null && roto.yours > args.offerRotoDelta && offerPct != null &&
      values.leagueValuePct >= offerPct && args.offeredGiveIds.size === 1 && args.offeredGiveIds.has(pair.give.id)
    const betterThanOffer = Boolean(betterRoto) || !args.compareRoto && !args.checkCap && args.goal !== 'rebuild' && !result.injuries.length &&
      args.offerLineup != null && !args.offerLineup.missingProjectionCount &&
      args.offeredGiveIds.size === 1 && args.offeredGiveIds.has(pair.give.id) &&
      offerPct != null && pair.lineupGain > args.offerLineup.delta && values.leagueValuePct >= offerPct &&
      !args.mine.players.some((p) => p.projectedPoints == null) &&
      !pair.team.players.some((p) => p.projectedPoints == null)
    const reasons = [
      args.checkCap ? 'Both teams clear the salary cap and floor through the scheduled contract years.' : null,
      pair.openingFilled ? 'Fills an open starting position on your team.' : null,
      pair.partnerGain > 0 ? 'The other team also improves its projected starting lineup.'
        : pair.partnerGain === 0 ? 'The other team retains its projected starter production.' : null,
      args.goal === 'rebuild' ? 'Adds a player with a verified early-career profile.' : null,
      pair.team.rebuilding && pair.give.young ? 'Your outgoing player gives that team an early-career asset after playoff elimination.' : null,
    ].filter((reason): reason is string => Boolean(reason))
    return { team: pair.team.name, teamId: pair.team.id, give: pair.give, get: pair.get, lineupGain: pair.lineupGain,
      partnerGain: pair.partnerGain, openingFilled: pair.openingFilled, starters: pair.starters, ...(roto ? { roto } : {}),
      ...values, betterThanOffer, reasons }
  }))
  const pickOffers = await Promise.all(pickInventory.filter((pick, index) => pickInventory.findIndex((p) =>
    p.currentOwnerId === pick.currentOwnerId) === index).slice(0, 8).map(async (pick): Promise<TradeOptions['alternatives'][number] | null> => {
    const team = args.teams.find((row) => row.id === pick.currentOwnerId)
    if (!team) return null
    const outbound = args.mine.players.filter((p) => !p.young && !unavailable.has(p.id) && p.projectedPoints != null)
      .sort((a, b) => Number(args.offeredGiveIds.has(b.id)) - Number(args.offeredGiveIds.has(a.id)) || b.projectedPoints! - a.projectedPoints!).slice(0, 3)
    const eligible = (players: Player[]) => fillLineup(players, args.slots, args.eligibility)
    const other = team.players.filter((p) => !unavailable.has(p.id))
    const mine = args.mine.players.filter((p) => !unavailable.has(p.id))
    const beforeMine = eligible(mine)
    const beforeOther = eligible(other)
    for (const give of outbound) {
      const values = await price(team.id, [asset(give)], [{ kind: 'pick', year: pick.pickSeason, round: pick.round, originalRosterId: pick.originalRosterId }])
      if (!values) continue
      const afterMine = eligible(mine.filter((p) => p.id !== give.id))
      const afterOther = eligible([...other, give])
      return { team: team.name, teamId: team.id, give, get: { id: pick.id, name: `${pick.pickSeason} Round ${pick.round} pick`, position: 'Pick' },
        pick: { year: pick.pickSeason, round: pick.round }, lineupGain: Math.round((afterMine.points - beforeMine.points) * 100) / 100,
        partnerGain: Math.round((afterOther.points - beforeOther.points) * 100) / 100, openingFilled: false, ...values, betterThanOffer: false,
        reasons: ['The pick is active in the other team’s saved draft inventory.',
          ...(args.checkCap ? ['Both teams clear the salary cap and floor through the scheduled contract years.'] : [])] }
    }
    return null
  }))
  const ranked = [...priced, ...pickOffers].filter((pair): pair is NonNullable<typeof pair> => pair != null)
    .sort((a, b) => Number(b.betterThanOffer) - Number(a.betterThanOffer) || (args.goal === 'rebuild' ? b.leagueValuePct - a.leagueValuePct : 0))
  result.alternatives = ranked.filter((pair, index) => ranked.findIndex((p) => p.teamId === pair.teamId) === index).slice(0, 4)
  result.waiver = await waiverCheck
  if (result.waiver && result.waiver.lineupGain > (args.offerLineup?.delta ?? Number.POSITIVE_INFINITY) && !result.injuries.length) {
    result.note = 'The waiver option adds more projected starter production than this offer while you keep your trade assets.'
  }
  if (!result.alternatives.length && !result.waiver) result.note = args.checkCap
    ? 'No priceable trade in this search cleared both teams’ cap rules.' : args.compareRoto
    ? 'No reviewed alternative cleared the league-value and projected roto standings checks.' : args.goal === 'rebuild'
    ? 'No priceable prospect or pick deal cleared this search.'
    : 'No one-for-one upgrade cleared the lineup and value checks in this search.'
  return tradeOptionsSchema.parse(result)
}
