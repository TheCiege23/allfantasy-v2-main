export const PIRATE_PROTECTION_MIN = 2
export const PIRATE_PROTECTION_MAX = 5
export const PIRATE_CLAIM_TIMINGS = ['after_matchup', 'before_matchup'] as const
export type PirateClaimTiming = (typeof PIRATE_CLAIM_TIMINGS)[number]

export function isPirateClaimTiming(value: unknown): value is PirateClaimTiming {
  return PIRATE_CLAIM_TIMINGS.some((timing) => timing === value)
}

export const PIRATE_TRADE_POLICIES = ['protected_only', 'open', 'disabled'] as const
export type PirateTradePolicy = (typeof PIRATE_TRADE_POLICIES)[number]

export function isPirateTradePolicy(value: unknown): value is PirateTradePolicy {
  return PIRATE_TRADE_POLICIES.some((policy) => policy === value)
}

export function isPirateProtectionLimit(value: number, previous?: number): boolean {
  return Number.isInteger(value) && (value === previous ||
    (value >= PIRATE_PROTECTION_MIN && value <= PIRATE_PROTECTION_MAX))
}

/**
 * Where steals begin when playoff steals are switched on with the playoffs already under way: the first week of the
 * next round nobody has started, so every team can set locks first (owner decision, 2026-12-24). A null week means
 * no round was left. It holds for the season it was saved in; a renewed league plays its whole next postseason on.
 */
export type PiratePlayoffStart = { season: number; week: number | null }

type PlayoffStealRules = Pick<PirateRules, 'playoffClaims' | 'playoffClaimsFrom'>
type StealSeason = { season: number; playoffStartWeek: number }

/** This season's start point, or null when the whole postseason counts (or none of it does). */
export function piratePlayoffStart(rules: Partial<PlayoffStealRules>, season: number | null | undefined): PiratePlayoffStart | null {
  const from = rules.playoffClaims ? rules.playoffClaimsFrom : null
  return from && from.season === season ? from : null
}

export function pirateClaimsEnabled(week: number, season: StealSeason, rules: PlayoffStealRules): boolean {
  if (week < season.playoffStartWeek) return true
  if (!rules.playoffClaims) return false
  const from = piratePlayoffStart(rules, season.season)
  return !from || (from.week != null && week >= from.week)
}

/** The later playoff week steals come back in, while they are paused. Null when they are on, or over for the season. */
export function pirateStealsResumeWeek(week: number, season: StealSeason, rules: PlayoffStealRules): number | null {
  return pirateClaimsEnabled(week, season, rules) ? null : piratePlayoffStart(rules, season.season)?.week ?? null
}

/** Which playoff weeks count, when it is not the whole postseason. Null when there is nothing to explain. */
export function piratePlayoffStartNote(rules: Partial<PlayoffStealRules>, season: number | null | undefined): string | null {
  const from = piratePlayoffStart(rules, season)
  if (!from) return null
  return from.week == null
    ? 'Every playoff round has already started, so playoff steals begin next season.'
    : `Playoff steals count from Week ${from.week} on, so every team can set locks first.`
}

/** Ceilings for the optional balance rules. 0 turns either one off. */
export const PIRATE_MAX_STEALS_CEILING = 20
export const PIRATE_COOLDOWN_CEILING = 10

export type PirateRules = {
  protectionLimit: number
  claimHours: number
  selectionHours: number
  overflowGraceHours: number
  exchangeRequiresConsent?: boolean
  playoffClaims: boolean
  /** Set by the server, never by a request: see PiratePlayoffStart. Null is every playoff round. */
  playoffClaimsFrom: PiratePlayoffStart | null
  tradePolicy: PirateTradePolicy
  claimTiming: PirateClaimTiming
  recoveryProtection: boolean
  stolenPlayersCanBeKept: boolean
  weeklyCommissionerSummary: boolean
  forfeitIllegalLineup: boolean
  /** A manager who saves no locks keeps last week's. */
  keepLastWeekLocks: boolean
  /** A steal is undone between weeks when a scoring correction changes who won. */
  autoReverseCorrections: boolean
  /** Most steals a team may make in a season. 0 is no cap. */
  maxStealsPerSeason: number
  /** Weeks before a team may steal from the same team again. 0 is no wait. */
  stealCooldownWeeks: number
  /** The bottom third of the standings gets one more lock and the top third one fewer. */
  standingsLocks: boolean
}

/**
 * What a league created from now on starts with. Both jobs replace commissioner work (audit, December
 * 2026). An existing league reads them as off until its commissioner turns them on.
 */
export const NEW_PIRATE_LEAGUE_DEFAULTS = { keepLastWeekLocks: true, autoReverseCorrections: true } as const

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback
}

function readPlayoffStart(value: unknown): PiratePlayoffStart | null {
  const { season, week } = record(value)
  if (typeof season !== 'number' || !Number.isInteger(season)) return null
  return { season, week: typeof week === 'number' && Number.isInteger(week) ? week : null }
}

/** Picks trade in the draft room (lib/draft-defaults/DraftUISettingsResolver.ts), never in a league trade. */
export const PIRATE_PICKS_DRAFT_ROOM_ONLY = 'In Pirate leagues, draft picks can only be traded in the draft room.'

export function isPirateLeague(league: { leagueType?: string | null; leagueVariant?: string | null }): boolean {
  return league.leagueType?.toLowerCase() === 'pirate' || league.leagueVariant?.toLowerCase() === 'pirate'
}

/** Imported final scores are history. Only a new hosted season can award a steal. */
export function isPirateHistorySeason(settings: unknown, season: number): boolean {
  const through = record(record(settings).nativeConversion).pirateHistoryThrough
  return typeof through === 'number' && season <= through
}

export function readPirateRules(settings: unknown): PirateRules {
  const root = record(settings)
  const rules = record(record(record(root.conceptRules).extensions).pirate)
  const setup = record(record(root.conceptSetup).pirate)
  const direct = record(root.pirate)
  const merged = { ...direct, ...setup, ...rules }
  return {
    // Honor protection limits that were valid before the 2–5 creation and edit rule.
    protectionLimit: boundedInteger(merged.protectionLimit, 3, 1, 10),
    claimHours: boundedInteger(merged.claimHours, 24, 1, 72),
    selectionHours: boundedInteger(merged.selectionHours, 24, 1, 72),
    overflowGraceHours: boundedInteger(merged.overflowGraceHours, 24, 0, 72),
    playoffClaims: merged.playoffClaims === true,
    playoffClaimsFrom: merged.playoffClaims === true ? readPlayoffStart(merged.playoffClaimsFrom) : null,
    tradePolicy: isPirateTradePolicy(merged.tradePolicy) ? merged.tradePolicy : 'protected_only',
    claimTiming: isPirateClaimTiming(merged.claimTiming) ? merged.claimTiming : 'after_matchup',
    recoveryProtection: merged.recoveryProtection === true,
    stolenPlayersCanBeKept: merged.stolenPlayersCanBeKept !== false,
    exchangeRequiresConsent: merged.exchangeRequiresConsent === true,
    weeklyCommissionerSummary: merged.weeklyCommissionerSummary === true,
    forfeitIllegalLineup: merged.forfeitIllegalLineup !== false,
    keepLastWeekLocks: merged.keepLastWeekLocks === true,
    autoReverseCorrections: merged.autoReverseCorrections === true,
    maxStealsPerSeason: boundedInteger(merged.maxStealsPerSeason, 0, 0, PIRATE_MAX_STEALS_CEILING),
    stealCooldownWeeks: boundedInteger(merged.stealCooldownWeeks, 0, 0, PIRATE_COOLDOWN_CEILING),
    standingsLocks: merged.standingsLocks === true,
  }
}

/** The AF Commissioner rules, turned off. A create request cannot turn them on: the plan check lives on the settings save. */
export const PIRATE_PLAN_RULES_OFF = { maxStealsPerSeason: 0, stealCooldownWeeks: 0, standingsLocks: false } as const

/**
 * What a new Pirate League stores for its rules, in BOTH places they are read from.
 *
 * The create request's `conceptSetup` is checked and written to `settings.conceptSetup.pirate`. The preset engine
 * also copies the request, unchecked, into `settings.conceptRules.extensions`, and `readPirateRules` reads that
 * copy LAST. So with only the first place cleaned, a hand-made create request still switched on the AF Commissioner
 * rules (and the weekly summary) through the second. The same checked rules now go to both.
 */
export function newPirateLeagueRuleSettings(input: { conceptSetup: unknown; conceptRules: unknown; baseFormat: string }): {
  conceptSetup: { pirate: Record<string, unknown> }
  conceptRules: Record<string, unknown>
} {
  const pirate: Record<string, unknown> = {
    ...readPirateRules({ pirate: NEW_PIRATE_LEAGUE_DEFAULTS, conceptSetup: input.conceptSetup }),
    baseFormat: input.baseFormat,
    weeklyCommissionerSummary: false,
    playoffClaimsFrom: null,
    ...PIRATE_PLAN_RULES_OFF,
  }
  const conceptRules = record(input.conceptRules)
  return { conceptSetup: { pirate }, conceptRules: { ...conceptRules, extensions: { ...record(conceptRules.extensions), pirate } } }
}

export function protectedIds(set: { status: string; playerIds: unknown } | null | undefined): string[] {
  if (!set || set.status !== 'active' || !Array.isArray(set.playerIds)) return []
  return set.playerIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

export function isProtectionLocked(lockAt: Date | null, now = new Date()): boolean {
  // Missing schedule evidence never means the manager may edit indefinitely.
  return !lockAt || now.getTime() >= lockAt.getTime()
}

/** The optional rules a manager needs to know about, in plain words. Empty when a league uses none. */
export function pirateHouseRuleLines(rules: Partial<PirateRules>): string[] {
  const steals = rules.maxStealsPerSeason ?? 0
  const wait = rules.stealCooldownWeeks ?? 0
  return [
    rules.keepLastWeekLocks ? 'If you don’t choose locks, last week’s stay on.' : '',
    rules.autoReverseCorrections ? 'If a scoring correction changes who won, the steal is undone.' : '',
    steals ? `Each team can steal ${steals} ${steals === 1 ? 'player' : 'players'} a season.` : '',
    wait ? `Wait ${wait} ${wait === 1 ? 'week' : 'weeks'} before stealing from the same team again.` : '',
    rules.standingsLocks ? 'From week 4, the bottom third of the standings gets one more lock and the top third gets one fewer.' : '',
  ].filter(Boolean)
}
