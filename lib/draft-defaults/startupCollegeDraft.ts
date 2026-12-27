/**
 * A Devy or C2C league's startup draft: two drafts by default, one merged draft when the
 * commissioner turns it on (owner's rule, 2026-11-22: "c2c and devy league drafts should give the
 * commissioner the option to draft twice and should be on by default — the pro draft and the
 * college or devy draft. The commish can turn on a merged draft for both to run together, drafting
 * pro and college players in the same draft, but not by default").
 *
 *   separate (default)  the PRO draft runs first: every round pro-only. When it completes, the COLLEGE
 *                       draft opens: every round college-only, same order, same draft type. The league's
 *                       season starts after the college draft, not between the two.
 *   merged              one draft: its pro rounds first, then one college-only round per college seat.
 *
 * HOW LONG. One round per seat the draft fills, read from the league's SAVED roster (`startupDraftSeats`,
 * lib/draft/draftSettingsPolicy.ts), so every team leaves the startup with a full roster and nobody over the limit.
 * `planStartupDrafts` is the one place that turns seats into rounds: creation, a roster edit and the commissioner's
 * switch between one draft and two all call it.
 *
 * HOW. The draft engine already restricts a round by `DraftSession.devyConfig.devyRounds` /
 * `c2cConfig.collegeRounds` (lib/live-draft-engine/PickValidation.ts): a listed round is college-only,
 * an unlisted one pro-only. So the pro draft lists no rounds and the college draft lists all of them,
 * and no pick rule changes. The draft pool takes its side from the session's `draftModeLabel`
 * (`startup_pro` / `college`, lib/draft-room/getResolvedDraftPoolForLeague.ts), so the board and
 * auto-pick only offer players the round accepts.
 *
 * ONLY WHERE THE POOL SEPARATES. The pool splits pro from college for NFL and NBA leagues
 * (`mergeCollegePool`); a league whose sport is NCAAF or NCAAB keeps one draft, unchanged.
 *
 * The plan lives on `League.settings.startupCollegeDraft` from creation until the college draft opens.
 */

import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import type { StartupDraftSeats } from '@/lib/draft/draftSettingsPolicy'

export type StartupDraftMode = 'separate' | 'merged'

/** The first of the two drafts. Not a follow-up: it builds the lineup like any startup draft. */
export const STARTUP_PRO_DRAFT_LABEL = 'startup_pro'
/** The second: a follow-up draft, whose players are ADDED to the rosters the pro draft built. */
export const STARTUP_COLLEGE_DRAFT_LABEL = 'college'

export const STARTUP_COLLEGE_DRAFT_SETTINGS_KEY = 'startupCollegeDraft'

export type StartupCollegeDraftState = {
  mode: StartupDraftMode
  format: 'devy' | 'c2c'
  /** The roster's college seats: the college draft's length in separate mode, a merged draft's college-only rounds. */
  collegeRounds: number
  /** pending → the college draft opens when the pro draft completes; open → it has been created. */
  status: 'pending' | 'open'
}

/** Sports whose draft pool keeps pro and college players apart. */
const SEPARABLE_SPORTS = new Set(['NFL', 'NBA'])

export function supportsSeparateStartupDrafts(format: string | null | undefined, sport: string | null | undefined): boolean {
  const f = String(format ?? '').toLowerCase()
  return (f === 'devy' || f === 'c2c') && SEPARABLE_SPORTS.has(String(sport ?? '').toUpperCase())
}

/** The most rounds any draft may have (the Draft tab's own limit). */
const MAX_ROUNDS = 50
const seatCount = (n: unknown) => Math.min(MAX_ROUNDS, Math.max(0, Math.round(Number(n)) || 0))

export function readStartupCollegeDraft(settings: unknown): StartupCollegeDraftState | null {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[STARTUP_COLLEGE_DRAFT_SETTINGS_KEY] : null
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const mode = r.mode === 'merged' ? 'merged' : r.mode === 'separate' ? 'separate' : null
  const format = r.format === 'c2c' ? 'c2c' : r.format === 'devy' ? 'devy' : null
  if (!mode || !format) return null
  return {
    mode,
    format,
    // A stored 0 is a roster with no college seats: no college draft opens. Only a missing count falls back.
    collegeRounds: typeof r.collegeRounds === 'number' && Number.isFinite(r.collegeRounds) ? seatCount(r.collegeRounds) : 4,
    status: r.status === 'open' ? 'open' : 'pending',
  }
}

type RoundConfig = Record<string, unknown> | null

/** One startup draft's length and round restriction. */
type StartupDraftShape = { rounds: number; devyConfig: RoundConfig; c2cConfig: RoundConfig }

export type StartupDraftPlan = {
  state: StartupCollegeDraftState
  /** The first (or only) draft's shape. */
  first: StartupDraftShape & { draftModeLabel: string | null }
}

const roundList = (count: number) => Array.from({ length: count }, (_, i) => i + 1)
const lastRounds = (rounds: number, count: number) => roundList(count).map((n) => rounds - count + n)

/** The college-only rounds a draft lists, or null when it lists none at all (any player, any round). */
const collegeRoundsListed = (format: 'devy' | 'c2c', draft: { devyConfig?: unknown; c2cConfig?: unknown }): number[] | null => {
  const list = format === 'devy'
    ? (draft.devyConfig as { devyRounds?: unknown } | null | undefined)?.devyRounds
    : (draft.c2cConfig as { collegeRounds?: unknown } | null | undefined)?.collegeRounds
  return Array.isArray(list) ? list.map(Number) : null
}

const withCollegeRounds = (format: 'devy' | 'c2c', base: RoundConfig | undefined, list: number[]) =>
  format === 'devy'
    ? { devyConfig: { ...(base ?? {}), enabled: true, devyRounds: list }, c2cConfig: null }
    : { devyConfig: null, c2cConfig: { ...(base ?? {}), enabled: true, collegeRounds: list } }

/**
 * The startup draft(s) a Devy or C2C league runs, from the seats its roster has. Pure.
 *
 *   separate   a pro draft of `seats.pro` rounds, every one pro-only; `seats.college` rounds wait for the college draft
 *   merged     one draft of both, its last `seats.college` rounds college-only
 *
 * A roster past the 50-round limit gives up college rounds first: a missing pro is a hole in the starting lineup.
 */
export function planStartupDrafts(input: {
  format: 'devy' | 'c2c'
  seats: StartupDraftSeats
  devyConfig: RoundConfig | undefined
  c2cConfig: RoundConfig | undefined
  merged: boolean
}): StartupDraftPlan {
  const { format } = input
  const pro = Math.max(1, seatCount(input.seats.pro))
  const college = seatCount(input.seats.college)
  const base = format === 'devy' ? input.devyConfig : input.c2cConfig
  if (input.merged) {
    const rounds = Math.min(MAX_ROUNDS, pro + college)
    return {
      state: { mode: 'merged', format, collegeRounds: college, status: 'open' },
      first: { rounds, draftModeLabel: null, ...withCollegeRounds(format, base, lastRounds(rounds, rounds - pro)) },
    }
  }
  return {
    state: { mode: 'separate', format, collegeRounds: college, status: 'pending' },
    first: { rounds: pro, draftModeLabel: STARTUP_PRO_DRAFT_LABEL, ...withCollegeRounds(format, base, []) },
  }
}

/**
 * The startup draft a league is about to run, refitted to its roster after a roster edit. A commissioner who moved a
 * merged draft's college rounds somewhere else keeps them there while they still name one round per college seat.
 */
export function fitStartupDraftToSeats(state: StartupCollegeDraftState, draft: StartupDraftShape, seats: StartupDraftSeats): StartupDraftPlan {
  const { format } = state
  const plan = planStartupDrafts({ format, seats, devyConfig: draft.devyConfig, c2cConfig: draft.c2cConfig, merged: state.mode === 'merged' })
  if (state.mode !== 'merged') return plan
  const current = collegeRoundsListed(format, draft)
  const wanted = collegeRoundsListed(format, plan.first) ?? []
  const wasLast = (list: number[]) => {
    const last = lastRounds(draft.rounds, list.length)
    return [...list].sort((a, b) => a - b).every((round, i) => round === last[i])
  }
  if (!current || current.length !== wanted.length || wasLast(current) || current.some((round) => round < 1 || round > plan.first.rounds)) return plan
  return { ...plan, first: { ...plan.first, ...withCollegeRounds(format, format === 'devy' ? draft.devyConfig : draft.c2cConfig, current) } }
}

/**
 * A merged draft's college-only rounds are its LAST ones. When its length changes (a roster edit, the Draft tab), they
 * stay last: left where they were, one round fewer turned a college round into a missing one, and every team drafted one
 * pro too many. Null when nothing has to move: no list, or a list the commissioner put somewhere else.
 */
export function collegeRoundsAfterLengthChange(list: unknown, before: number, after: number): number[] | null {
  if (!Array.isArray(list) || list.length === 0 || list.length >= Math.min(before, after) || before === after) return null
  const trailing = roundList(list.length).map((n) => before - list.length + n)
  const sorted = list.map(Number).sort((a, b) => a - b)
  return trailing.every((round, i) => round === sorted[i]) ? roundList(list.length).map((n) => after - list.length + n) : null
}

/** The college draft's round restriction: every round college-only. */
export function collegeDraftRoundConfig(format: 'devy' | 'c2c', rounds: number, base: Record<string, unknown> | null | undefined) {
  return withCollegeRounds(format, base, roundList(rounds))
}

/**
 * What a draft's round lists become when only its LENGTH changes: a college draft is college-only throughout, and a
 * merged draft's college rounds stay last. Empty when nothing has to move (a pro draft lists none).
 */
export function roundListsAfterLengthChange(
  session: { draftModeLabel?: string | null; rounds: number; devyConfig?: unknown; c2cConfig?: unknown },
  rounds: number,
): { devyConfig?: Record<string, unknown>; c2cConfig?: Record<string, unknown> } {
  const college = isStartupCollegeDraft(session)
  if (session.draftModeLabel && !college) return {}
  const next = (list: number[] | null) =>
    college ? list && roundList(rounds) : collegeRoundsAfterLengthChange(list, session.rounds, rounds)
  const devyRounds = next(collegeRoundsListed('devy', session))
  const collegeRounds = next(collegeRoundsListed('c2c', session))
  return {
    ...(devyRounds ? { devyConfig: { ...(session.devyConfig as object), devyRounds } } : {}),
    ...(collegeRounds ? { c2cConfig: { ...(session.c2cConfig as object), collegeRounds } } : {}),
  }
}

/**
 * Which players one round of a draft takes: `college` only, `pro` only, or null for any player. The rule pick
 * validation applies (lib/live-draft-engine/PickValidation.ts), said once so auto-pick chooses from the same side.
 *
 * 🛑 A DEVY DRAFT WITH NO ROUND LIST TAKES ANY PLAYER; an EMPTY list makes every round pro-only. Reading the first as the
 * second refused every known college player in a college football Devy draft, which lists no rounds.
 */
export function draftRoundSide(
  session: { draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown } | null | undefined,
  round: number,
): 'pro' | 'college' | null {
  if (!session || session.draftModeLabel === ANNUAL_C2C_DRAFT) return null
  const listed = configOn(session.c2cConfig)
    ? collegeRoundsListed('c2c', session) ?? []
    : configOn(session.devyConfig) ? collegeRoundsListed('devy', session) : null
  return listed == null ? null : listed.includes(round) ? 'college' : 'pro'
}

/** Sports whose players are all college players: a Devy league in one has nobody to keep apart by round. */
const COLLEGE_SPORTS = new Set(['NCAAF', 'NCAAB'])

/**
 * Whether a league's Devy draft may list no devy rounds AT ALL, so it takes any player in any round (`draftRoundSide`):
 * a college-sport Devy league, whatever its draft holds now, and any draft already stored that way. The settings screens
 * show a missing list as an empty one, so a save that names no round has to be told which of the two it means.
 */
export function devyDraftMayListNoRounds(
  league: { format: string | null | undefined; sport: string | null | undefined },
  devyConfig: unknown,
): boolean {
  if (String(league.format ?? '').toLowerCase() === 'devy' && COLLEGE_SPORTS.has(String(league.sport ?? '').toUpperCase())) return true
  return Boolean(devyConfig && typeof devyConfig === 'object') && collegeRoundsListed('devy', { devyConfig }) == null
}

/** The pool side a startup draft's label calls for, or null for any other draft. */
export function poolTypeForStartupDraftLabel(
  label: string | null | undefined,
  league: { isC2C: boolean; isDevy: boolean },
): 'startup_pro' | 'startup_vet' | 'startup_college' | 'devy' | null {
  const l = String(label ?? '').toLowerCase()
  if (l === STARTUP_PRO_DRAFT_LABEL) return league.isC2C ? 'startup_pro' : league.isDevy ? 'startup_vet' : null
  if (l === STARTUP_COLLEGE_DRAFT_LABEL) return league.isC2C ? 'startup_college' : league.isDevy ? 'devy' : null
  return null
}

/**
 * A Devy league's college draft: every pick goes to a DEVY seat. Nothing drafted here fills a starting
 * spot (the pro draft built the lineup), so the lineup rules auto-pick applies to an ordinary draft, the
 * starter guard and a "need-based" pick, have nothing to read.
 *
 * Not a C2C league's college draft: its college players are set in a college lineup and score.
 */
export function isDevyCollegeDraft(
  session: { draftModeLabel?: string | null; devyConfig?: unknown } | null | undefined,
): boolean {
  return isStartupCollegeDraft(session) && configOn(session?.devyConfig)
}

/** The same, one round at a time: a merged Devy draft's college rounds fill DEVY seats too. */
export function isDevyCollegeRound(session: Parameters<typeof draftRoundSide>[0], round: number): boolean {
  if (isDevyCollegeDraft(session)) return true
  return !configOn(session?.c2cConfig) && configOn(session?.devyConfig) && draftRoundSide(session, round) === 'college'
}

const configOn = (config: unknown) => Boolean(config && typeof config === 'object' && (config as { enabled?: unknown }).enabled === true)

/**
 * The second of a two-draft startup, Devy or C2C: every round is college-only, so only the league's college
 * pool can be picked from. Anything that builds its own candidate list must build it from that pool.
 */
export function isStartupCollegeDraft(session: { draftModeLabel?: string | null } | null | undefined): boolean {
  return String(session?.draftModeLabel ?? '').toLowerCase() === STARTUP_COLLEGE_DRAFT_LABEL
}

/**
 * The season a yearly college draft belongs to (./yearlyCollegeDraft.ts), or null for a startup college draft and any
 * other draft. Both carry the `college` label: only a yearly one has a year on its config.
 */
export function yearlyCollegeDraftSeason(
  session: { draftModeLabel?: string | null; devyConfig?: unknown; c2cConfig?: unknown } | null | undefined,
): number | null {
  if (!isStartupCollegeDraft(session)) return null
  for (const config of [session?.devyConfig, session?.c2cConfig]) {
    const year = config && typeof config === 'object' ? (config as { annualSeason?: unknown }).annualSeason : null
    if (typeof year === 'number' && Number.isInteger(year)) return year
  }
  return null
}

/**
 * Which of a C2C league's two lineups one of its two startup drafts fills: the pro draft fills the pro lineup,
 * the college draft the campus one. Null for any other draft, a merged C2C draft included: there `draftRoundSide`
 * says which lineup each round fills.
 */
export function c2cStartupDraftSide(
  session: { draftModeLabel?: string | null; c2cConfig?: unknown } | null | undefined,
): 'pro' | 'college' | null {
  if (!configOn(session?.c2cConfig)) return null
  const label = String(session?.draftModeLabel ?? '').toLowerCase()
  return label === STARTUP_COLLEGE_DRAFT_LABEL ? 'college' : label === STARTUP_PRO_DRAFT_LABEL ? 'pro' : null
}

type SessionRow = {
  id: string
  draftModeLabel: string | null
  draftType: string
  teamCount: number
  slotOrder: unknown
  timerSeconds: number | null
  thirdRoundReversal: boolean
  reversalRound?: number | null
  sportType: string | null
  cpuAutoPick: boolean
  aiAutoPick: boolean
  devyConfig: unknown
  c2cConfig: unknown
}

type Tx = {
  league: {
    findUnique: (args: { where: { id: string }; select: { settings: true } }) => Promise<{ settings: unknown } | null>
    update: (args: { where: { id: string }; data: { settings: object } }) => Promise<unknown>
  }
  draftSession: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>
    create: (args: { data: Record<string, unknown> }) => Promise<{ id: string }>
  }
}

/**
 * When a separate-mode league's PRO draft completes, open its COLLEGE draft. Inside the completion
 * transaction, so a crash cannot leave the league with neither the next draft nor a season.
 *
 * Returns the new session's id, or null when this is not that moment (any other draft, merged mode,
 * already opened). The caller holds the season's lifecycle back while it returns an id.
 */
export async function openStartupCollegeDraftInTransaction(tx: Tx, leagueId: string, completed: SessionRow): Promise<string | null> {
  if (String(completed.draftModeLabel ?? '').toLowerCase() !== STARTUP_PRO_DRAFT_LABEL) return null
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const state = readStartupCollegeDraft(league?.settings)
  if (!state || state.mode !== 'separate' || state.status !== 'pending') return null
  // The commissioner removed every college seat: there is nothing for a college draft to fill.
  if (state.collegeRounds < 1) return null
  const existing = await tx.draftSession.count({ where: { leagueId, draftModeLabel: STARTUP_COLLEGE_DRAFT_LABEL } })
  if (existing > 0) return null
  const base = (state.format === 'devy' ? completed.devyConfig : completed.c2cConfig) as Record<string, unknown> | null
  const restrict = collegeDraftRoundConfig(state.format, state.collegeRounds, base)
  const created = await tx.draftSession.create({
    data: {
      leagueId,
      status: 'pre_draft',
      draftType: completed.draftType === 'auction' ? 'snake' : completed.draftType,
      rounds: state.collegeRounds,
      teamCount: completed.teamCount,
      timerSeconds: completed.timerSeconds,
      slotOrder: completed.slotOrder ?? [],
      sportType: completed.sportType,
      sessionKind: 'live',
      thirdRoundReversal: completed.thirdRoundReversal, reversalRound: completed?.reversalRound ?? null,
      cpuAutoPick: completed.cpuAutoPick,
      aiAutoPick: completed.aiAutoPick,
      draftModeLabel: STARTUP_COLLEGE_DRAFT_LABEL,
      ...(restrict.devyConfig ? { devyConfig: restrict.devyConfig } : {}),
      ...(restrict.c2cConfig ? { c2cConfig: restrict.c2cConfig } : {}),
    },
  })
  const settings = league?.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
  await tx.league.update({
    where: { id: leagueId },
    data: { settings: { ...settings, [STARTUP_COLLEGE_DRAFT_SETTINGS_KEY]: { ...state, status: 'open' } } },
  })
  return created.id
}

/**
 * The seats the startup draft as it stands would fill. Used in place of the roster's own when the commissioner set the
 * length by hand, or when no roster can be read. A merged football Devy draft made before 2026-12-24 lists no college
 * rounds: its length was its pro roster's alone.
 */
function seatsOfDraft(state: StartupCollegeDraftState, draft: StartupDraftShape): StartupDraftSeats {
  const listed = state.mode === 'merged' ? collegeRoundsListed(state.format, draft)?.length ?? 0 : 0
  return { pro: draft.rounds - listed, college: state.collegeRounds }
}

/**
 * The commissioner's switch between two drafts and one merged draft, before the startup draft has a pick:
 *
 *   separate → merged   the college rounds join the draft as its last rounds, college-only
 *   merged → separate   the draft becomes pro-only and the college draft is queued for afterwards
 *
 * `seats` are the saved roster's; null keeps the lengths the draft has now. Pure: takes the draft as it stands,
 * returns what to write.
 */
export function switchStartupDraftMode(
  state: StartupCollegeDraftState,
  draft: StartupDraftShape,
  to: StartupDraftMode,
  seats: StartupDraftSeats | null,
): StartupDraftPlan | null {
  if (state.mode === to) return null
  return planStartupDrafts({
    format: state.format,
    seats: seats ?? seatsOfDraft(state, draft),
    devyConfig: draft.devyConfig,
    c2cConfig: draft.c2cConfig,
    merged: to === 'merged',
  })
}

/** The startup draft's own rounds, and the college rounds: the college draft's when there are two, its college-only ones when merged. */
type StartupDraftLength = { rounds: number; college: number }
/** What the Draft tab's "merge the drafts" switch shows: the choice in force, and how long each one is. */
export type StartupDraftChoice = { mode: StartupDraftMode; separate: StartupDraftLength; merged: StartupDraftLength }

/** The choice in force as the draft stands, and the other exactly as `switchStartupDraftMode` would write it. Pure. */
export function startupDraftChoice(
  state: StartupCollegeDraftState,
  draft: StartupDraftShape,
  seats: StartupDraftSeats | null,
): StartupDraftChoice {
  const length = (s: StartupCollegeDraftState, d: StartupDraftShape): StartupDraftLength => ({
    rounds: d.rounds,
    college: s.mode === 'merged' ? collegeRoundsListed(s.format, d)?.length ?? 0 : s.collegeRounds,
  })
  const now = length(state, draft)
  const next = switchStartupDraftMode(state, draft, state.mode === 'merged' ? 'separate' : 'merged', seats)
  const other = next ? length(next.state, next.first) : now
  return { mode: state.mode, separate: state.mode === 'merged' ? other : now, merged: state.mode === 'merged' ? now : other }
}
