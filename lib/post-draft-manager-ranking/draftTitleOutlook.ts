import type { DraftPickSnapshot, SlotOrderEntry, KeeperSessionSnapshot, AuctionSessionSnapshot } from '@/lib/live-draft-engine/types'
import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'
import { canPlaceAuctionBid } from '@/lib/mock-draft/draft-engine'
import { simulateSeason, standardByes, type SimGame } from '@/lib/core-app/outlookSim'
import { scoreToLetterGrade } from './gradeMapper'

export interface TitleRules {
  playoffTeams: number | null
  thirdRoundReversal?: boolean
  reversalRound?: number | null
  leagueType?: string | null
  variant?: string | null
  pool?: string | null
  keeper?: KeeperSessionSnapshot
  auction?: AuctionSessionSnapshot
  specialty?: boolean
}

export type TitleEstimate = {
  rosterId: string
  odds: number
  baseline: number
  change: number
  grade: string
  matched: number
  picks: number
}

export type DraftTitleOutlook =
  | { available: false; reason: string }
  | { available: true; estimates: TitleEstimate[]; playoffTeams: number; samples: number;
      confidence: 'limited' | 'moderate'; baseline: 'equal' | 'adp' }

interface Board {
  teamCount: number
  rounds: number
  draftType: string
  status: string
  slotOrder: SlotOrderEntry[]
  picks: DraftPickSnapshot[]
  titleRules?: TitleRules
}

const samples = 4096
const unavailable = (reason: string): DraftTitleOutlook => ({ available: false, reason })

// Every opponent once. An odd field rotates one bye. Never mutate the real seat order.
function schedule(ids: string[]): SimGame[] {
  const seats = [...ids]
  if (seats.length % 2) seats.push('')
  const games: SimGame[] = []
  for (let week = 1; week < seats.length; week++) {
    for (let i = 0; i < seats.length / 2; i++) {
      const a = seats[i]!, b = seats[seats.length - 1 - i]!
      if (a && b) games.push({ week, a, b })
    }
    seats.splice(1, 0, seats.pop()!)
  }
  return games
}

// A draft-day scenario, never a live Season Outlook or an empirical forecast.
// Rank discounts are flatter later in the draft. No current ADP, results or
// post-draft moves can enter either arm of the comparison.
export function draftTitleOutlook(board: Board): DraftTitleOutlook {
  const { teamCount: count, rounds, titleRules: rules, picks } = board
  const field = rules?.playoffTeams
  const normal = (x?: string | null) => (x ?? '').trim().toLowerCase()
  if (!rules || rules.specialty || !['', 'redraft', 'standard', 'dynasty', 'keeper'].includes(normal(rules.leagueType)) ||
      !['', 'redraft', 'standard', 'dynasty', 'keeper'].includes(normal(rules.variant)) ||
      !['', 'startup', 'standard', 'redraft', 'keeper'].includes(normal(rules.pool)) ||
      !['snake', 'linear', 'auction'].includes(board.draftType)) {
    return unavailable('Title estimates need a full player pool and a standard playoff bracket.')
  }
  if (!field || !Number.isInteger(field) || field < 2 || field > count || count < 2 || count > 32) {
    return unavailable('Title estimates need a known playoff field in a league of 2 to 32 teams.')
  }
  const ids = [...board.slotOrder].sort((a, b) => a.slot - b.slot).map(s => s.rosterId)
  const complete = 'Title estimates need a complete board with every roster and keeper accounted for.'
  if (board.status !== 'completed' || !Number.isInteger(rounds) || rounds < 2 || rounds > 100 ||
      ids.length !== count || board.slotOrder.some(s => !Number.isInteger(s.slot) || s.slot < 1 || s.slot > count) ||
      new Set(board.slotOrder.map(s => s.slot)).size !== count || ids.some(id => !id) || new Set(ids).size !== count ||
      picks.length !== rounds * count || new Set(picks.map(p => p.overall)).size !== picks.length) return unavailable(complete)
  const auction = board.draftType === 'auction'
  const byOverall = new Map(picks.map(p => [p.overall, p]))
  const locks = rules.keeper?.locks ?? []
  const selections = rules.keeper?.selections ?? []
  if ((auction && locks.length > 0) || selections.length !== locks.length ||
      selections.some(s => !locks.some(l => l.rosterId === s.rosterId && l.round === s.roundCost &&
        (s.playerId ? s.playerId === l.playerId : s.playerName === l.playerName))) ||
      locks.some(lock => {
        const p = byOverall.get(lock.overall)
        return !p || p.round !== lock.round || p.slot !== lock.slot || p.rosterId !== lock.rosterId || (lock.playerId ? p.playerId !== lock.playerId : p.playerName !== lock.playerName)
      })) return unavailable(complete)
  const teams = ids.map(() => ({ total: 0, matched: 0, cost: 0, strength: 0, reference: 0 }))
  const players = new Set<string>()
  const ordered = [...picks].sort((a, b) => a.overall - b.overall)
  const known = (p: DraftPickSnapshot) => typeof p.adpAtPick === 'number' && Number.isFinite(p.adpAtPick) && p.adpAtPick > 0
  const reserved = new Set(locks.map(lock => lock.overall))
  if (reserved.size !== locks.length) return unavailable(complete)
  const ranks = ordered.filter(p => known(p) && !reserved.has(p.overall)).map(p => p.adpAtPick!).sort((a,b) => a - b)
  const weight = (rank: number) => 1 / Math.sqrt(1 + rank / count)
  let next = 0
  for (const [index, pick] of ordered.entries()) {
    const team = teams[ids.indexOf(pick.rosterId)]
    const player = pick.playerId || [pick.playerName.trim().toLowerCase(), pick.position, pick.team].join('|')
    if (!team || pick.overall !== index + 1 || pick.pickEditorEmpty || !pick.playerName.trim() ||
        (pick.assetType && pick.assetType.toLowerCase() !== 'player') || players.has(player)) return unavailable(complete)
    if (!auction && (pick.round !== Math.floor(index / count) + 1 ||
        pick.slot !== getSlotInRoundForOverall({
          overall: pick.overall, teamCount: count, draftType: board.draftType === 'snake' ? 'snake' : 'linear',
          thirdRoundReversal: rules.thirdRoundReversal ?? false, reversalRound: rules.reversalRound ?? null,
        }))) return unavailable(complete)
    if (!known(pick) && !auction && pick.round === 1) {
      return unavailable('Title estimates need draft-day ADP for every first-round pick.')
    }
    players.add(player)
    team.total++
    if (auction) {
      if (!rules.auction || !Number.isFinite(rules.auction.budgetPerTeam) || !Number.isFinite(pick.amount) ||
          pick.amount == null || pick.amount <= 0 || rules.auction.keeperSpots?.[pick.rosterId]) return unavailable(complete)
      if (!Number.isSafeInteger(pick.amount) || !canPlaceAuctionBid({
        budget: rules.auction.budgetPerTeam - team.cost, bid: pick.amount, rosterSlotsRemaining: rounds - team.total + 1,
      })) return unavailable('Check auction prices and budgets before estimating title odds.')
      team.cost += pick.amount
    }
    if (known(pick)) {
      team.matched++
      team.strength += weight(pick.adpAtPick!)
      team.reference += weight(reserved.has(pick.overall) ? pick.adpAtPick! : ranks[next++]!)
    } else {
      // An unknown selection earns no edge. Auction order conveys no price.
      const neutral = weight(auction ? (picks.length + 1) / 2 : pick.overall)
      team.strength += neutral
      team.reference += neutral
    }
  }
  if (teams.some(t => t.total !== rounds)) return unavailable(complete)
  const coverage = Math.min(...teams.map(t => t.matched / t.total))
  if (coverage < 0.8) return unavailable('Each team needs draft-day ADP for at least 80% of its picks. Current rankings are excluded.')
  const keys = ids.map((_, i) => 'team-' + i)
  const remaining = schedule(keys)
  const mean = teams.reduce((s, t) => s + t.strength, 0) / count
  const run = (strengths: number[]) => {
    const tally = simulateSeason({
      teams: keys.map((rosterId, i) => ({
        rosterId, wins: 0, losses: 0, pointsFor: 0,
        profile: { mu: 100 * strengths[i]! / mean, sigma: 20, n: rounds },
      })),
      remaining, playoffTeams: field, byeTeams: standardByes(field),
    }, { iterations: samples, seed: 0xd3af })
    // Identical strengths must not receive different grades from sampling noise.
    return strengths.map(value => {
      const peers = keys.filter((_, i) => strengths[i] === value)
      return 100 * peers.reduce((n, key) => n + tally.counts[key]!.title, 0) / (samples * peers.length)
    })
  }
  const actual = run(teams.map(t => t.strength))
  const baseline = auction ? teams.map(() => 100 / count) : run(teams.map(t => t.reference))
  const estimates = ids.map((rosterId, i) => {
    const odds = actual[i]!, before = baseline[i]!
    // One full equal-share improvement is worth two 12-point grade bands.
    const change = odds - before
    const grade = scoreToLetterGrade(Math.max(0, Math.min(100, 66 + 24 * change * count / 100)))
    return { rosterId, odds, baseline: before, change, grade, matched: teams[i]!.matched, picks: rounds }
  })
  return { available: true, estimates, playoffTeams: field, samples, baseline: auction ? 'equal' : 'adp',
    confidence: coverage === 1 ? 'moderate' : 'limited' }
}
