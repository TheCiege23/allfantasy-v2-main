import 'server-only'
import type { League, Roster } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { nflScoringDifferences } from '@/lib/core/forecast/scoringDifferences'
import { slotNamesOf } from '@/lib/core-app/slotEligibility'
import { narrowScoringSettings } from '@/lib/decision-os/world/assemble'
import { leagueWeekBasis, isLeagueWeekRefusal, priceLeagueWeek } from '@/lib/decision-os/trade/leagueWeekPricing'
import { computeRosterImpact } from '@/lib/decision-os/trade/rosterImpact'
import { resolveServerTradeWeek } from '@/lib/trade-deadline/tradeDeadlineWindow'
import { previewTradeContracts, SalaryCapSettlementRefused } from '@/lib/salary-cap/TradeContractSettlement'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { countTowardRosterLimit, leagueRosterLimit, reservePlayerIds, taxiPlayerIds, uncountedPlayerIds } from '@/lib/league/rosterLimit'
import { prepareTradeOffer } from './tradeService'
import { offerPicks, pickComparisons, reviewMarket } from './tradeReviewMarket'
import { findCounter, teamFocus } from './tradeReviewGuidance'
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

type Points = { before: number; after: number; delta: number; uncovered: string[]; covered: string[] }
type Reason = 'noPlayers' | 'sport' | 'rules' | 'conflict' | 'week' | 'roster' | 'reserve' | 'missing' | 'slots' | 'drops'
type Lineups = { reason: Reason; points?: never } | { reason: null; points: Points[]; week: number; season: string }

// Compare both optimal lineups with one scoring basis and one set of player prices.
// A missing projection on either side could change which players would start.
type Projection = (sides: Side[]) => Points[] | null
async function compareLineups(league: League, sides: Side[], save: (project: Projection) => void): Promise<Lineups> {
  if (!sides.some(s => s.outgoing.length)) return { reason: 'noPlayers' }
  if (league.sport !== 'NFL') return { reason: 'sport' }
  if (sides.some(s => s.size.before == null || s.size.limit == null)) return { reason: 'roster' }
  if (sides.some(s => s.size.drops)) return { reason: 'drops' }
  if (sides.some(s => s.outgoing.some(p => s.reserves.has(p)))) return { reason: 'reserve' }
  if (nflScoringDifferences(league.settings, league.season).length) return { reason: 'conflict' }
  const stored = league.starters
  if (!Array.isArray(stored) || !stored.length || stored.some(s => typeof s !== 'string' || !s.trim())) return { reason: 'slots' }
  const slots = slotNamesOf(stored, league.sport)
  const basis = await leagueWeekBasis({ sport: league.sport, scoringSettings: narrowScoringSettings(league.settings) })
  if (isLeagueWeekRefusal(basis)) return { reason: basis.refuse === 'no_scoring_rules' ? 'rules' : 'week' }
  const period = await resolveServerTradeWeek(league)
  if (!period.inSeason || basis.week.season !== String(league.season) || basis.week.week !== period.week) return { reason: 'week' }
  const active = sides.map(s => s.players.filter(id => !s.reserves.has(id)))
  const ids = active.flat()
  const prices = await priceLeagueWeek(basis, ids, new Map())
  if (ids.some(id => !prices.get(id)?.position || !Number.isFinite(prices.get(id)?.projectedPoints))) return { reason: 'missing' }
  const player = (id: string) => prices.get(id)!
  const project: Projection = candidates => {
    if (candidates.some(s => s.size.drops || s.outgoing.some(id => s.reserves.has(id)))) return null
    const points: Points[] = []
    for (const [i, side] of candidates.entries()) {
      const impact = computeRosterImpact({ roster: active[i].map(player), slots,
        incoming: side.incoming.map(player), outgoingPlayerIds: side.outgoing })
      const { startingPointsBefore: before, startingPointsAfter: after, startingPointsDelta: delta } = impact
      if (before == null || after == null || delta == null || !impact.startersBefore?.length ||
        ![before, after, delta].every(Number.isFinite)) return null
      const uncovered = impact.depth.filter(d => d.benchBefore > 0 && !d.benchAfter && d.rosteredAfter > 0)
      const covered = impact.depth.filter(d => !d.benchBefore && d.benchAfter > 0 && d.rosteredBefore > 0)
      points.push({ before, after, delta, uncovered: uncovered.map(d => d.position), covered: covered.map(d => d.position) })
    }
    return points
  }
  const points = project(sides)
  if (!points) return { reason: 'slots' }
  save(project)
  return { reason: null, points, week: period.week, season: basis.week.season }
}

function checkCap(leagueId: string, sides: Side[], assets: TradeAssetInput[]) {
  const moves = assets.flatMap(a => a.itemType === 'player' && a.itemReference
    ? [{ fromRosterId: a.fromRosterId, toRosterId: a.toRosterId, playerId: a.itemReference }] : [])
  return previewTradeContracts(prisma, leagueId, sides.map(s => s.id), moves)
    .catch(e => e instanceof SalaryCapSettlementRefused ? 'contracts' as const : 'unavailable' as const)
}

function capClear(cap: Awaited<ReturnType<typeof checkCap>>, sides: Side[]) {
  return cap === null || (Array.isArray(cap) && sides.every(s => cap.some(r => r.rosterId === s.id && r.violation === null)))
}

type Request = Pick<CreateLeagueTradeInput,
  'leagueId' | 'proposedByUserId' | 'proposerRosterId' | 'receiverRosterId' | 'assets' | 'parentTradeId'>

export async function reviewTradeOffer(input: Request) {
  const prepared = await prepareTradeOffer(input, 'review')
  const { league, proposer, receiver, offerAssets, held, deadline } = prepared
  const rosters = [proposer, receiver]
  const sides = rosters.map(r => sideOf(r, league, offerAssets))
  const all = sides.flatMap(s => s.players)
  if (new Set(all).size !== all.length || all.some(id => typeof id !== 'string' || id === '[object Object]')) {
    return { issue: 'roster' } as const
  }
  const picks = offerPicks(prepared)
  const terms = picks.some(p => p.terms != null)
  let project: Projection = () => null
  const [lineups, cap, market, records] = await Promise.all([
    compareLineups(league, sides, fn => { project = fn }).catch((): Lineups => ({ reason: 'missing' })),
    checkCap(league.id, sides, offerAssets),
    terms ? null : reviewMarket(prepared, all).catch(() => null),
    prisma.leagueTeam.findMany({ where: { leagueId: league.id },
      select: { platformUserId: true, claimedByUserId: true, wins: true, losses: true, ties: true },
    }).catch(() => []),
  ])
  const grade = market?.grade
  const pickDetails = await pickComparisons(prepared, picks, market)
  const blocked = held || deadline.passed || !capClear(cap, sides) || sides.some(s => s.size.drops !== 0)
  const status = blocked ? 'rules' : terms ? 'terms' : !market ? 'unpriced'
    : grade?.sideAdvantage === 'even' ? 'even' : picks.length ? 'picks'
    : lineups.reason ? 'lineups' : 'search'
  const counter = status === 'search' && market ? await findCounter({
    market, teams: sides, assets: offerAssets,
    project: assets => project(rosters.map(r => sideOf(r, league, assets))),
    allowed: async assets => {
      // A calculated improvement does not grant permission. Re-read both teams and run the full send checks.
      const fresh = await prepareTradeOffer({ ...input, assets }, 'send')
      if (fresh.held || fresh.deadline.passed || fresh.league.updatedAt?.getTime() !== league.updatedAt?.getTime()) return false
      const current = [fresh.proposer, fresh.receiver]
      if (current.some((r, i) => r.id !== rosters[i].id ||
          JSON.stringify(r.playerData) !== JSON.stringify(rosters[i].playerData))) return false
      const next = current.map(r => sideOf(r, fresh.league, fresh.offerAssets))
      return next.every(s => s.size.drops === 0) && capClear(await checkCap(league.id, next, fresh.offerAssets), next)
    },
  }).catch(() => null) : null
  // No contracts, raw roster IDs or private manager settings are exposed.
  return {
    issue: null, checked: new Date().toISOString(), held, terms, deadlinePassed: deadline.passed,
    lineups, capIssue: typeof cap === 'string' ? cap : null,
    values: grade ? { give: grade.giveValue, get: grade.getValue } : null,
    guidance: { status, even: grade?.sideAdvantage === 'even', counter, picks: pickDetails },
    teams: sides.map((s, i) => {
      const row = Array.isArray(cap) ? cap.find(c => c.rosterId === s.id) : null
      const owner = rosters[i].platformUserId
      const focus = rosters.filter(r => r.platformUserId === owner).length === 1
        ? teamFocus(records, owner, Boolean(league.isDynasty)) : null
      return { size: s.size, focus, cap: row ? { year: row.year, spaceBefore: row.spaceBefore, spaceAfter: row.spaceAfter,
        violation: row.violation, violationYear: row.violationYear } : null }
    }),
  } as const
}

export type TradeOfferReview = Extract<Awaited<ReturnType<typeof reviewTradeOffer>>, { issue: null }>
