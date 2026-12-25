import { createWeeklyPointsAgainst } from '@/lib/redraft/weeklyPointsAgainst'
import { extraMatchupForRoster, extraMatchupResults, readExtraMatchupRecord } from '@/lib/redraft/oddTeamExtraMatchupRules'
// Pure, import-free: the same league-median rule `updateStandings` applies (see the standings below).
import { byeWeekMedianCredits, computeWeeklyMedianResults, medianEligibleRows } from '@/lib/redraft/medianGame'
import { normalizeGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import type {
  CanonicalLeagueRules,
  CanonicalLeagueRuntimeEvent,
  CanonicalLeagueRuntimeEventType,
} from '@/lib/league-runtime'
// Leaf module, not the '@/lib/league-runtime' barrel. The barrel also re-exports
// `canonicalLeagueRules`, which reaches prisma and (via WaiverConfigResolver ->
// the waiver-wire barrel -> claim-service) `server-only`. `matchupCompleted`
// below is a pure predicate a client component imports, so a barrel hop here
// drags the whole server graph into the client bundle and fails the build.
// `leagueRuntimeEvents` has no imports of its own.
import { toCanonicalLeagueRuntimeEvent } from '@/lib/league-runtime/leagueRuntimeEvents'

export type ScheduleRuntimeValidationIssue = {
  code:
    | 'DIVISION_SCHEDULE_PRESENT'
    | 'DIVISION_REMATCHES_INCOMPLETE'
    | 'MULTIPLE_GAMES_PER_WEEK'
    | 'ODD_TEAM_BYES_ASSIGNED'
    | 'REGULAR_SEASON_WEEKS_INVALID'
    | 'SCHEDULE_NOT_GENERATED'
    | 'TEAM_COUNT_TOO_LOW'
    | 'WEEK_MATCHUP_COUNT_INVALID'
    | 'WEEK_TEAM_DUPLICATE'
  severity: 'blocking' | 'warning' | 'info'
  message: string
  week?: number
  rosterId?: string
}

export type ScheduleRuntimeTeamInput = {
  rosterId: string
  displayName?: string | null
  ownerName?: string | null
  divisionId?: string | null
  divisionName?: string | null
}

export type ScheduleRuntimeMatchupInput = {
  id?: string | null
  week: number
  type?: string | null
  homeRosterId: string
  awayRosterId?: string | null
  homeScore?: number | null
  awayScore?: number | null
  status?: string | null
  isMedianMatchup?: boolean | null
  /** A bye row's `extraMatchup` pick lives here (lib/redraft/oddTeamExtraMatchupRules.ts). */
  lineupSnapshots?: unknown
}

export type CanonicalScheduleRuntimeMatchup = {
  id: string
  week: number
  slot: number
  type: 'regular' | 'bye'
  homeRosterId: string
  awayRosterId: string | null
  homeName: string
  awayName: string | null
  homeDivisionId: string | null
  awayDivisionId: string | null
  homeDivisionName: string | null
  awayDivisionName: string | null
  divisionGame: boolean
  bye: boolean
  repeatCycle: number
  sourceRound: number
  status: string
  locked: boolean
  homeScore: number | null
  awayScore: number | null
  /**
   * On a bye row of an odd-team league that plays the extra matchup instead: "Extra matchup vs
   * <team> (<reason>) · 112.4–98.0", from the leftover (home) team's side. Absent otherwise.
   */
  extraMatchup?: { opponentRosterId: string; opponentName: string; line: string } | null
}

export type CanonicalScheduleRuntimeWeek = {
  week: number
  status: 'scheduled' | 'open' | 'completed' | 'locked'
  locked: boolean
  isCurrent: boolean
  matchups: CanonicalScheduleRuntimeMatchup[]
  byeRosterIds: string[]
}

export type CanonicalScheduleStanding = {
  rosterId: string
  displayName: string
  divisionId: string | null
  divisionName: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: number
  pointsAgainst: number
  winPct: number
  divisionWins: number
  divisionLosses: number
  divisionTies: number
  streak: string | null
  playoffSeed: number
  rankMovement: null
  byeWeeks: number[]
}

export type PlayoffQualificationSnapshot = {
  playoffTeamCount: number
  regularSeasonEndWeek: number
  playoffStartWeek: number | null
  qualificationLocked: boolean
  seeds: Array<{
    seed: number
    rosterId: string
    displayName: string
    record: string
    winPct: number
    pointsFor: number
  }>
  bubbleRosterIds: string[]
  tiebreakers: string[]
}

export type CanonicalScheduleRuntimeState = {
  leagueId: string
  rulesVersion: CanonicalLeagueRules['version']
  generatedAtIso: string
  season: number | null
  currentWeek: number
  status: string
  regularSeasonWeeks: number
  playoffStartWeek: number | null
  generated: boolean
  locked: boolean
  teams: ScheduleRuntimeTeamInput[]
  weeks: CanonicalScheduleRuntimeWeek[]
  standings: CanonicalScheduleStanding[]
  playoffQualificationSnapshot: PlayoffQualificationSnapshot
  validationIssues: ScheduleRuntimeValidationIssue[]
  /**
   * Set only on a league whose format sets its own weeks (./ownWeekSchedule.ts): these are its stored matchups,
   * to look at. No schedule action here applies to them.
   */
  readOnly?: true
}

export type ScheduleRuntimeShapeOverrides = {
  /** Head-to-head games each team plays per week (lib/schedule-runtime/gamesPerWeek.ts). Default 1. */
  gamesPerWeek?: number | null
  totalWeeks?: number | null
  playoffStartWeek?: number | null
  regularSeasonWeeks?: number | null
}

type RoundSlot =
  | { type: 'regular'; home: ScheduleRuntimeTeamInput; away: ScheduleRuntimeTeamInput }
  | { type: 'bye'; team: ScheduleRuntimeTeamInput }

type BuildScheduleInput = {
  rules: CanonicalLeagueRules
  teams: ScheduleRuntimeTeamInput[]
  persistedMatchups?: ScheduleRuntimeMatchupInput[]
  currentWeek?: number | null
  status?: string | null
  now?: Date
  /** The league plays a weekly game against the league median (`League.medianGame`). */
  medianGame?: boolean | null
  /** `settings.median_game_in_playoffs`; off unless the commissioner turned it on. */
  medianInPlayoffs?: boolean | null
  /** Credit a bye with the week's median score as points for, as `updateStandings` does (points leagues). */
  byeMedianCredit?: boolean | null
  /** `division_config.rivalsTwice`, used only when no schedule is persisted yet (the preview). */
  divisionRivalsTwice?: boolean | null
} & ScheduleRuntimeShapeOverrides

const BYE_ID = '__BYE__'
const COMPLETED_STATUSES = new Set(['completed', 'final'])
const LOCKED_STATUSES = new Set(['completed', 'final', 'locked'])
const DEFAULT_REGULAR_SEASON_WEEKS = 14

function positiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value))
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed)) return Math.max(0, parsed)
  }
  return null
}

function finiteScore(value: unknown): number | null {
  // `Number(null)` is 0, and an unplayed game has no score.
  if (value == null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function teamName(team: ScheduleRuntimeTeamInput): string {
  return team.displayName?.trim() || team.ownerName?.trim() || team.rosterId
}

function normalizedStatus(value: unknown): string {
  const raw = String(value ?? '').trim().toLowerCase()
  return raw || 'scheduled'
}

/**
 * Whether a matchup counts as played.
 *
 * ⚠ EXPORTED SO THE UI CANNOT INVENT A SECOND ANSWER. The commissioner week
 * panel needs "how many matchups are still open", and the obvious inline version
 * (`status !== 'final' && status !== 'completed'`) drifts the moment this set
 * changes — the panel would then offer an Advance button the runtime refuses, or
 * hide one it would allow. Same rule, one implementation.
 */
export function matchupCompleted(matchup: Pick<CanonicalScheduleRuntimeMatchup, 'status' | 'bye'>): boolean {
  return !matchup.bye && COMPLETED_STATUSES.has(normalizedStatus(matchup.status))
}

function resolveScheduleShape(
  rules: CanonicalLeagueRules,
  overrides: ScheduleRuntimeShapeOverrides = {},
): { regularSeasonWeeks: number; playoffStartWeek: number | null; issues: ScheduleRuntimeValidationIssue[] } {
  const configuredPlayoffStart =
    positiveInt(overrides.playoffStartWeek) ??
    positiveInt(rules.playoffs.startWeek) ??
    positiveInt(rules.schedule.playoffTransitionPoint)
  const configuredRegular =
    positiveInt(overrides.regularSeasonWeeks) ??
    positiveInt(rules.schedule.regularSeasonLength)
  const totalWeeks = positiveInt(overrides.totalWeeks)

  let regularSeasonWeeks =
    configuredRegular ??
    (configuredPlayoffStart != null
      ? Math.max(1, configuredPlayoffStart - 1)
      : totalWeeks ?? DEFAULT_REGULAR_SEASON_WEEKS)

  if (totalWeeks != null && configuredPlayoffStart != null) {
    regularSeasonWeeks = Math.min(totalWeeks, Math.max(1, configuredPlayoffStart - 1))
  }

  const issues: ScheduleRuntimeValidationIssue[] = []
  if (!Number.isFinite(regularSeasonWeeks) || regularSeasonWeeks < 1) {
    issues.push({
      code: 'REGULAR_SEASON_WEEKS_INVALID',
      severity: 'blocking',
      message: 'Regular season must have at least one week before a schedule can be generated.',
    })
    regularSeasonWeeks = DEFAULT_REGULAR_SEASON_WEEKS
  }

  return {
    regularSeasonWeeks,
    playoffStartWeek: configuredPlayoffStart ?? (regularSeasonWeeks > 0 ? regularSeasonWeeks + 1 : null),
    issues,
  }
}

function buildRoundRobinRounds(teams: ScheduleRuntimeTeamInput[]): RoundSlot[][] {
  const entries: Array<ScheduleRuntimeTeamInput & { rosterId: string }> = teams.map((team) => ({ ...team }))
  if (entries.length % 2 === 1) {
    entries.push({ rosterId: BYE_ID, displayName: 'Bye' })
  }

  const rounds: RoundSlot[][] = []
  let rotation = [...entries]
  const roundCount = Math.max(0, rotation.length - 1)

  for (let round = 0; round < roundCount; round += 1) {
    const slots: RoundSlot[] = []
    const half = rotation.length / 2
    for (let i = 0; i < half; i += 1) {
      const left = rotation[i]!
      const right = rotation[rotation.length - 1 - i]!
      if (left.rosterId === BYE_ID || right.rosterId === BYE_ID) {
        slots.push({ type: 'bye', team: left.rosterId === BYE_ID ? right : left })
        continue
      }
      const swapHome = (round + i) % 2 === 1
      slots.push({
        type: 'regular',
        home: swapHome ? right : left,
        away: swapHome ? left : right,
      })
    }
    rounds.push(slots)

    const fixed = rotation[0]!
    const moving = rotation.slice(1)
    rotation = [fixed, moving[moving.length - 1]!, ...moving.slice(0, moving.length - 1)]
  }

  return rounds
}

function divisionGame(slot: RoundSlot): boolean {
  if (slot.type !== 'regular') return false
  return Boolean(slot.home.divisionId && slot.home.divisionId === slot.away.divisionId)
}

function orderRoundsForDivisions(rounds: RoundSlot[][], teams: ScheduleRuntimeTeamInput[]): RoundSlot[][] {
  if (!teams.some((team) => Boolean(team.divisionId))) return rounds
  return rounds
    .map((slots, index) => ({
      slots,
      index,
      divisionGames: slots.filter(divisionGame).length,
    }))
    .sort((a, b) => b.divisionGames - a.divisionGames || a.index - b.index)
    .map((entry) => entry.slots)
}

/**
 * "Play division rivals twice": one round per week in which every division plays its own round robin
 * again, home and away swapped from the first meeting. A team its division leaves idle that week (an
 * odd-sized division's bye, or a smaller division that has finished) plays an idle team from ANOTHER
 * division; with an odd number of teams one idle team takes the league bye. Teams with no division are
 * idle every rematch week.
 */
function buildDivisionRematchRounds(teams: ScheduleRuntimeTeamInput[], firstMeetings: RoundSlot[][], rotateIdle = false): RoundSlot[][] {
  const groups = new Map<string, ScheduleRuntimeTeamInput[]>()
  for (const team of teams) {
    if (!team.divisionId) continue
    groups.set(team.divisionId, [...(groups.get(team.divisionId) ?? []), team])
  }
  if (groups.size === 0) return []
  // Who hosted each division pairing first, so the rematch can swap it.
  const firstHome = new Map<string, string>()
  for (const round of firstMeetings) {
    for (const slot of round) {
      if (slot.type === 'regular' && divisionGame(slot)) firstHome.set([slot.home.rosterId, slot.away.rosterId].sort().join('|'), slot.home.rosterId)
    }
  }
  const perDivision = [...groups.values()].map((members) => (members.length >= 2 ? buildRoundRobinRounds(members) : []))
  const roundCount = Math.max(0, ...perDivision.map((rounds) => rounds.length))
  const rematch: RoundSlot[][] = []
  const idlePairsUsed = new Set<string>()
  for (let r = 0; r < roundCount; r += 1) {
    const slots: RoundSlot[] = []
    const busy = new Set<string>()
    for (const rounds of perDivision) {
      for (const slot of rounds[r] ?? []) {
        if (slot.type !== 'regular') continue
        const hostedFirst = firstHome.get([slot.home.rosterId, slot.away.rosterId].sort().join('|'))
        const swap = hostedFirst ? hostedFirst === slot.home.rosterId : false
        slots.push({ type: 'regular', home: swap ? slot.away : slot.home, away: swap ? slot.home : slot.away })
        busy.add(slot.home.rosterId)
        busy.add(slot.away.rosterId)
      }
    }
    // Idle teams, paired across divisions: always take one from the division with the most idle teams.
    const idle = new Map<string, ScheduleRuntimeTeamInput[]>()
    for (const team of teams) {
      if (busy.has(team.rosterId)) continue
      const key = team.divisionId ?? `__none__:${team.rosterId}`
      idle.set(key, [...(idle.get(key) ?? []), team])
    }
    const pick = (exclude?: string): [string, ScheduleRuntimeTeamInput] | null => {
      let best: string | null = null
      for (const [key, list] of idle) {
        if (key === exclude || list.length === 0) continue
        if (best === null || list.length > idle.get(best)!.length) best = key
      }
      if (best === null) return null
      return [best, idle.get(best)!.shift()!]
    }
    let remaining = [...idle.values()].reduce((n, list) => n + list.length, 0)
    // Division-first schedules give an idle team an opponent it has not already met while idle.
    const pickUnmet = (first: [string, ScheduleRuntimeTeamInput]): [string, ScheduleRuntimeTeamInput] | null => {
      if (!rotateIdle) return null
      for (const [key, list] of idle) {
        if (key === first[0]) continue
        const at = list.findIndex((team) => !idlePairsUsed.has([first[1].rosterId, team.rosterId].sort().join('|')))
        if (at >= 0) return [key, list.splice(at, 1)[0]!]
      }
      return null
    }
    while (remaining >= 2) {
      const first = pick()!
      const second = pickUnmet(first) ?? pick(first[0]) ?? pick()!
      idlePairsUsed.add([first[1].rosterId, second[1].rosterId].sort().join('|'))
      slots.push({ type: 'regular', home: first[1], away: second[1] })
      remaining -= 2
    }
    if (remaining === 1) slots.push({ type: 'bye', team: pick()![1] })
    rematch.push(slots)
  }
  return rematch
}

/**
 * Big-league schedules (more than four divisions, or several games a week) open with every division's
 * own round robin, all divisions at once, then move to the rest of the league. Leagues with up to four
 * divisions and one game a week keep the ordering they have always had.
 */
function usesDivisionFirstRounds(teams: ScheduleRuntimeTeamInput[], gamesPerWeek: number): boolean {
  const divisions = new Set(teams.map((team) => team.divisionId).filter(Boolean))
  return divisions.size > 0 && (divisions.size > 4 || gamesPerWeek > 1)
}

function roundPairKeys(round: RoundSlot[]): string[] {
  return round.flatMap((slot) => (slot.type === 'regular' ? [[slot.home.rosterId, slot.away.rosterId].sort().join('|')] : []))
}

/**
 * Division rounds first, then league-wide rounds, fewest division rematches first. Within a week of
 * several games, a league-wide round that repeats a pairing already in that week is passed over while
 * another round is available.
 */
function buildDivisionFirstRounds(teams: ScheduleRuntimeTeamInput[], gamesPerWeek: number, roundsNeeded: number): RoundSlot[][] {
  const ordered: RoundSlot[][] = buildDivisionRematchRounds(teams, [], true)
  const pool = buildRoundRobinRounds(teams)
    .map((slots, index) => ({ slots, index, divisionGames: slots.filter(divisionGame).length, keys: roundPairKeys(slots) }))
    .sort((a, b) => a.divisionGames - b.divisionGames || a.index - b.index)
  while (pool.length > 0 && ordered.length < Math.max(roundsNeeded, 1)) {
    // The rounds already placed in the week this one lands in.
    const weekStart = ordered.length - (ordered.length % gamesPerWeek)
    const sameWeek = new Set(ordered.slice(weekStart).flatMap(roundPairKeys))
    const pick = sameWeek.size === 0 ? 0 : pool.findIndex((round) => !round.keys.some((key) => sameWeek.has(key)))
    ordered.push(pool.splice(pick >= 0 ? pick : 0, 1)[0]!.slots)
  }
  // A season longer than one pass repeats from the top; keep any unused league-wide rounds in order.
  return [...ordered, ...pool.map((round) => round.slots)]
}

export function generateCanonicalRegularSeasonSchedule(input: {
  rules: CanonicalLeagueRules
  teams: ScheduleRuntimeTeamInput[]
  now?: Date
  /** `division_config.rivalsTwice`: add a second meeting with every division rival after the round robin. */
  divisionRivalsTwice?: boolean | null
} & ScheduleRuntimeShapeOverrides): {
  matchups: CanonicalScheduleRuntimeMatchup[]
  regularSeasonWeeks: number
  playoffStartWeek: number | null
  validationIssues: ScheduleRuntimeValidationIssue[]
} {
  const { regularSeasonWeeks, playoffStartWeek, issues } = resolveScheduleShape(input.rules, input)
  const teams = input.teams.filter((team) => team.rosterId && team.rosterId !== BYE_ID)
  const validationIssues = [...issues]

  if (teams.length < 2) {
    validationIssues.push({
      code: 'TEAM_COUNT_TOO_LOW',
      severity: 'blocking',
      message: 'At least two teams are required to generate a head-to-head schedule.',
    })
    return { matchups: [], regularSeasonWeeks, playoffStartWeek, validationIssues }
  }

  if (teams.length % 2 === 1) {
    validationIssues.push({
      code: 'ODD_TEAM_BYES_ASSIGNED',
      severity: 'info',
      message: 'Odd team count detected; one deterministic bye is assigned each week.',
    })
  }
  if (teams.some((team) => Boolean(team.divisionId))) {
    validationIssues.push({
      code: 'DIVISION_SCHEDULE_PRESENT',
      severity: 'info',
      message: 'Division pairings are prioritized before non-division repeats where the team count allows it.',
    })
  }

  const gamesPerWeek = normalizeGamesPerWeek(input.gamesPerWeek)
  const firstMeetings = usesDivisionFirstRounds(teams, gamesPerWeek)
    ? buildDivisionFirstRounds(teams, gamesPerWeek, regularSeasonWeeks * gamesPerWeek)
    : orderRoundsForDivisions(buildRoundRobinRounds(teams), teams)
  const rematchRounds = input.divisionRivalsTwice ? buildDivisionRematchRounds(teams, firstMeetings) : []
  const rounds = [...firstMeetings, ...rematchRounds]
  if (rematchRounds.length > 0 && regularSeasonWeeks < rounds.length) {
    validationIssues.push({
      code: 'DIVISION_REMATCHES_INCOMPLETE',
      severity: 'warning',
      message: `Playing division rivals twice needs ${rounds.length} regular-season weeks (${firstMeetings.length} for everyone once, ${rematchRounds.length} for the rematches); this season has ${regularSeasonWeeks}, so ${Math.min(rematchRounds.length, rounds.length - regularSeasonWeeks)} rematch week(s) will not be played.`,
    })
  }
  if (!rounds.length) {
    validationIssues.push({
      code: 'SCHEDULE_NOT_GENERATED',
      severity: 'blocking',
      message: 'Schedule could not be generated from the available teams.',
    })
    return { matchups: [], regularSeasonWeeks, playoffStartWeek, validationIssues }
  }

  if (gamesPerWeek > 1) {
    validationIssues.push({
      code: 'MULTIPLE_GAMES_PER_WEEK',
      severity: 'info',
      message: `Each team plays ${gamesPerWeek} games a week${teams.length % 2 === 1 ? '; with an odd number of teams, one team plays one fewer each round' : ''}.`,
    })
  }

  const matchups: CanonicalScheduleRuntimeMatchup[] = []
  for (let week = 1; week <= regularSeasonWeeks; week += 1) {
   let slotInWeek = 0
   for (let game = 0; game < gamesPerWeek; game += 1) {
    const sequence = (week - 1) * gamesPerWeek + game
    const roundIndex = sequence % rounds.length
    const repeatCycle = Math.floor(sequence / rounds.length)
    const round = rounds[roundIndex]!
    const gameTag = gamesPerWeek > 1 ? `-game-${game + 1}` : ''
    round.forEach((slot) => {
      if (slot.type === 'bye') {
        // With several games a week the idle team simply plays one fewer; it still has games, so no bye row.
        if (gamesPerWeek > 1) return
        const index = slotInWeek
        slotInWeek += 1
        matchups.push({
          id: `week-${week}-bye-${slot.team.rosterId}`,
          week,
          slot: index + 1,
          type: 'bye',
          homeRosterId: slot.team.rosterId,
          awayRosterId: null,
          homeName: teamName(slot.team),
          awayName: null,
          homeDivisionId: slot.team.divisionId ?? null,
          awayDivisionId: null,
          homeDivisionName: slot.team.divisionName ?? null,
          awayDivisionName: null,
          divisionGame: false,
          bye: true,
          repeatCycle,
          sourceRound: roundIndex + 1,
          status: 'scheduled',
          locked: false,
          homeScore: null,
          awayScore: null,
        })
        return
      }

      const home = repeatCycle % 2 === 1 ? slot.away : slot.home
      const away = repeatCycle % 2 === 1 ? slot.home : slot.away
      const index = slotInWeek
      slotInWeek += 1
      matchups.push({
        id: `week-${week}${gameTag}-matchup-${index + 1}-${home.rosterId}-${away.rosterId}`,
        week,
        slot: index + 1,
        type: 'regular',
        homeRosterId: home.rosterId,
        awayRosterId: away.rosterId,
        homeName: teamName(home),
        awayName: teamName(away),
        homeDivisionId: home.divisionId ?? null,
        awayDivisionId: away.divisionId ?? null,
        homeDivisionName: home.divisionName ?? null,
        awayDivisionName: away.divisionName ?? null,
        divisionGame: Boolean(home.divisionId && home.divisionId === away.divisionId),
        bye: false,
        repeatCycle,
        sourceRound: roundIndex + 1,
        status: 'scheduled',
        locked: false,
        homeScore: null,
        awayScore: null,
      })
    })
   }
  }

  return { matchups, regularSeasonWeeks, playoffStartWeek, validationIssues }
}

/** A bye row's extra matchup, named for the schedule (lib/redraft/oddTeamExtraMatchupRules.ts). */
function extraMatchupOn(
  rows: readonly ScheduleRuntimeMatchupInput[],
  bye: ScheduleRuntimeMatchupInput,
  teamsById: Map<string, ScheduleRuntimeTeamInput>,
): { extraMatchup?: CanonicalScheduleRuntimeMatchup['extraMatchup'] } {
  if (!readExtraMatchupRecord(bye.lineupSnapshots)) return {}
  const view = extraMatchupForRoster(
    rows.map((r) => ({ ...r, awayRosterId: r.awayRosterId ?? null, homeScore: r.homeScore ?? null, awayScore: r.awayScore ?? null, status: r.status ?? null })),
    bye.week,
    bye.homeRosterId,
    (id) => { const t = teamsById.get(id); return t ? teamName(t) : null },
  )
  return view ? { extraMatchup: { opponentRosterId: view.otherRosterId, opponentName: view.teamName, line: view.line } } : {}
}

function materializePersistedMatchups(
  teamsById: Map<string, ScheduleRuntimeTeamInput>,
  matchups: ScheduleRuntimeMatchupInput[],
  currentWeek: number,
): CanonicalScheduleRuntimeMatchup[] {
  const sorted = [...matchups].sort((a, b) => a.week - b.week || String(a.id ?? '').localeCompare(String(b.id ?? '')))
  const slotByWeek = new Map<number, number>()

  return sorted
    .filter((matchup) => !matchup.isMedianMatchup)
    .map((matchup) => {
      const slot = (slotByWeek.get(matchup.week) ?? 0) + 1
      slotByWeek.set(matchup.week, slot)
      const home = teamsById.get(matchup.homeRosterId) ?? { rosterId: matchup.homeRosterId }
      const away = matchup.awayRosterId ? teamsById.get(matchup.awayRosterId) ?? { rosterId: matchup.awayRosterId } : null
      const status = normalizedStatus(matchup.status)
      const bye = !away
      return {
        id: matchup.id ?? `week-${matchup.week}-matchup-${slot}-${matchup.homeRosterId}`,
        week: matchup.week,
        slot,
        type: bye ? 'bye' : 'regular',
        homeRosterId: matchup.homeRosterId,
        awayRosterId: matchup.awayRosterId ?? null,
        homeName: teamName(home),
        awayName: away ? teamName(away) : null,
        homeDivisionId: home.divisionId ?? null,
        awayDivisionId: away?.divisionId ?? null,
        homeDivisionName: home.divisionName ?? null,
        awayDivisionName: away?.divisionName ?? null,
        divisionGame: Boolean(away?.divisionId && home.divisionId && home.divisionId === away.divisionId),
        bye,
        repeatCycle: 0,
        sourceRound: matchup.week,
        status,
        locked: LOCKED_STATUSES.has(status) || matchup.week < currentWeek,
        homeScore: finiteScore(matchup.homeScore),
        awayScore: finiteScore(matchup.awayScore),
        ...(bye ? extraMatchupOn(sorted, matchup, teamsById) : {}),
      } satisfies CanonicalScheduleRuntimeMatchup
    })
}

function buildWeeks(input: {
  matchups: CanonicalScheduleRuntimeMatchup[]
  regularSeasonWeeks: number
  currentWeek: number
  status: string
}): CanonicalScheduleRuntimeWeek[] {
  const weeks: CanonicalScheduleRuntimeWeek[] = []
  for (let week = 1; week <= input.regularSeasonWeeks; week += 1) {
    const matchups = input.matchups.filter((matchup) => matchup.week === week)
    const nonBye = matchups.filter((matchup) => !matchup.bye)
    const allCompleted = nonBye.length > 0 && nonBye.every(matchupCompleted)
    const locked = week < input.currentWeek || nonBye.every((matchup) => matchup.locked)
    const isCurrent = week === input.currentWeek
    const status =
      allCompleted ? 'completed' :
      locked ? 'locked' :
      isCurrent && input.status === 'active' ? 'open' :
      'scheduled'
    weeks.push({
      week,
      status,
      locked,
      isCurrent,
      matchups,
      byeRosterIds: matchups.filter((matchup) => matchup.bye).map((matchup) => matchup.homeRosterId),
    })
  }
  return weeks
}

function validateWeeks(
  teams: ScheduleRuntimeTeamInput[],
  weeks: CanonicalScheduleRuntimeWeek[],
  gamesPerWeek = 1,
): ScheduleRuntimeValidationIssue[] {
  const issues: ScheduleRuntimeValidationIssue[] = []
  const expectedTeamCount = teams.length
  for (const week of weeks) {
    if (week.matchups.length === 0) {
      issues.push({
        code: 'SCHEDULE_NOT_GENERATED',
        severity: 'warning',
        message: `Week ${week.week} has no scheduled matchups yet.`,
        week: week.week,
      })
      continue
    }

    const seen = new Set<string>()
    const appearances = new Map<string, number>()
    for (const matchup of week.matchups) {
      for (const rosterId of [matchup.homeRosterId, matchup.awayRosterId].filter((id): id is string => Boolean(id))) {
        const count = (appearances.get(rosterId) ?? 0) + 1
        appearances.set(rosterId, count)
        // Reported once, the first time a team goes over its games for the week.
        if (count === gamesPerWeek + 1) {
          issues.push({
            code: 'WEEK_TEAM_DUPLICATE',
            severity: 'blocking',
            message: gamesPerWeek > 1
              ? `${rosterId} has more than ${gamesPerWeek} games in week ${week.week}.`
              : `${rosterId} appears more than once in week ${week.week}.`,
            week: week.week,
            rosterId,
          })
        }
        seen.add(rosterId)
      }
    }
    if (seen.size !== expectedTeamCount) {
      issues.push({
        code: 'WEEK_MATCHUP_COUNT_INVALID',
        severity: 'blocking',
        message: `Week ${week.week} covers ${seen.size} teams; expected ${expectedTeamCount}.`,
        week: week.week,
      })
    }
  }
  return issues
}

function recordString(row: Pick<CanonicalScheduleStanding, 'wins' | 'losses' | 'ties'>): string {
  return row.ties > 0 ? `${row.wins}-${row.losses}-${row.ties}` : `${row.wins}-${row.losses}`
}

/**
 * Standings from the schedule's own rows — what the schedule tab's leader line and playoff picture read.
 *
 * 🛑 THEY MUST BE THE STANDINGS' RECORDS, NOT A HEAD-TO-HEAD-ONLY COPY. This counted head-to-head games
 * alone, so in an odd-team league — where league median is on by default, and the extra matchup can
 * replace the bye — the schedule tab printed 10-4-0 for a team the standings had at 23-5-1, and named a
 * different leader. Measured on simulated 9-team NFL and 11-team MLB seasons
 * (__tests__/redraft/full-season-*.test.ts). Pass the persisted rows (`rows`) and the median flags, and
 * the median games and extra matchups are counted by the same pure rules `updateStandings` uses
 * (lib/redraft/medianGame.ts, lib/redraft/oddTeamExtraMatchupRules.ts). The order is the stored seed's:
 * win percentage, then points for, then points against.
 */
export function buildCanonicalScheduleStandings(input: {
  teams: ScheduleRuntimeTeamInput[]
  matchups: CanonicalScheduleRuntimeMatchup[]
  /** The persisted rows the matchups came from: bye rows carry the extra-matchup pick. */
  rows?: readonly ScheduleRuntimeMatchupInput[]
  medianGame?: boolean | null
  medianInPlayoffs?: boolean | null
  playoffStartWeek?: number | null
  /** See `BuildScheduleInput.byeMedianCredit`. */
  byeMedianCredit?: boolean | null
}): CanonicalScheduleStanding[] {
  const standingsByRosterId = new Map<string, CanonicalScheduleStanding>()
  const outcomesByRosterId = new Map<string, Array<{ week: number; result: 'W' | 'L' | 'T' }>>()

  for (const team of input.teams) {
    standingsByRosterId.set(team.rosterId, {
      rosterId: team.rosterId,
      displayName: teamName(team),
      divisionId: team.divisionId ?? null,
      divisionName: team.divisionName ?? null,
      wins: 0,
      losses: 0,
      ties: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      winPct: 0,
      divisionWins: 0,
      divisionLosses: 0,
      divisionTies: 0,
      streak: null,
      playoffSeed: 0,
      rankMovement: null,
      byeWeeks: [],
    })
    outcomesByRosterId.set(team.rosterId, [])
  }

  const pointsForCounted = new Set<string>()
  const weeklyPointsAgainst = createWeeklyPointsAgainst()
  const byWeek = [...input.matchups].sort((a, b) => a.week - b.week || a.slot - b.slot)
  for (const matchup of byWeek) {
    if (matchup.bye) {
      standingsByRosterId.get(matchup.homeRosterId)?.byeWeeks.push(matchup.week)
      continue
    }
    if (!matchupCompleted(matchup) || !matchup.awayRosterId) continue
    const home = standingsByRosterId.get(matchup.homeRosterId)
    const away = standingsByRosterId.get(matchup.awayRosterId)
    if (!home || !away) continue

    const homeScore = matchup.homeScore ?? 0
    const awayScore = matchup.awayScore ?? 0
    // Points For counts a team's weekly score once, however many games it plays that week
    // (lib/redraft/standingsEngine.ts has the reason); Points Against is each week's average
    // opponent score, added after the loop.
    if (!pointsForCounted.has(`${matchup.homeRosterId}:${matchup.week}`)) {
      pointsForCounted.add(`${matchup.homeRosterId}:${matchup.week}`)
      home.pointsFor = round1(home.pointsFor + homeScore)
    }
    if (!pointsForCounted.has(`${matchup.awayRosterId}:${matchup.week}`)) {
      pointsForCounted.add(`${matchup.awayRosterId}:${matchup.week}`)
      away.pointsFor = round1(away.pointsFor + awayScore)
    }
    weeklyPointsAgainst.add(matchup.homeRosterId, matchup.week, awayScore)
    weeklyPointsAgainst.add(matchup.awayRosterId, matchup.week, homeScore)

    const divisionGame = Boolean(home.divisionId && home.divisionId === away.divisionId)
    const week = matchup.week
    if (homeScore > awayScore) {
      home.wins += 1
      away.losses += 1
      outcomesByRosterId.get(home.rosterId)?.push({ week, result: 'W' })
      outcomesByRosterId.get(away.rosterId)?.push({ week, result: 'L' })
      if (divisionGame) {
        home.divisionWins += 1
        away.divisionLosses += 1
      }
    } else if (awayScore > homeScore) {
      away.wins += 1
      home.losses += 1
      outcomesByRosterId.get(away.rosterId)?.push({ week, result: 'W' })
      outcomesByRosterId.get(home.rosterId)?.push({ week, result: 'L' })
      if (divisionGame) {
        away.divisionWins += 1
        home.divisionLosses += 1
      }
    } else {
      home.ties += 1
      away.ties += 1
      outcomesByRosterId.get(home.rosterId)?.push({ week, result: 'T' })
      outcomesByRosterId.get(away.rosterId)?.push({ week, result: 'T' })
      if (divisionGame) {
        home.divisionTies += 1
        away.divisionTies += 1
      }
    }
  }

  const tally = (row: CanonicalScheduleStanding | undefined, week: number, result: 'W' | 'L' | 'T') => {
    if (!row) return
    if (result === 'W') row.wins += 1
    else if (result === 'L') row.losses += 1
    else row.ties += 1
    outcomesByRosterId.get(row.rosterId)?.push({ week, result })
  }
  const persisted = (input.rows ?? []).filter((row) => !row.isMedianMatchup)
  const asRows = persisted.map((row) => ({
    id: row.id ?? null,
    week: row.week,
    type: row.type ?? null,
    homeRosterId: row.homeRosterId,
    awayRosterId: row.awayRosterId ?? null,
    homeScore: finiteScore(row.homeScore),
    awayScore: finiteScore(row.awayScore),
    status: row.status ?? null,
    lineupSnapshots: row.lineupSnapshots,
  }))

  // Points Against: each week's average opponent score (see the loop above).
  for (const [id, against] of weeklyPointsAgainst.totals()) {
    const row = standingsByRosterId.get(id)
    if (row) row.pointsAgainst = round1(row.pointsAgainst + against)
  }

  // The extra matchup an odd-team league plays instead of the bye: counted for the leftover team, and
  // for the chosen team too under "both count"; PF/PA move for the leftover team alone.
  for (const extra of extraMatchupResults(asRows)) {
    const leftover = standingsByRosterId.get(extra.leftoverRosterId)
    if (!leftover) continue
    leftover.pointsFor = round1(leftover.pointsFor + extra.leftoverScore)
    leftover.pointsAgainst = round1(leftover.pointsAgainst + extra.opponentScore)
    tally(leftover, extra.week, extra.outcome)
    if (extra.scoring === 'both') {
      tally(standingsByRosterId.get(extra.opponentRosterId), extra.week, extra.outcome === 'W' ? 'L' : extra.outcome === 'L' ? 'W' : 'T')
    }
  }

  // A plain bye is credited the week's median team score as points for — the stored standings do this
  // (lib/redraft/standingsEngine.ts, `byeWeekMedianCredits`), and points for is the first tiebreaker after
  // win percentage. Without it, two teams level on record in an odd-team league could sit in one order
  // here and the other in the standings.
  if (input.byeMedianCredit) {
    for (const credit of byeWeekMedianCredits(asRows, { playoffStartWeek: input.playoffStartWeek ?? null })) {
      const row = standingsByRosterId.get(credit.rosterId)
      if (row) row.pointsFor = round1(row.pointsFor + credit.median)
    }
  }

  // League median: a second game each week against the week's median score (never in playoff weeks
  // unless the league kept it on there).
  if (input.medianGame) {
    const eligible = medianEligibleRows(asRows, {
      playoffStartWeek: input.playoffStartWeek ?? null,
      medianInPlayoffs: Boolean(input.medianInPlayoffs),
    })
    for (const weekResult of computeWeeklyMedianResults(eligible)) {
      for (const [rosterId, outcome] of weekResult.outcomes) tally(standingsByRosterId.get(rosterId), weekResult.week, outcome)
    }
  }

  const rows = Array.from(standingsByRosterId.values())
  const exactPct = new Map<string, number>()
  for (const row of rows) {
    const played = row.wins + row.losses + row.ties
    exactPct.set(row.rosterId, played > 0 ? (row.wins + row.ties * 0.5) / played : 0)
    row.winPct = round3(exactPct.get(row.rosterId)!)
    // Week order; within a week the head-to-head game, then the extra game, then the median (stable sort).
    const outcomes = (outcomesByRosterId.get(row.rosterId) ?? []).sort((a, b) => a.week - b.week).map((o) => o.result)
    if (outcomes.length) {
      const last = outcomes[outcomes.length - 1]!
      let count = 0
      for (let i = outcomes.length - 1; i >= 0 && outcomes[i] === last; i -= 1) count += 1
      row.streak = `${last}${count}`
    }
  }

  // The stored seed's order (lib/redraft/standingsEngine.ts): the exact win percentage — the rounded one
  // calls different records equal — then points for, then points against.
  return rows
    .sort((a, b) =>
      exactPct.get(b.rosterId)! - exactPct.get(a.rosterId)! ||
      b.pointsFor - a.pointsFor ||
      a.pointsAgainst - b.pointsAgainst ||
      a.displayName.localeCompare(b.displayName) ||
      a.rosterId.localeCompare(b.rosterId)
    )
    .map((row, index) => ({ ...row, playoffSeed: index + 1 }))
}

function buildPlayoffQualificationSnapshot(input: {
  rules: CanonicalLeagueRules
  standings: CanonicalScheduleStanding[]
  regularSeasonWeeks: number
  playoffStartWeek: number | null
  weeks: CanonicalScheduleRuntimeWeek[]
}): PlayoffQualificationSnapshot {
  const configured = positiveInt(input.rules.playoffs.teamCount)
  const playoffTeamCount = Math.max(0, Math.min(configured ?? Math.min(6, input.standings.length), input.standings.length))
  const completedWeeks = input.weeks.filter((week) => week.status === 'completed').length
  const seeds = input.standings.slice(0, playoffTeamCount).map((row) => ({
    seed: row.playoffSeed,
    rosterId: row.rosterId,
    displayName: row.displayName,
    record: recordString(row),
    winPct: row.winPct,
    pointsFor: row.pointsFor,
  }))
  const bubbleStart = Math.max(0, playoffTeamCount - 2)
  const bubbleEnd = Math.min(input.standings.length, playoffTeamCount + 2)
  return {
    playoffTeamCount,
    regularSeasonEndWeek: input.regularSeasonWeeks,
    playoffStartWeek: input.playoffStartWeek,
    qualificationLocked: completedWeeks >= input.regularSeasonWeeks,
    seeds,
    bubbleRosterIds: input.standings.slice(bubbleStart, bubbleEnd).map((row) => row.rosterId),
    tiebreakers: input.rules.playoffs.standingsTiebreakers ?? [],
  }
}

export function buildCanonicalScheduleRuntimeState(input: BuildScheduleInput): CanonicalScheduleRuntimeState {
  const currentWeek = Math.max(0, positiveInt(input.currentWeek) ?? 0)
  const status = normalizedStatus(input.status ?? input.rules.general.status ?? input.rules.general.lifecycleState ?? 'setup')
  const generated = Boolean(input.persistedMatchups?.length)
  const teams = input.teams.filter((team) => team.rosterId)
  const teamsById = new Map(teams.map((team) => [team.rosterId, team]))
  const generatedSchedule = generated
    ? null
    : generateCanonicalRegularSeasonSchedule({
        rules: input.rules,
        teams,
        totalWeeks: input.totalWeeks,
        playoffStartWeek: input.playoffStartWeek,
        regularSeasonWeeks: input.regularSeasonWeeks,
        now: input.now,
        divisionRivalsTwice: input.divisionRivalsTwice,
        gamesPerWeek: input.gamesPerWeek,
      })
  const resolvedShape = generatedSchedule
    ? { regularSeasonWeeks: generatedSchedule.regularSeasonWeeks, playoffStartWeek: generatedSchedule.playoffStartWeek, issues: [] as ScheduleRuntimeValidationIssue[] }
    : resolveScheduleShape(input.rules, input)
  const matchups = generatedSchedule
    ? generatedSchedule.matchups
    : materializePersistedMatchups(teamsById, input.persistedMatchups ?? [], Math.max(1, currentWeek || 1))
  const weeks = buildWeeks({
    matchups,
    regularSeasonWeeks: resolvedShape.regularSeasonWeeks,
    currentWeek: Math.max(1, currentWeek || 1),
    status,
  })
  const standings = buildCanonicalScheduleStandings({
    teams,
    matchups,
    rows: generated ? input.persistedMatchups : undefined,
    medianGame: input.medianGame,
    medianInPlayoffs: input.medianInPlayoffs,
    playoffStartWeek: resolvedShape.playoffStartWeek,
    byeMedianCredit: input.byeMedianCredit,
  })
  const validationIssues = [
    ...(generatedSchedule?.validationIssues ?? []),
    ...resolvedShape.issues,
    ...validateWeeks(teams, weeks, normalizeGamesPerWeek(input.gamesPerWeek)),
  ]
  const playoffQualificationSnapshot = buildPlayoffQualificationSnapshot({
    rules: input.rules,
    standings,
    regularSeasonWeeks: resolvedShape.regularSeasonWeeks,
    playoffStartWeek: resolvedShape.playoffStartWeek,
    weeks,
  })

  return {
    leagueId: input.rules.leagueId,
    rulesVersion: input.rules.version,
    generatedAtIso: (input.now ?? new Date()).toISOString(),
    season: input.rules.general.season,
    currentWeek,
    status,
    regularSeasonWeeks: resolvedShape.regularSeasonWeeks,
    playoffStartWeek: resolvedShape.playoffStartWeek,
    generated: matchups.length > 0,
    locked: weeks.length > 0 && weeks.every((week) => week.locked || week.status === 'completed'),
    teams,
    weeks,
    standings,
    playoffQualificationSnapshot,
    validationIssues,
  }
}

export type ScheduleWeekTransitionInput = {
  state: CanonicalScheduleRuntimeState
  action: 'open_week' | 'complete_week' | 'advance_week' | 'lock_schedule'
  week?: number | null
  draftCompleted: boolean
  rosterReady: boolean
  commissionerOverride?: boolean
  actorUserId?: string | null
}

export type ScheduleWeekTransitionResult =
  | {
      ok: true
      action: ScheduleWeekTransitionInput['action']
      nextStatus: string
      currentWeek: number
      lockedWeeks: number[]
      events: CanonicalLeagueRuntimeEvent[]
    }
  | {
      ok: false
      code:
        | 'DRAFT_NOT_COMPLETE'
        | 'INCOMPLETE_WEEK'
        | 'INVALID_WEEK'
        | 'ROSTER_NOT_READY'
        | 'SCHEDULE_NOT_GENERATED'
      message: string
    }

function weekHasIncompleteMatchups(week: CanonicalScheduleRuntimeWeek | undefined): boolean {
  if (!week) return true
  return week.matchups.some((matchup) => !matchup.bye && !matchupCompleted(matchup))
}

export function planCanonicalScheduleWeekTransition(
  input: ScheduleWeekTransitionInput,
): ScheduleWeekTransitionResult {
  if (!input.state.generated) {
    return { ok: false, code: 'SCHEDULE_NOT_GENERATED', message: 'Generate the regular season schedule before opening weeks.' }
  }
  if (!input.draftCompleted && !input.commissionerOverride) {
    return { ok: false, code: 'DRAFT_NOT_COMPLETE', message: 'Draft must be complete before the regular season can open.' }
  }
  if (!input.rosterReady && !input.commissionerOverride) {
    return { ok: false, code: 'ROSTER_NOT_READY', message: 'Rosters must be ready before the regular season can open.' }
  }

  if (input.action === 'lock_schedule') {
    return {
      ok: true,
      action: input.action,
      nextStatus: input.state.status,
      currentWeek: input.state.currentWeek,
      lockedWeeks: input.state.weeks.map((week) => week.week),
      events: [
        buildScheduleRuntimeEvent({
          leagueId: input.state.leagueId,
          type: 'schedule.locked',
          actorUserId: input.actorUserId,
          payload: { currentWeek: input.state.currentWeek },
        }),
      ],
    }
  }

  const requestedWeek = Math.max(1, positiveInt(input.week) ?? input.state.currentWeek ?? 1)
  if (requestedWeek > input.state.regularSeasonWeeks) {
    return { ok: false, code: 'INVALID_WEEK', message: 'Requested week is outside the regular season.' }
  }
  const week = input.state.weeks.find((entry) => entry.week === requestedWeek)

  if ((input.action === 'complete_week' || input.action === 'advance_week') && weekHasIncompleteMatchups(week) && !input.commissionerOverride) {
    return {
      ok: false,
      code: 'INCOMPLETE_WEEK',
      message: 'All non-bye matchups must be finalized before completing the week.',
    }
  }

  if (input.action === 'open_week') {
    return {
      ok: true,
      action: input.action,
      nextStatus: 'active',
      currentWeek: requestedWeek,
      lockedWeeks: input.state.weeks.filter((entry) => entry.week < requestedWeek).map((entry) => entry.week),
      events: [
        buildScheduleRuntimeEvent({
          leagueId: input.state.leagueId,
          type: 'schedule.week.opened',
          actorUserId: input.actorUserId,
          payload: { week: requestedWeek },
        }),
      ],
    }
  }

  const nextWeek = input.action === 'advance_week'
    ? Math.min(input.state.regularSeasonWeeks, requestedWeek + 1)
    : requestedWeek
  const nextStatus =
    input.action === 'advance_week' && requestedWeek >= input.state.regularSeasonWeeks
      ? 'regular_season_complete'
      : 'active'

  return {
    ok: true,
    action: input.action,
    nextStatus,
    currentWeek: nextWeek,
    lockedWeeks: input.state.weeks.filter((entry) => entry.week <= requestedWeek).map((entry) => entry.week),
    events: [
      buildScheduleRuntimeEvent({
        leagueId: input.state.leagueId,
        type: 'schedule.week.completed',
        actorUserId: input.actorUserId,
        payload: { week: requestedWeek },
      }),
      buildScheduleRuntimeEvent({
        leagueId: input.state.leagueId,
        type: 'standings.recalculated',
        actorUserId: input.actorUserId,
        payload: { throughWeek: requestedWeek },
      }),
      ...(input.action === 'advance_week' && nextWeek > requestedWeek
        ? [
            buildScheduleRuntimeEvent({
              leagueId: input.state.leagueId,
              type: 'schedule.week.opened',
              actorUserId: input.actorUserId,
              payload: { week: nextWeek },
            }),
          ]
        : []),
    ],
  }
}

export function buildScheduleRuntimeEvent(input: {
  leagueId: string
  type: CanonicalLeagueRuntimeEventType | string
  occurredAt?: Date | string | null
  actorUserId?: string | null
  payload?: Record<string, unknown>
}): CanonicalLeagueRuntimeEvent {
  return toCanonicalLeagueRuntimeEvent({
    leagueId: input.leagueId,
    eventType: input.type,
    createdAt: input.occurredAt,
    actorUserId: input.actorUserId ?? null,
    payload: input.payload ?? {},
  })
}

export function buildScheduleGeneratedEvents(input: {
  state: CanonicalScheduleRuntimeState
  regenerated?: boolean
  actorUserId?: string | null
}): CanonicalLeagueRuntimeEvent[] {
  const events: CanonicalLeagueRuntimeEvent[] = [
    buildScheduleRuntimeEvent({
      leagueId: input.state.leagueId,
      type: input.regenerated ? 'schedule.regenerated' : 'schedule.generated',
      actorUserId: input.actorUserId,
      payload: {
        weeks: input.state.regularSeasonWeeks,
        matchups: input.state.weeks.reduce((sum, week) => sum + week.matchups.filter((matchup) => !matchup.bye).length, 0),
        byes: input.state.weeks.reduce((sum, week) => sum + week.byeRosterIds.length, 0),
      },
    }),
  ]

  const divisionIds = new Set<string>()
  for (const week of input.state.weeks) {
    for (const matchup of week.matchups) {
      events.push(
        buildScheduleRuntimeEvent({
          leagueId: input.state.leagueId,
          type: matchup.bye ? 'schedule.bye.assigned' : 'matchup.created',
          actorUserId: input.actorUserId,
          payload: matchup.bye
            ? { week: matchup.week, rosterId: matchup.homeRosterId }
            : {
                week: matchup.week,
                matchupId: matchup.id,
                homeRosterId: matchup.homeRosterId,
                awayRosterId: matchup.awayRosterId,
                divisionGame: matchup.divisionGame,
              },
        }),
      )
      for (const divisionId of [matchup.homeDivisionId, matchup.awayDivisionId]) {
        if (divisionId) divisionIds.add(divisionId)
      }
    }
  }

  for (const divisionId of divisionIds) {
    events.push(
      buildScheduleRuntimeEvent({
        leagueId: input.state.leagueId,
        type: 'division.assigned',
        actorUserId: input.actorUserId,
        payload: { divisionId },
      }),
    )
  }

  events.push(
    buildScheduleRuntimeEvent({
      leagueId: input.state.leagueId,
      type: 'playoffs.qualification_snapshot.updated',
      actorUserId: input.actorUserId,
      payload: {
        playoffTeamCount: input.state.playoffQualificationSnapshot.playoffTeamCount,
        regularSeasonEndWeek: input.state.playoffQualificationSnapshot.regularSeasonEndWeek,
      },
    }),
  )

  return events
}
