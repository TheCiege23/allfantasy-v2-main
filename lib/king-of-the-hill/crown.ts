/**
 * King of the Hill: who wears the crown after a week, and which players a dethroned King loses.
 *
 * One week (or one playoff round) in, one decision out. The caller hands over the scores as the league
 * recorded them: the King's score already holds his bonus, so "the King scored 10 more" is decided by
 * the scoring engine and never a second time here.
 *
 * TIES GO TO THE KING. A challenger has to beat him: a tied matchup, or a tie for the week's top score,
 * leaves the crown where it is. A tie between two challengers for a vacant crown is settled by the
 * season so far (points scored, then wins) and then by roster id, so the same week always crowns the
 * same team.
 *
 * Pure.
 */
import type { KothCrownMode } from './rules'

export type KothWeekTeam = {
  rosterId: string
  /** The team's score for the week as recorded: the King's includes his bonus. */
  score: number
  /** His head-to-head opponent. Null on a bye. */
  opponentRosterId: string | null
  opponentScore: number | null
  /**
   * The game's result when the league decided it by more than the two scores: a playoff game that
   * tied is settled by seed. Absent in the regular season, where the scores are the result.
   */
  result?: 'win' | 'loss' | null
  /** Tiebreaks between challengers: the season so far. */
  seasonPoints?: number
  wins?: number
}

export type KothWeekInput = {
  mode: KothCrownMode
  /** The King going into the week. Null before the first crown. */
  king: string | null
  /** Every team that played this week. */
  teams: readonly KothWeekTeam[]
  /** The King has no game this week but is still alive: a playoff bye. He keeps the crown. */
  kingIdle?: boolean
  /**
   * The playoffs only: the teams that can take the crown, which are the round's winners. A team that
   * was knocked out cannot be crowned on its way out. Absent: any team that played.
   */
  successors?: readonly string[]
}

export type KothOutcome = 'first_crown' | 'defended' | 'dethroned' | 'vacated' | 'no_decision'

export type KothReason =
  | 'top_score_week_one'
  | 'won_matchup'
  | 'tied_matchup'
  | 'bye'
  | 'top_score'
  | 'tied_top_score'
  | 'lost_matchup'
  | 'outscored'
  | 'not_playing'
  | 'no_scores'

export type KothWeekDecision = {
  outcome: KothOutcome
  reason: KothReason
  kingBefore: string | null
  kingAfter: string | null
  /** The team that beat the King: his opponent, or the week's top scorer. */
  beatenBy: string | null
  /** The King's own score this week, when he played. */
  kingScore: number | null
  /** The week's highest score and who scored it (the new King when the crown moved). */
  topScore: number | null
  topScorer: string | null
  /** More than one team tied for the vacant crown and the season so far settled it. */
  tiebreak: boolean
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** The highest scorer among `teams`. Ties: season points, then wins, then roster id. */
export function topScorer(teams: readonly KothWeekTeam[]): { team: KothWeekTeam; tiebreak: boolean } | null {
  const playing = teams.filter((t) => finite(t.score))
  if (playing.length === 0) return null
  const best = Math.max(...playing.map((t) => t.score))
  const leaders = playing.filter((t) => t.score === best)
  const ordered = [...leaders].sort((a, b) =>
    (b.seasonPoints ?? 0) - (a.seasonPoints ?? 0) ||
    (b.wins ?? 0) - (a.wins ?? 0) ||
    (a.rosterId < b.rosterId ? -1 : a.rosterId > b.rosterId ? 1 : 0))
  return { team: ordered[0]!, tiebreak: leaders.length > 1 }
}

export function decideCrownWeek(input: KothWeekInput): KothWeekDecision {
  const teams = input.teams.filter((t) => finite(t.score))
  const base = { kingBefore: input.king, beatenBy: null, kingScore: null, tiebreak: false }
  const top = topScorer(teams)

  if (!top) {
    return { ...base, outcome: 'no_decision', reason: 'no_scores', kingAfter: input.king, topScore: null, topScorer: null }
  }
  const week = { topScore: top.team.score, topScorer: top.team.rosterId }
  const canSucceed = input.successors ? new Set(input.successors) : null
  const eligible = (list: readonly KothWeekTeam[]) => (canSucceed ? list.filter((t) => canSucceed.has(t.rosterId)) : list)
  /** A vacant crown goes to the best team allowed to take it. */
  const crownHeir = (outcome: KothOutcome, reason: KothReason): KothWeekDecision => {
    const heir = topScorer(eligible(teams.filter((t) => t.rosterId !== input.king)))
    if (!heir) return { ...base, ...week, outcome: 'no_decision', reason: 'no_scores', kingAfter: input.king }
    return { ...base, ...week, outcome, reason, kingAfter: heir.team.rosterId, topScore: heir.team.score, topScorer: heir.team.rosterId, tiebreak: heir.tiebreak }
  }

  if (!input.king) return crownHeir('first_crown', 'top_score_week_one')

  const king = teams.find((t) => t.rosterId === input.king)
  if (!king) {
    if (input.kingIdle) return { ...base, ...week, outcome: 'defended', reason: 'bye', kingAfter: input.king }
    // The King is not playing (he missed the playoffs or was knocked out): the crown is free.
    return crownHeir('vacated', 'not_playing')
  }

  const challengers = teams.filter((t) => t.rosterId !== king.rosterId)
  const best = topScorer(challengers)
  const heir = topScorer(eligible(challengers))
  const held = (reason: KothReason): KothWeekDecision =>
    ({ ...base, ...week, outcome: 'defended', reason, kingAfter: king.rosterId, kingScore: king.score })
  const lost = (reason: KothReason, beatenBy: string | null): KothWeekDecision => {
    // Nobody is there to take the crown, so it stays.
    if (!heir) return held('bye')
    return {
      ...base, ...week, outcome: 'dethroned', reason, kingAfter: heir.team.rosterId, kingScore: king.score,
      beatenBy: beatenBy ?? heir.team.rosterId, topScore: heir.team.score, topScorer: heir.team.rosterId, tiebreak: heir.tiebreak,
    }
  }

  if (input.mode === 'top_score') {
    // A King knocked out of the playoffs cannot keep the crown on points.
    if (king.result === 'loss') return lost('lost_matchup', king.opponentRosterId)
    if (!best || king.score > best.team.score) return held('top_score')
    if (king.score === best.team.score) return held('tied_top_score')
    return lost('outscored', best.team.rosterId)
  }

  // `matchup`: the King's own game decides it.
  if (!king.opponentRosterId) return held('bye')
  if (king.result === 'win') return held('won_matchup')
  if (king.result === 'loss') return lost('lost_matchup', king.opponentRosterId)
  const opponentScore = finite(king.opponentScore) ? king.opponentScore : null
  if (opponentScore == null) return held('bye')
  if (king.score > opponentScore) return held('won_matchup')
  if (king.score === opponentScore) return held('tied_matchup')
  return lost('lost_matchup', king.opponentRosterId)
}

export type KothDropCandidate = {
  playerId: string
  playerName: string
  /** As stored on the roster: `RB`, `PG/SG`, `D/ST`. */
  position: string
  /** His points in the week the crown was lost. */
  points: number
  /** He was in the starting lineup. Breaks a tie in points. */
  isStarter?: boolean
}

/**
 * The position a player counts as for "never two from the same position". The first position listed,
 * with the spellings different feeds use for one position folded together.
 */
export function kothPositionGroup(sport: string | null | undefined, position: string | null | undefined): string {
  const first = String(position ?? '').split(/[\/,|]/)[0]!.trim().toUpperCase()
  if (!first) return 'UNKNOWN'
  const s = String(sport ?? '').trim().toUpperCase()
  if (s === 'NFL' || s === 'NCAAF') {
    if (first === 'DST' || first === 'D/ST' || first === 'DEF' || first === 'D') return 'DEF'
    if (first === 'PK') return 'K'
    if (first === 'HB' || first === 'FB') return 'RB'
    return first
  }
  if (s === 'SOCCER') {
    if (first === 'GK' || first === 'GKP' || first === 'G') return 'GK'
    if (first === 'DEF' || first === 'DF' || first === 'D' || first === 'CB' || first === 'LB' || first === 'RB' || first === 'WB') return 'DEF'
    if (first === 'MID' || first === 'MF' || first === 'M' || first === 'CM' || first === 'DM' || first === 'AM') return 'MID'
    if (first === 'FWD' || first === 'FW' || first === 'F' || first === 'ST' || first === 'CF' || first === 'W') return 'FWD'
    return first
  }
  if (s === 'MLB') {
    if (first === 'LF' || first === 'CF' || first === 'RF') return 'OF'
    return first
  }
  return first
}

/**
 * The players a dethroned King loses: his top scorers of the week, best first, skipping anyone whose
 * position is already taken. So it is never two from one position, and a team with fewer scoring
 * positions than `count` loses fewer players, never a second from the same spot.
 *
 * Only a player who scored counts as a scorer: nobody is dropped for a week he put up nothing.
 */
export function selectCrownDrops(players: readonly KothDropCandidate[], count: number, sport?: string | null): KothDropCandidate[] {
  if (!Number.isInteger(count) || count <= 0) return []
  const ranked = players
    .filter((p) => finite(p.points) && p.points > 0)
    .sort((a, b) =>
      b.points - a.points ||
      Number(b.isStarter === true) - Number(a.isStarter === true) ||
      a.playerName.localeCompare(b.playerName) ||
      (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0))
  const taken = new Set<string>()
  const drops: KothDropCandidate[] = []
  for (const player of ranked) {
    if (drops.length >= count) break
    const group = kothPositionGroup(sport, player.position)
    if (taken.has(group)) continue
    taken.add(group)
    drops.push(player)
  }
  return drops
}
