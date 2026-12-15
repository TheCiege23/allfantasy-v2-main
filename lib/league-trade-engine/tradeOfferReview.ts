import 'server-only'
import type { League, Roster } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { nflScoringDifferences } from '@/lib/core/forecast/scoringDifferences'
import { narrowScoringSettings } from '@/lib/decision-os/world/assemble'
import { leagueWeekBasis, isLeagueWeekRefusal, priceLeagueWeek } from '@/lib/decision-os/trade/leagueWeekPricing'
import { computeRosterImpact } from '@/lib/decision-os/trade/rosterImpact'
import { resolveServerTradeWeek } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { previewTradeContracts, SalaryCapSettlementRefused } from '@/lib/salary-cap/TradeContractSettlement'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { countTowardRosterLimit, leagueRosterLimit, reservePlayerIds, taxiPlayerIds, uncountedPlayerIds } from '@/lib/league/rosterLimit'
import { prepareTradeOffer } from './tradeService'
import { proposalOneGrade } from './serverTradeDecision'
import type { CreateLeagueTradeInput, TradeAssetInput } from './types'

type Side = ReturnType<typeof sideOf>
function sideOf(roster: Roster, league: League, assets: TradeAssetInput[]) {
  const { playerData, id } = roster
  const players = getRosterPlayerIds(playerData)
  const known = Array.isArray(playerData) || Array.isArray((playerData as { players?: unknown } | null)?.players)
  const outgoing = assets.filter(a => a.itemType === 'player' && a.fromRosterId === id).map(a => a.itemReference!)
  const incoming = assets.filter(a => a.itemType === 'player' && a.toRosterId === id).map(a => a.itemReference!)
  const { limit, counts } = leagueRosterLimit(league, 0)
  const excluded = uncountedPlayerIds(playerData, counts)
  const reserves = new Set([...reservePlayerIds(playerData), ...taxiPlayerIds(playerData)])
  const before = known ? countTowardRosterLimit(playerData, counts) : null
  const after = before == null ? null : before - outgoing.filter(p => !excluded.has(p)).length + incoming.length
  return {
    id, players, incoming, outgoing, reserves,
    size: { before, after, limit: limit > 0 ? limit : null,
      drops: after != null && limit > 0 ? Math.max(0, after - limit) : null },
  }
}

type Points = { before: number; after: number; delta: number }
type Reason = 'noPlayers' | 'sport' | 'rules' | 'conflict' | 'week' | 'roster' | 'reserve' | 'missing' | 'slots' | 'drops'
type Lineups = { reason: Reason; points?: never } | { reason: null; points: Points[]; week: number; season: string }

// Compare both optimal lineups with one scoring basis and one set of player prices.
// A missing projection on either side could change which players would start.
async function compareLineups(league: League, sides: Side[]): Promise<Lineups> {
  if (!sides.some(s => s.outgoing.length)) return { reason: 'noPlayers' }
  if (league.sport !== 'NFL') return { reason: 'sport' }
  if (sides.some(s => s.size.before == null || s.size.limit == null)) return { reason: 'roster' }
  if (sides.some(s => s.size.drops)) return { reason: 'drops' }
  if (sides.some(s => s.outgoing.some(p => s.reserves.has(p)))) return { reason: 'reserve' }
  if (nflScoringDifferences(league.settings, league.season).length) return { reason: 'conflict' }
  const slots = league.starters
  if (!Array.isArray(slots) || !slots.length || slots.some(s => typeof s !== 'string' || !s.trim())) return { reason: 'slots' }
  const basis = await leagueWeekBasis({ sport: league.sport, scoringSettings: narrowScoringSettings(league.settings) })
  if (isLeagueWeekRefusal(basis)) return { reason: basis.refuse === 'no_scoring_rules' ? 'rules' : 'week' }
  const period = await resolveServerTradeWeek(league)
  if (!period.inSeason || basis.week.season !== String(league.season) || basis.week.week !== period.week) return { reason: 'week' }
  const active = sides.map(s => s.players.filter(id => !s.reserves.has(id)))
  const ids = active.flat()
  const prices = await priceLeagueWeek(basis, ids, new Map())
  if (ids.some(id => !prices.get(id)?.position || !Number.isFinite(prices.get(id)?.projectedPoints))) return { reason: 'missing' }
  const player = (id: string) => prices.get(id)!
  const points: Points[] = []
  for (const [i, side] of sides.entries()) {
    const impact = computeRosterImpact({ roster: active[i].map(player), slots: slots as string[],
      incoming: side.incoming.map(player), outgoingPlayerIds: side.outgoing })
    const { startingPointsBefore: before, startingPointsAfter: after, startingPointsDelta: delta } = impact
    if (before == null || after == null || delta == null || !impact.startersBefore?.length ||
      ![before, after, delta].every(Number.isFinite)) return { reason: 'slots' }
    points.push({ before, after, delta })
  }
  return { reason: null, points, week: period.week, season: basis.week.season }
}

export async function reviewTradeOffer(input: Pick<CreateLeagueTradeInput,
  'leagueId' | 'proposedByUserId' | 'proposerRosterId' | 'receiverRosterId' | 'assets' | 'parentTradeId'>) {
  const { league, proposer, receiver, offerAssets, held, deadline } = await prepareTradeOffer(input, 'review')
  const sides = [proposer, receiver].map(r => sideOf(r, league, offerAssets))
  const all = sides.flatMap(s => s.players)
  if (new Set(all).size !== all.length || all.some(id => typeof id !== 'string' || id === '[object Object]')) {
    return { issue: 'roster' } as const
  }
  const moves = offerAssets.flatMap(a => a.itemType === 'player' && a.itemReference
    ? [{ fromRosterId: a.fromRosterId, toRosterId: a.toRosterId, playerId: a.itemReference }] : [])
  const terms = offerAssets.some(a => a.metadata?.pickTerms != null)
  const [lineups, cap, grade] = await Promise.all([
    compareLineups(league, sides).catch((): Lineups => ({ reason: 'missing' })),
    previewTradeContracts(prisma, league.id, sides.map(s => s.id), moves)
      .catch(e => e instanceof SalaryCapSettlementRefused ? 'contracts' as const : 'unavailable' as const),
    terms ? null : proposalOneGrade({ leagueId: league.id, proposerRosterId: proposer.id, assets: offerAssets })
      .catch(() => null),
  ])
  // Return only the calculated summaries. No underlying contracts, owner identifiers or raw settings.
  return {
    issue: null, checked: new Date().toISOString(), held, terms, deadlinePassed: deadline.passed,
    lineups, capIssue: typeof cap === 'string' ? cap : null,
    values: grade?.graded && [grade.giveValue, grade.getValue].every(Number.isFinite)
      ? { give: grade.giveValue, get: grade.getValue } : null,
    teams: sides.map(s => {
      const row = Array.isArray(cap) ? cap.find(c => c.rosterId === s.id) : null
      return { size: s.size, cap: row ? { year: row.year, spaceBefore: row.spaceBefore, spaceAfter: row.spaceAfter,
        violation: row.violation, violationYear: row.violationYear } : null }
    }),
  } as const
}

export type TradeOfferReview = Extract<Awaited<ReturnType<typeof reviewTradeOffer>>, { issue: null }>
