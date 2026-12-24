/**
 * King of the Hill: the season's crown record, as it is kept on the league.
 *
 * WHERE. `SpecialtyPhaseState.metadata.kingOfTheHill`, one object per league holding the season being
 * played. No table of its own: the record is small (one entry per week), it is read and written whole
 * under the league's crown lock, and a new season simply starts a new object (`season` is the key, so a
 * renewed league never inherits last year's King).
 *
 * WHAT IT IS FOR. Each week is decided ONCE. The entry written then is the answer forever: the chat
 * post, the King's bonus and the players a dethroned King loses are all carried out FROM the entry, so
 * a retry after a failure finishes the same decision and never makes a second one.
 *
 * Pure.
 */
import type { KothOutcome, KothReason } from './crown'
import type { KothCrownMode } from './rules'

export const KOTH_STATE_KEY = 'kingOfTheHill'
/** Champions of the seasons already played, newest last. Kept when a new season's record replaces the old one. */
export const KOTH_PAST_KEY = 'kingOfTheHillPast'
export const KOTH_PHASE = 'koth'
/** A release that keeps failing is given up on after this many tries, so the week's post still goes out. */
export const KOTH_DROP_MAX_ATTEMPTS = 8
const KOTH_PAST_LIMIT = 25

export type KothDropStatus = 'pending' | 'dropped' | 'skipped'

export type KothLedgerDrop = {
  playerId: string
  playerName: string
  position: string
  points: number
  status: KothDropStatus
  /** Why a planned drop did not happen (the player had already left the roster, or the release kept failing). */
  note?: string
  /** Failed tries so far. Absent until one fails. */
  attempts?: number
}

/**
 * The bonus the King scores for holding the crown, fixed when the week before it was decided.
 *
 * Regular season: `weeks` is the one week it is added to, as a score adjustment on his matchup
 * (`applied` once that write has happened). Playoffs: `round` is the playoff round it counts in; the
 * playoff scorer adds it to each week of that round, and nothing is written ahead of time.
 */
export type KothLedgerBonus = { rosterId: string; points: number; weeks: number[]; round?: number; applied?: boolean }

export type KothLedgerEntry = {
  /** The week decided. For a playoff round, its last week. */
  week: number
  phase: 'regular' | 'playoffs'
  /** Playoff rounds only. */
  round?: number
  weeks?: number[]
  mode: KothCrownMode
  outcome: KothOutcome
  reason: KothReason
  kingBefore: string | null
  kingAfter: string | null
  beatenBy: string | null
  kingScore: number | null
  topScore: number | null
  topScorer: string | null
  tiebreak: boolean
  /** The bonus `kingAfter` scores next, set when the week was decided. Null: no bonus, or nothing left to play. */
  bonus: KothLedgerBonus | null
  /** The players `kingBefore` loses for losing the crown. Empty when the penalty did not apply. */
  drops: KothLedgerDrop[]
  announced: boolean
  decidedAt: string
}

/** `announced`: league chat has been told. Absent on a record written before the flag existed. */
export type KothChampion = { rosterId: string; teamName: string; crownedAt: string; announced?: boolean }

/** One finished season, as the league remembers it once the next season has its own record. `rosterId`: the team's id in that season. */
export type KothPastKing = { season: number; rosterId: string | null; teamName: string; crownedAt: string }

export type KothSeasonState = {
  version: 1
  seasonId: string
  season: number
  /** The team wearing the crown now. Null before week 1 is decided. */
  king: string | null
  /** The week he took it. */
  kingSince: number | null
  /** The last week decided. 0 before the first. */
  lastDecidedWeek: number
  entries: KothLedgerEntry[]
  /** The playoff champion, crowned King of the Hill for the season. */
  champion: KothChampion | null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function emptyKothState(seasonId: string, season: number): KothSeasonState {
  return { version: 1, seasonId, season, king: null, kingSince: null, lastDecidedWeek: 0, entries: [], champion: null }
}

/**
 * The crown record for `seasonId`, from the league's phase-state metadata. Anything else — no record,
 * another season's record, a shape this code did not write — is a fresh season with no King.
 */
export function readKothState(metadata: unknown, seasonId: string, season: number): KothSeasonState {
  const raw = record(record(metadata)[KOTH_STATE_KEY])
  if (raw.version !== 1 || raw.seasonId !== seasonId || !Array.isArray(raw.entries)) return emptyKothState(seasonId, season)
  const entries = (raw.entries as unknown[]).filter((e): e is KothLedgerEntry => {
    const o = record(e)
    return typeof o.week === 'number' && typeof o.outcome === 'string' && Array.isArray(o.drops)
  })
  const champion = record(raw.champion)
  return {
    version: 1,
    seasonId,
    season,
    king: typeof raw.king === 'string' ? raw.king : null,
    kingSince: typeof raw.kingSince === 'number' ? raw.kingSince : null,
    lastDecidedWeek: typeof raw.lastDecidedWeek === 'number' ? raw.lastDecidedWeek : 0,
    entries,
    champion: typeof champion.rosterId === 'string'
      ? {
          rosterId: champion.rosterId,
          teamName: String(champion.teamName ?? 'Team'),
          crownedAt: String(champion.crownedAt ?? ''),
          ...(champion.announced === true ? { announced: true } : {}),
        }
      : null,
  }
}

/** The crown record the league holds now, whichever season it belongs to. Null when there is none. */
export function readKothRecord(metadata: unknown): KothSeasonState | null {
  const raw = record(record(metadata)[KOTH_STATE_KEY])
  if (typeof raw.seasonId !== 'string' || typeof raw.season !== 'number') return null
  return readKothState(metadata, raw.seasonId, raw.season)
}

/** The champions of seasons already played, oldest first. */
export function readKothPastKings(metadata: unknown): KothPastKing[] {
  const raw = record(metadata)[KOTH_PAST_KEY]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    const o = record(r)
    return typeof o.season === 'number' && typeof o.teamName === 'string'
      ? [{ season: o.season, rosterId: typeof o.rosterId === 'string' ? o.rosterId : null, teamName: o.teamName, crownedAt: String(o.crownedAt ?? '') }]
      : []
  })
}

/**
 * Phase-state metadata with the crown record written into it. Every other key is kept.
 *
 * When the record being replaced belongs to ANOTHER season that crowned a champion, that champion is
 * moved to the past-Kings list first. The league holds one season's record at a time, and without this
 * the first week of a new season would erase who won the last one.
 */
export function withKothState(metadata: unknown, state: KothSeasonState): Record<string, unknown> {
  const base = record(metadata)
  const previous = record(base[KOTH_STATE_KEY])
  const champion = record(previous.champion)
  let past = readKothPastKings(base)
  if (
    previous.version === 1 && previous.seasonId !== state.seasonId &&
    typeof previous.season === 'number' && typeof champion.rosterId === 'string'
  ) {
    const season = previous.season
    past = [...past.filter((p) => p.season !== season), {
      season, rosterId: champion.rosterId, teamName: String(champion.teamName ?? 'Team'), crownedAt: String(champion.crownedAt ?? ''),
    }].sort((a, b) => a.season - b.season).slice(-KOTH_PAST_LIMIT)
  }
  return { ...base, [KOTH_STATE_KEY]: state, ...(past.length > 0 ? { [KOTH_PAST_KEY]: past } : {}) }
}

/** The state after one more week is decided. */
export function appendKothEntry(state: KothSeasonState, entry: KothLedgerEntry): KothSeasonState {
  const moved = entry.kingAfter !== state.king
  return {
    ...state,
    king: entry.kingAfter,
    kingSince: moved ? entry.week : state.kingSince,
    lastDecidedWeek: Math.max(state.lastDecidedWeek, entry.week),
    entries: [...state.entries.filter((e) => e.week !== entry.week), entry].sort((a, b) => a.week - b.week),
  }
}

export function replaceKothEntry(state: KothSeasonState, entry: KothLedgerEntry): KothSeasonState {
  return { ...state, entries: state.entries.map((e) => (e.week === entry.week ? entry : e)) }
}

/**
 * The team that scores the crown bonus in `week`, and how much. The bonus was fixed when the week
 * before it was decided, so this is a lookup and never a new decision.
 */
export function kothBonusForWeek(state: KothSeasonState, week: number): { rosterId: string; points: number } | null {
  for (const entry of state.entries) {
    if (entry.bonus && entry.bonus.points > 0 && entry.bonus.weeks.includes(week)) {
      return { rosterId: entry.bonus.rosterId, points: entry.bonus.points }
    }
  }
  return null
}

/** The team that scores the crown bonus in playoff round `round`, and how much per week. */
export function kothBonusForRound(state: KothSeasonState, round: number): { rosterId: string; points: number } | null {
  for (const entry of state.entries) {
    if (entry.bonus && entry.bonus.points > 0 && entry.bonus.round === round) {
      return { rosterId: entry.bonus.rosterId, points: entry.bonus.points }
    }
  }
  return null
}

/** How many decided weeks in a row the King has held the crown. */
export function kothReignLength(state: KothSeasonState): number {
  if (!state.king) return 0
  let run = 0
  for (let i = state.entries.length - 1; i >= 0; i -= 1) {
    if (state.entries[i]!.kingAfter !== state.king) break
    run += 1
  }
  return run
}
