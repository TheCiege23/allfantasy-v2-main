export const PIRATE_PROTECTION_MIN = 2
export const PIRATE_PROTECTION_MAX = 5
export const PIRATE_CLAIM_TIMINGS = ['after_matchup', 'before_matchup'] as const
export type PirateClaimTiming = (typeof PIRATE_CLAIM_TIMINGS)[number]

export function isPirateClaimTiming(value: unknown): value is PirateClaimTiming {
  return PIRATE_CLAIM_TIMINGS.some((timing) => timing === value)
}

export const PIRATE_TRADE_POLICIES = ['protected_only', 'protected_only_always', 'open', 'disabled'] as const
export type PirateTradePolicy = (typeof PIRATE_TRADE_POLICIES)[number]

export function isPirateTradePolicy(value: unknown): value is PirateTradePolicy {
  return PIRATE_TRADE_POLICIES.some((policy) => policy === value)
}

export function isPirateProtectionLimit(value: number, previous?: number): boolean {
  return Number.isInteger(value) && (value === previous ||
    (value >= PIRATE_PROTECTION_MIN && value <= PIRATE_PROTECTION_MAX))
}

export function pirateClaimsEnabled(week: number, playoffStartWeek: number, rules: Pick<PirateRules, 'playoffClaims'>): boolean {
  return week < playoffStartWeek || rules.playoffClaims
}

export type PirateRules = {
  protectionLimit: number
  claimHours: number
  selectionHours: number
  overflowGraceHours: number
  playoffClaims: boolean
  tradePolicy: PirateTradePolicy
  claimTiming: PirateClaimTiming
  recoveryProtection: boolean
  stolenPlayersCanBeKept: boolean
  weeklyCommissionerSummary: boolean
  autoReverseScoreCorrections?: boolean
  protectionCarryover?: 'none' | 'previous_week'
  maxStealsPerSeason?: number
  stealCooldownWeeks?: number
  exchangeRequiresConsent?: boolean
  forfeitIllegalLineup: boolean
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback
}

export function isPirateLeague(league: { leagueType?: string | null; leagueVariant?: string | null }): boolean {
  return league.leagueType?.toLowerCase() === 'pirate' || league.leagueVariant?.toLowerCase() === 'pirate'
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
    tradePolicy: isPirateTradePolicy(merged.tradePolicy) ? merged.tradePolicy : 'protected_only',
    claimTiming: isPirateClaimTiming(merged.claimTiming) ? merged.claimTiming : 'after_matchup',
    recoveryProtection: merged.recoveryProtection === true,
    stolenPlayersCanBeKept: merged.stolenPlayersCanBeKept !== false,
    weeklyCommissionerSummary: merged.weeklyCommissionerSummary === true,
    autoReverseScoreCorrections: merged.autoReverseScoreCorrections === true,
    protectionCarryover: merged.protectionCarryover === 'previous_week' ? 'previous_week' : 'none',
    maxStealsPerSeason: boundedInteger(merged.maxStealsPerSeason, 0, 0, 100),
    stealCooldownWeeks: boundedInteger(merged.stealCooldownWeeks, 0, 0, 52),
    exchangeRequiresConsent: merged.exchangeRequiresConsent === true,
    forfeitIllegalLineup: merged.forfeitIllegalLineup !== false,
  }
}

export function protectedIds(set: { status: string; playerIds: unknown } | null | undefined): string[] {
  if (!set || set.status !== 'active' || !Array.isArray(set.playerIds)) return []
  return set.playerIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

export function isProtectionLocked(lockAt: Date | null, now = new Date()): boolean {
  // Missing schedule evidence never means the manager may edit indefinitely.
  return !lockAt || now.getTime() >= lockAt.getTime()
}

/** Never lengthen a configured one-hour window, even when lock is close. */
export function pirateDeadline(now: Date, hours: number, nextLock: Date | null) {
  const hour = 3_600_000
  const configured = now.getTime() + hours * hour
  const target = nextLock ? Math.max(now.getTime() + 2 * hour, nextLock.getTime() - 2 * hour) : configured
  return new Date(Math.min(configured, target))
}

export function resolvePirateReturn(
  claim: { status: string; offeredPlayerId: string | null; settledReturnPlayerId: string | null },
  decision: string | null | undefined,
  requiresConsent: boolean,
): string | null {
  if (claim.status === 'queued') return claim.settledReturnPlayerId
  if (decision !== undefined) return decision
  return claim.status === 'pending' && !requiresConsent ? claim.offeredPlayerId : null
}
