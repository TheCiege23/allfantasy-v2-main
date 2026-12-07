import type { ReplayedRule } from './scoringReplayService'
import type { Prisma } from '@prisma/client'

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

type ReplayGame = { week: number; homeRosterId: string; awayRosterId: string | null; homeScore: number; awayScore: number }
type Tally = { earned: number; played: number }
type TeamReplay = { head: Tally; median: Tally; allPlay: Tally }

const ratio = ({ earned, played }: Tally) => played ? earned / played : 0
const result = (score: number, opponent: number) => score === opponent ? .5 : score > opponent ? 1 : 0

export function replayMedianRule(games: readonly ReplayGame[]) {
  const weeks = new Map<number, ReplayGame[]>()
  for (const game of games) {
    if (!Number.isFinite(game.homeScore) || !Number.isFinite(game.awayScore)) continue
    const week = weeks.get(game.week) ?? []
    week.push(game)
    weeks.set(game.week, week)
  }
  const records = new Map<string, TeamReplay>()
  let completeWeeks = 0
  function add(record: Tally, value: number) { record.played += 1; record.earned += value }
  for (const items of weeks.values()) {
    const scores = new Map<string, number>()
    let conflicted = false
    function set(team: string, score: number) {
      if (scores.has(team) && scores.get(team) !== score) conflicted = true
      scores.set(team, score)
    }
    for (const game of items) {
      if (!game.awayRosterId || game.awayRosterId === game.homeRosterId) continue
      set(game.homeRosterId, game.homeScore)
      set(game.awayRosterId, game.awayScore)
    }
    if (conflicted || scores.size < 4) continue
    completeWeeks += 1
    const sorted = [...scores.values()].sort((a, b) => a - b)
    const central = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
    for (const [team, score] of scores) {
      const row = records.get(team) ?? { head: { earned: 0, played: 0 }, median: { earned: 0, played: 0 }, allPlay: { earned: 0, played: 0 } }
      records.set(team, row)
      add(row.median, result(score, central))
      for (const [other, value] of scores) if (other !== team) add(row.allPlay, result(score, value))
    }
    for (const game of items) {
      if (!game.awayRosterId || game.awayRosterId === game.homeRosterId) continue
      add(records.get(game.homeRosterId)!.head, result(game.homeScore, game.awayScore))
      add(records.get(game.awayRosterId)!.head, result(game.awayScore, game.homeScore))
    }
  }
  if (completeWeeks < 3 || records.size < 4) return null
  let before = 0
  let after = 0
  for (const { head, median, allPlay } of records.values()) {
    const benchmark = ratio(allPlay)
    before += Math.abs(ratio(head) - benchmark)
    after += Math.abs(ratio({ earned: head.earned + median.earned, played: head.played + median.played }) - benchmark)
  }
  const points = (n: number) => Math.round(n / records.size * 1000) / 10
  return { weeks: completeWeeks, teams: records.size, headGap: points(before), medianGap: points(after) }
}

export type ParityChoice = 'accept' | 'decline' | 'poll'
export type ParityDecision = {
  id: string
  evidenceSeason: number
  targetSeason: number
  state: 'waiting' | 'poll' | 'declined' | 'applied' | 'expired'
  actorUserId: string
  rule?: ReplayedRule
  poll?: { id: string; closesAt: string; eligible: string[] }
}

export const PARITY_KEY = 'commissionerMedianDecision'
const DECISION_HISTORY = 'commissionerScoringDecisions'
export const PARITY_POLL_SUBTYPE = 'commissioner_rule_poll'

export function readParityDecision(settings: unknown): ParityDecision | null {
  const row = object(object(settings)[PARITY_KEY])
  if (typeof row.id !== 'string' || typeof row.actorUserId !== 'string' || !Number.isInteger(row.evidenceSeason)
    || !Number.isInteger(row.targetSeason) || !['waiting', 'poll', 'declined', 'applied', 'expired'].includes(String(row.state))) return null
  const poll = object(row.poll)
  if (row.state === 'poll' && (typeof poll.id !== 'string' || typeof poll.closesAt !== 'string' || !Number.isFinite(Date.parse(poll.closesAt))
    || !Array.isArray(poll.eligible) || !poll.eligible.every((id) => typeof id === 'string'))) return null
  return row as ParityDecision
}

export function decidedParityIds(settings: unknown) {
  const previous = object(object(settings)[DECISION_HISTORY])
  const latest = readParityDecision(settings)
  const ids = new Set(Object.keys(previous))
  if (latest) ids.add(latest.id)
  return ids
}

export function setParityDecision(settings: unknown, decision: ParityDecision): Prisma.InputJsonObject {
  const source = object(settings)
  const previous = readParityDecision(source)
  const history = { ...object(source[DECISION_HISTORY]) }
  if (previous) history[previous.id] = previous.targetSeason
  history[decision.id] = decision.targetSeason
  // Recent proposals are all that can recur. Keep older rows in the league audit log.
  const relevant = Object.fromEntries(Object.entries(history).filter(([, season]) => Number(season) >= decision.targetSeason - 3))
  return { ...source, [DECISION_HISTORY]: relevant, [PARITY_KEY]: decision } as Prisma.InputJsonObject
}

export function countBindingPoll(metadata: unknown, eligible: readonly string[], voterCount = eligible.length) {
  const raw = object(object(metadata).poll)
  const options = Array.isArray(raw.options) ? raw.options.map(object) : []
  const offered = new Set(eligible)
  const votes = (id: string) => {
    const values = options.find((opt) => opt.id === id)?.votes
    return new Set(Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string' && offered.has(v)) : [])
  }
  const yes = votes('approve')
  const no = votes('keep')
  for (const voter of [...yes]) if (no.delete(voter)) yes.delete(voter)
  const minimum = Math.max(2, Math.ceil(voterCount / 2))
  return { yes: yes.size, no: no.size, minimum, passed: yes.size > no.size && yes.size + no.size >= minimum }
}
