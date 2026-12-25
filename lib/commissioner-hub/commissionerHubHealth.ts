import type { UserLeague } from '@/app/dashboard/types'
import { prisma } from '@/lib/prisma'
import { commissionerActivityRules, isManagerInactive, MANAGER_IDLE_MS } from './activityRules'
import { readEliminatedTeamsByLeague, type EliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { regularSeasonWeeks } from '@/lib/core-app/seasonTimeline'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { monitorLeagueHealth, type OverallStatus } from '@/lib/league-health/league-health-engine'
import { disputeHealthSignals, readDisputes } from '@/lib/disputes/disputeStore'
import { shouldRunCommissionerHealthShadow, shouldRunCommissionerHealthLive, runCommissionerHealthShadow } from '@/lib/decision-os/commissioner-health/shadow'
import { getDecisionShadowScopeFilters } from '@/lib/decision-os/core/shadow'
import { toCommissionerHealthCard, type CommissionerHealthCard } from '@/lib/decision-os/commissioner-health/healthCardAdapter'
import { emitLiveTelemetry } from '@/lib/decision-os/core/parity'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { readRequiredStarterCount } from '@/lib/commissioner-hub/requiredStarters'
import { getCanonicalNflDataCoverage } from '@/lib/nfl-data-foundation/nflDataCoverage'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { loadOwnerLastActions, type OwnerActionRoster } from '@/lib/commissioner-hub/ownerLastAction'
import { isPirateLeague } from '@/lib/pirate/rules'
// From the module rather than the behavioral barrel: the barrel re-exports the whole
// subsystem and this file needs exactly one provider from it.
import { realDataProvider } from '@/lib/decision-os/behavioral/api/real-data-provider'
import type { CanonicalNflDataCoverage } from '@/lib/nfl-data-foundation/types'
import { dynastyAlertLines, type DynastyHealthSignals } from '@/lib/commissioner-hub/dynastyHealthSignals'
import { loadDynastySignalsByLeague } from '@/lib/commissioner-hub/dynastyHealthReads'

export type CommissionerHealthDataConfidence = 'high' | 'medium' | 'low'
export type CommissionerHealthDataSource = 'database' | 'dashboard-fallback'
export type CommissionerHealthActionTone = 'standard' | 'warning' | 'danger'

export type CommissionerHealthAction = {
  key:
    | 'force_lineup'
    | 'force_add_drop'
    | 'adjust_scores'
    | 'reverse_trade'
    | 'process_waivers'
    | 'lock_rosters'
    | 'unlock_rosters'
    | 'settings'
  label: string
  description: string
  href: string
  enabled: boolean
  requiresConfirmation: boolean
  tone: CommissionerHealthActionTone
  disabledReason?: string
}

export type CommissionerAssistantQuestion = {
  key:
    | 'missed_lineups'
    | 'injuries'
    | 'inactive_owners'
    | 'waiver_run'
    | 'league_update'
  label: string
  prompt: string
  answer: string
}

export type CommissionerLeagueHealthMetrics = {
  inactiveTeams: number
  missedLineups: number
  tradeActivity: number
  waiverActivity: number
  leagueEngagement: number
  commissionerActions: number
  pendingWaiverClaims: number
  pendingTrades: number
  openAiAlerts: number
  chatMessagesLast7Days: number
  activeManagers: number
  injuredStarters: number
  lineupSubmissionRate: number | null
  projectionCoveragePct: number
  lowConfidenceProjectionStarters: number
  /** Pirate leagues: teams that made their own Pirate move in the last 7 days. Null for every other league, or unread. */
  pirateActiveTeams: number | null
}

export type CommissionerLeagueHealthSnapshot = {
  leagueId: string
  leagueName: string
  sport: string
  leagueType: string
  season: number | string | null
  status: string | null
  teamCount: number
  currentWeek: number
  generatedAt: string
  source: CommissionerHealthDataSource
  dataConfidence: CommissionerHealthDataConfidence
  /**
   * A league AllFantasy runs. Its "inactive" reads the manager's own last action — the clock the inactive flag is
   * graded on — so only here does the flag's graded record describe this league's flag (2026-11-20).
   */
  nativeLeague?: boolean
  healthScore: number
  /**
   * Passed through verbatim from `monitorLeagueHealth` — this file computes none of it.
   *
   * ⚠ IT MEASURES ACTIVITY (transactions, chat, lineup submission), and since 6.1 its base is
   * scaled by active-manager share rather than granted — so it CAN now reach 0, where it used to
   * floor at 30. A fully-staffed league is unchanged. See the full note on
   * `LeagueHealthResult.engagementScore` in `lib/league-health/league-health-engine.ts`.
   *
   * ⚠ IT IS STILL A DIFFERENT QUESTION from `leagueEngagementScore` in
   * `lib/decision-os/behavioral/league-intelligence.ts` — throughput versus people. They now
   * agree at 0 on a dormant league, which is the gap 6.1 closed, but they will still diverge on
   * a league that is fully staffed and silent, or half-empty and busy. Do not treat them as
   * interchangeable just because the worst case lines up.
   *
   * 🛑 NINE UI SURFACES READ THIS FIELD and label it "Activity" in five languages
   * (`dashboard.warroom.commissionerHQ.health.engagementScore`, relabeled by 6.1's Engagement→
   * Activity rename — the key name stayed `engagement`/`engagementScore` on purpose; only the
   * human-facing text moved). The behavioural score reaches
   * ZERO surfaces. So 6.1's "collapse the scorers, keep the behavioural one" is not a swap —
   * it would repoint every one of those dashboards at a different question.
   */
  engagementScore: number
  /**
   * The inputs the fairness and sustainability scores were computed from (2026-12-02), so the league-health meter's
   * "why" can name them instead of re-deriving them (a second derivation is how two numbers drift apart).
   */
  scoreInputs?: {
    waiverType: string
    tradeReviewProcess: string
    abandonedTeams: number
    disputeCount: number
    unresolvedDisputes: number
    departureSignals: number
    /** Teams whose manager's activity was read. 0 = nobody's was, so "0 active" is not a finding. */
    managersMeasured?: number
  }
  /**
   * PARTICIPATION — how many managers are still playing, and how deeply (6.1 step A).
   *
   * The other question. `engagementScore` above measures throughput; this measures people, from
   * `deriveLeagueBehavioralIntelligence`. D10 chose this one as the answer to "is my league
   * healthy", and this field is how a surface can adopt it.
   *
   * 🛑 NULL MEANS UNKNOWN AND NEVER ZERO, WHICH IS THE WHOLE REASON IT IS NULLABLE.
   * Measured: given no events at all, the derivation returns `leagueEngagementScore: 0`,
   * `tier: 'dormant'`, `retentionRisk: 'critical'` — an absence of data rendered as a confident
   * death sentence. That is the `devyValueBoard` failure this plan opens with (zero-not-null for
   * 1,455 of 1,718 players, so 85% of a board read as "worthless"). So the loader refuses unless
   * `completeness > 0` and at least one manager is known, and a surface that renders this must
   * treat null as "we do not know" rather than substituting the activity score silently.
   *
   * ⚠ IT IS OFF BY DEFAULT. `getLeagueIntelligence` costs FOUR prisma queries per league, and the
   * `isLive` block below records that this repo has already taken a production Postgres OOM
   * (53200) from an unbounded per-league fan-out. So it is gated on
   * `COMMISSIONER_PARTICIPATION_ENABLED` and runs with bounded concurrency — never one promise
   * per league.
   */
  participation: {
    /** 0–100. Participation breadth 50 % + average manager depth 50 %. */
    score: number
    /** elite | active | moderate | passive | dormant, derived from the same inputs. */
    tier: string
    activeManagers: number
    totalManagers: number
    /** 0–100 honest coverage of the events behind it. Carried so a surface can caveat. */
    completeness: number
  } | null
  fairnessScore: number
  sustainabilityScore: number
  overallStatus: OverallStatus
  healthTrend: string
  /**
   * The engine's own confidence in this score, 0-100, distinct from
   * `dataConfidence` above: `dataConfidence` says whether anyone has READ this
   * league, `confidencePct` says how much of the sample the engine actually had
   * once it did. 11b renders it beside the headline number because a computed
   * signal never ships as a bare figure.
   */
  confidencePct: number
  /**
   * ⚠ RISK SCORES READ IN THE OPPOSITE DIRECTION FROM THE HEALTH SCORES ABOVE.
   * 45 sustainability is middling; 45 churn risk is bad. `monitorLeagueHealth`
   * has always returned these three and this builder always dropped them, which
   * left 11b's risk row with nothing real to render.
   */
  churnRiskScore: number
  disputeRiskScore: number
  abandonmentRiskScore: number
  summary: string
  metrics: CommissionerLeagueHealthMetrics
  alerts: string[]
  recommendations: string[]
  actions: CommissionerHealthAction[]
  assistantQuestions: CommissionerAssistantQuestion[]
  nflDataCoverage?: CanonicalNflDataCoverage | null
  /**
   * Dynasty-only signals (pick balance, taxi squads over their limit) — ./dynastyHealthSignals.ts.
   *
   * ⚠ THE KEY IS ABSENT, NOT NULL, ON EVERY OTHER LEAGUE, and absent everywhere unless the caller
   * passed `dynastySignals: true`. A redraft league's snapshot is therefore exactly what it was
   * before this field existed. When present, its measured findings are also in `alerts`, which is
   * what the health decision — and through it Chimmy's commissioner grounding — reads.
   */
  dynasty?: DynastyHealthSignals
  decisionOsShadow?: {
    decisionId: string
    parityPassed: boolean | null
    card: CommissionerHealthCard
  } | null
}

type CountMap = Map<string, number>

type RosterHealthRow = {
  id?: string | null
  platformUserId?: string | null
  /** The manager running the team when it is not `platformUserId` (multi-team managers). */
  managerUserId?: string | null
  redraftRosterId?: string | null
  playerData?: unknown
  settings?: unknown
}

type LeagueHealthRow = {
  id: string
  /**
   * When this league was last read from its source platform. `null` means NEVER —
   * not "recently". The confidence ladder below depends on this being present; without
   * it the engine cannot tell a healthy league from one nobody has ever looked at.
   */
  lastSyncedAt?: Date | string | null
  /** The source platform; a league AllFantasy runs is written live and never "syncs". */
  platform?: string | null
  name?: string | null
  sport?: string | null
  season?: number | string | null
  leagueSize?: number | null
  teamCount?: number | null
  status?: string | null
  lifecycleState?: string | null
  leagueType?: string | null
  isDynasty?: boolean | null
  /** Best ball columns: a native Classic Best Ball league carries these, never `settings.best_ball`. */
  bestBallMode?: boolean | null
  leagueVariant?: string | null
  bbTradesEnabled?: boolean | null
  bbWaiversEnabled?: boolean | null
  bbFaEnabled?: boolean | null
  guillotineMode?: boolean | null
  scoring?: string | null
  settings?: unknown
  starters?: unknown
  waiverType?: string | null
  tradeReviewHours?: number | null
  playoffTeams?: number | null
  lockAllMoves?: boolean | null
  rosters?: RosterHealthRow[]
}

export type CommissionerHealthBuildInput = {
  league: LeagueHealthRow
  now?: Date
  source?: CommissionerHealthDataSource
  nflDataCoverage?: CanonicalNflDataCoverage | null
  /**
   * `Roster.id` of the teams a chopped league has eliminated (lib/guillotine/eliminatedTeams.ts).
   * They are out of the league, so they count as neither inactive nor a missed lineup.
   */
  eliminatedRosterIds?: ReadonlySet<string>
  eliminationEligibilityKnown?: false
  managerActions?: ReadonlyMap<string, Date | null>
  importedActivity?: { active: number; inactive: number } | null
  counts?: Partial<{
    tradeActivity: number
    pendingTrades: number
    waiverActivity: number
    pendingWaiverClaims: number
    chatMessagesLast7Days: number
    commissionerActions: number
    openAiAlerts: number
    /** Pirate leagues: teams with their own Pirate move in the window. Absent = unread, which is not zero. */
    pirateActiveTeams: number
  }>
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/**
 * How long a roster must sit untouched before its manager counts as inactive.
 *
 * ⚠ EXPORTED SO `managerHealth.ts` CANNOT DRIFT FROM IT. This surface reports an
 * aggregate ("2 inactive teams") and the per-manager table names the individuals;
 * if the two use different windows, the table shows three names under a headline
 * that says two, and neither number can be trusted again.
 */
export const INACTIVE_AFTER_MS = MANAGER_IDLE_MS

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function numberOr(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function positiveInt(value: unknown, fallback = 0): number {
  return Math.max(0, Math.floor(numberOr(value, fallback)))
}

function readCurrentWeek(settings: unknown): number {
  const s = asRecord(settings)
  return Math.max(1, positiveInt(s.currentWeek ?? s.current_week ?? s.week, 1))
}

function countIds(raw: unknown): number {
  if (!raw) return 0
  if (Array.isArray(raw)) return raw.filter(Boolean).length
  const obj = asRecord(raw)
  if (Array.isArray(obj.players)) return obj.players.filter(Boolean).length
  return Object.keys(obj).length
}

function countRosterPlayers(playerData: unknown): number {
  if (Array.isArray(playerData)) return countIds(playerData)
  const data = asRecord(playerData)
  if (Array.isArray(data.players)) return countIds(data.players)
  const sections = getNormalizedLineupSections(playerData)
  const sectionCount =
    sections.starters.length +
    sections.bench.length +
    sections.ir.length +
    sections.taxi.length +
    sections.devy.length
  if (sectionCount > 0) return sectionCount
  return countIds(data.starters) + countIds(data.reserve) + countIds(data.taxi) + countIds(data.devy)
}

function countStarters(playerData: unknown): number {
  const sections = getNormalizedLineupSections(playerData)
  if (sections.starters.length > 0) return sections.starters.length
  const data = asRecord(playerData)
  return countIds(data.starters)
}

function starterRows(playerData: unknown): Array<Record<string, unknown>> {
  const sections = getNormalizedLineupSections(playerData)
  if (sections.starters.length > 0) return sections.starters
  const data = asRecord(playerData)
  const raw = data.starters
  if (!Array.isArray(raw)) return []
  return raw.map((item) => asRecord(item)).filter((item) => Object.keys(item).length > 0)
}

function isInjuryRisk(status: unknown): boolean {
  const normalized = String(status ?? '').trim().toLowerCase()
  return Boolean(normalized) && (
    normalized.includes('out') ||
    normalized.includes('ir') ||
    normalized.includes('questionable') ||
    normalized.includes('doubtful') ||
    normalized.includes('injured') ||
    normalized === 'q' ||
    normalized === 'd'
  )
}

function hasProjectionSignal(row: Record<string, unknown>): boolean {
  const candidates = [
    row.weekProjection,
    row.projectedPoints,
    row.projected,
    row.projection,
    row.fantasyPointsPerGame,
  ]
  const nested = asRecord(asRecord(row.normalizedProjections).allFantasyProjection)
  candidates.push(nested.weeklyProjection)
  return candidates.some((value) => numberOr(value, NaN) > 0)
}

function isLowConfidenceProjection(row: Record<string, unknown>): boolean {
  const nested = asRecord(asRecord(row.normalizedProjections).allFantasyProjection)
  const level = String(row.projectionConfidenceLevel ?? nested.confidenceLevel ?? '').toLowerCase()
  const score = numberOr(row.projectionConfidenceScore ?? nested.confidenceScore, 100)
  return level === 'low' || score < 58
}

function countProjectionSignals(rosters: RosterHealthRow[]): {
  starters: number
  withProjection: number
  lowConfidence: number
} {
  let starters = 0
  let withProjection = 0
  let lowConfidence = 0
  for (const roster of rosters) {
    for (const row of starterRows(roster.playerData)) {
      starters += 1
      if (hasProjectionSignal(row)) withProjection += 1
      if (hasProjectionSignal(row) && isLowConfidenceProjection(row)) lowConfidence += 1
    }
  }
  return { starters, withProjection, lowConfidence }
}

function countInjuredStarters(rosters: RosterHealthRow[]): number {
  return rosters.reduce((sum, roster) => {
    const rows = starterRows(roster.playerData)
    return sum + rows.filter((row) => {
      const status = row.injuryStatus ?? row.injury_status ?? row.status
      return isInjuryRisk(status)
    }).length
  }, 0)
}

function countMissedLineups(rosters: RosterHealthRow[], requiredStarters: number): number {
  return rosters.filter((roster) => {
    const rosterPlayerCount = countRosterPlayers(roster.playerData)
    if (rosterPlayerCount === 0) return true
    const starterCount = countStarters(roster.playerData)
    return requiredStarters > 0 ? starterCount < requiredStarters : starterCount === 0
  }).length
}

function resolveTeamCount(league: LeagueHealthRow, rosters: RosterHealthRow[]): number {
  return (
    positiveInt(league.teamCount, 0) ||
    positiveInt(league.leagueSize, 0) ||
    rosters.length ||
    12
  )
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function countMapValue(map: CountMap | undefined, leagueId: string): number {
  return map?.get(leagueId) ?? 0
}

function getCountFromGroupRow(row: Record<string, unknown>): number {
  const count = row._count
  if (typeof count === 'number') return count
  const countObj = asRecord(count)
  return positiveInt(countObj._all ?? countObj.leagueId, 0)
}

function rowsToCountMap(rows: unknown[]): CountMap {
  const map = new Map<string, number>()
  for (const row of rows) {
    const obj = asRecord(row)
    const leagueId = typeof obj.leagueId === 'string' ? obj.leagueId : ''
    if (!leagueId) continue
    map.set(leagueId, getCountFromGroupRow(obj))
  }
  return map
}

async function safeGroupCount(
  model: unknown,
  where: Record<string, unknown>,
): Promise<CountMap> {
  const modelClient = asRecord(model)
  if (typeof modelClient.groupBy !== 'function') return new Map()
  try {
    const rows = await modelClient.groupBy({
      by: ['leagueId'],
      where,
      _count: { _all: true },
    })
    return rowsToCountMap(Array.isArray(rows) ? rows : [])
  } catch {
    return new Map()
  }
}

function buildActions(
  leagueId: string,
  lockAllMoves: boolean,
  pendingWaiverClaims: number,
  pendingTrades: number,
): CommissionerHealthAction[] {
  const base = `/league/${encodeURIComponent(leagueId)}`
  return [
    {
      key: 'force_lineup',
      label: 'Force Lineup',
      description: 'Review illegal or empty starters and apply commissioner lineup corrections.',
      href: `${base}?tab=Commissioner`,
      enabled: true,
      requiresConfirmation: true,
      tone: 'warning',
    },
    {
      key: 'force_add_drop',
      label: 'Force Add/Drop',
      description: 'Open player and roster tools for commissioner roster correction.',
      href: `${base}?tab=Players`,
      enabled: true,
      requiresConfirmation: true,
      tone: 'warning',
    },
    {
      key: 'adjust_scores',
      label: 'Adjust Scores',
      description: 'Open matchup controls for score review and audited corrections.',
      href: `${base}?tab=Matchups`,
      enabled: true,
      requiresConfirmation: true,
      tone: 'danger',
    },
    {
      key: 'reverse_trade',
      label: 'Reverse Trade',
      description: 'Review pending and completed trade records before any reversal.',
      href: `${base}?tab=Trades`,
      enabled: pendingTrades > 0,
      requiresConfirmation: true,
      tone: 'danger',
      disabledReason: pendingTrades > 0 ? undefined : 'No pending trade activity detected.',
    },
    {
      key: 'process_waivers',
      label: 'Process Waivers',
      description: 'Open waiver controls and process queued claims when ready.',
      href: `${base}?tab=Waivers`,
      enabled: pendingWaiverClaims > 0,
      requiresConfirmation: true,
      tone: 'warning',
      disabledReason: pendingWaiverClaims > 0 ? undefined : 'No pending waiver claims detected.',
    },
    {
      key: lockAllMoves ? 'unlock_rosters' : 'lock_rosters',
      label: lockAllMoves ? 'Unlock all roster moves' : 'Lock all roster moves',
      description: lockAllMoves
        ? 'Open commissioner settings to re-enable roster moves.'
        : 'Open commissioner settings to pause roster moves.',
      href: `${base}?tab=Settings&settingsTab=${encodeURIComponent('Commissioner Controls')}`,
      enabled: true,
      requiresConfirmation: true,
      tone: lockAllMoves ? 'standard' : 'warning',
    },
    {
      key: 'settings',
      label: 'Settings',
      description: 'Review scoring, roster, waiver, and trade settings.',
      href: `${base}?tab=Settings`,
      enabled: true,
      requiresConfirmation: false,
      tone: 'standard',
    },
  ]
}

function buildAssistantQuestions(args: {
  leagueName: string
  metrics: CommissionerLeagueHealthMetrics
  summary: string
}): CommissionerAssistantQuestion[] {
  const { leagueName, metrics, summary } = args
  const lineupAnswer = metrics.missedLineups === 0
    ? 'No missed lineup risk detected from the latest roster snapshots.'
    : `${metrics.missedLineups} team${metrics.missedLineups === 1 ? '' : 's'} need lineup attention.`
  const inactiveAnswer = metrics.inactiveTeams === 0
    ? 'No inactive owner risk detected from roster ownership and update timestamps.'
    : `${metrics.inactiveTeams} team${metrics.inactiveTeams === 1 ? ' is' : 's are'} inactive or stale.`
  const waiverAnswer = metrics.pendingWaiverClaims > 0
    ? `${metrics.pendingWaiverClaims} pending claim${metrics.pendingWaiverClaims === 1 ? '' : 's'} are queued. A waiver run is worth reviewing.`
    : 'No pending waiver claims are waiting right now.'

  return [
    {
      key: 'missed_lineups',
      label: "Who hasn't set lineups?",
      prompt: `Who has not set lineups in ${leagueName}?`,
      answer: lineupAnswer,
    },
    {
      key: 'injuries',
      label: 'Who has the most injuries?',
      prompt: `Which teams in ${leagueName} have the most injury risk?`,
      answer: metrics.injuredStarters > 0
        ? `${metrics.injuredStarters} injured or questionable starter signal${metrics.injuredStarters === 1 ? '' : 's'} detected.`
        : 'No injured starter signals detected in current lineup rows.',
    },
    {
      key: 'inactive_owners',
      label: "Which owners haven't logged in?",
      prompt: `Which owners in ${leagueName} look inactive?`,
      answer: inactiveAnswer,
    },
    {
      key: 'waiver_run',
      label: 'Suggest waiver run now.',
      prompt: `Should I run waivers now for ${leagueName}?`,
      answer: waiverAnswer,
    },
    {
      key: 'league_update',
      label: 'Generate league update.',
      prompt: `Generate a weekly commissioner update for ${leagueName}.`,
      answer: summary,
    },
  ]
}

/**
 * A league that has not been read within this many days has missed at least one full scoring
 * period in-season. Its numbers may still be right, but nobody has checked -- `medium`, never
 * `high`.
 */
const STALE_SYNC_DAYS = 7

/** Parse a Date | ISO string | null into a valid Date, or null. Never throws, never guesses. */
function toOptionalDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

export function buildCommissionerHealthSnapshot(
  input: CommissionerHealthBuildInput,
): CommissionerLeagueHealthSnapshot {
  const now = input.now ?? new Date()
  const league = input.league
  const rosters = Array.isArray(league.rosters) ? league.rosters : []
  const teamCount = resolveTeamCount(league, rosters)
  /*
   * 🛑 A CHOPPED TEAM IS OUT OF THE LEAGUE, NOT INACTIVE (2026-11-20). Its roster is released and its
   * manager can do nothing, so it read as an inactive team AND a missed lineup, and a chopped league
   * halfway through its season scored as half-abandoned. The league's live teams are the ones judged.
   */
  const eliminated = input.eliminatedRosterIds
  const liveRosters = eliminated?.size ? rosters.filter((roster) => !eliminated.has(roster.id ?? '') && !eliminated.has(roster.redraftRosterId ?? '')) : rosters
  const liveTeamCount = Math.max(0, teamCount - (rosters.length - liveRosters.length))
  const rules = commissionerActivityRules(league)
  const requiredStarters = readRequiredStarterCount(league)
  const eligibilityKnown = input.eliminationEligibilityKnown !== false
  const missedLineups = rules.lineupsExpected && eligibilityKnown ? countMissedLineups(liveRosters, requiredStarters) : 0
  const isOrphan = (roster: RosterHealthRow) => {
    const state = asRecord(roster.settings)
    return state.isOrphan === true || state.orphan === true
      || (!roster.managerUserId && (!roster.platformUserId || isSeatPlaceholderUserId(roster.platformUserId)))
  }
  const orphanTeams = eligibilityKnown ? liveRosters.filter(isOrphan).length : 0
  const measuredActions = liveRosters.filter((roster) => !isOrphan(roster)).flatMap((roster) => {
    const action = input.managerActions?.get(roster.id ?? '')
    return action ? [action] : []
  })
  const idle = measuredActions.filter((at) => isManagerInactive(at, now, rules.inactivityDays)).length
  const activity = input.importedActivity ?? { active: measuredActions.length - idle, inactive: idle }
  const inactiveManagers = rules.inactivityExpected && eligibilityKnown ? activity.inactive : 0
  const inactiveTeams = orphanTeams + inactiveManagers
  const injuredStarters = rules.lineupsExpected && eligibilityKnown ? countInjuredStarters(liveRosters) : 0
  const projectionSignals = countProjectionSignals(liveRosters)
  const activeManagers = rules.inactivityExpected && eligibilityKnown ? activity.active : 0
  const lineupSubmissionRate = rules.lineupsExpected && eligibilityKnown && liveTeamCount > 0
    ? clampPct((liveTeamCount - missedLineups) / liveTeamCount)
    : null
  const projectionCoveragePct = projectionSignals.starters > 0
    ? Math.round((projectionSignals.withProjection / projectionSignals.starters) * 100)
    : 0
  const leagueType = String(league.leagueType ?? (league.isDynasty ? 'dynasty' : 'redraft'))
  const settings = asRecord(league.settings)
  const tradeReviewProcess = String(settings.tradeReviewType ?? settings.trade_review_type ?? (
    positiveInt(league.tradeReviewHours, 48) > 0 ? 'commissioner' : 'none'
  ))
  const currentWeek = readCurrentWeek(league.settings)
  const counts = input.counts ?? {}
  /*
   * ⚠ THESE WERE HARD-CODED TO 0. The dispute desk has stored disputes since it shipped, and nothing
   * passed them in, so a league with five open collusion complaints scored as perfectly fair.
   */
  const disputes = disputeHealthSignals(readDisputes(league.settings), now)
  /*
   * ⚠ PIRATE MOVES ARE ACTIVITY (2026-12 audit). Protections and steals live in redraftLeagueTransaction, not the
   * trade or claim tables, so a Pirate league whose only activity was steals scored as dormant. Counted only in
   * season, and only when the read succeeded: an unread count leaves the term out rather than scoring it zero.
   */
  const pirateActiveTeams = isPirateLeague(league) && rules.inSeason && counts.pirateActiveTeams != null
    ? Math.min(liveTeamCount, positiveInt(counts.pirateActiveTeams, 0))
    : null

  const healthInput = {
    sport: String(league.sport ?? 'NFL'),
    leagueType,
    leagueId: league.id,
    numTeams: liveTeamCount,
    currentWeek,
    totalWeeks: regularSeasonWeeks(league.settings) ?? 0,
    activeManagers,
    inactiveManagers,
    managerActivityTeamCount: activeManagers + inactiveManagers,
    abandonedTeams: orphanTeams,
    tradesDisabled: rules.tradesDisabled || !rules.inSeason,
    waiversDisabled: rules.waiversDisabled || !rules.inSeason,
    lineupSubmissionRate,
    totalTradesThisSeason: positiveInt(counts.tradeActivity, 0),
    totalWaiverClaims: positiveInt(counts.waiverActivity, 0),
    avgFaabSpentPct: 0,
    chatMessageCount: positiveInt(counts.chatMessagesLast7Days, 0),
    voteCount: 0,
    // The dispute desk's own records (League.settings.league_disputes) — filed by members, never read from chat.
    disputeCount: disputes.disputeCount,
    commissionerActionsThisSeason: positiveInt(counts.commissionerActions, 0),
    unresolvedDisputes: disputes.unresolvedDisputes,
    collusionComplaints: disputes.collusionComplaints,
    departureSignals: disputes.departureSignals,
    pirateActiveTeams,
    playoffTeams: positiveInt(league.playoffTeams, Math.ceil(teamCount / 2)),
    waiverType: String(league.waiverType ?? settings.waiverType ?? settings.waiver_type ?? 'rolling'),
    tradeReviewProcess,
  }
  const health = monitorLeagueHealth(healthInput)
  const leagueEngagement = health.engagementScore

  const metrics: CommissionerLeagueHealthMetrics = {
    inactiveTeams,
    missedLineups,
    tradeActivity: positiveInt(counts.tradeActivity, 0),
    waiverActivity: positiveInt(counts.waiverActivity, 0),
    leagueEngagement,
    commissionerActions: positiveInt(counts.commissionerActions, 0),
    pendingWaiverClaims: positiveInt(counts.pendingWaiverClaims, 0),
    pendingTrades: positiveInt(counts.pendingTrades, 0),
    openAiAlerts: positiveInt(counts.openAiAlerts, 0),
    chatMessagesLast7Days: positiveInt(counts.chatMessagesLast7Days, 0),
    activeManagers,
    injuredStarters,
    lineupSubmissionRate,
    projectionCoveragePct,
    lowConfidenceProjectionStarters: projectionSignals.lowConfidence,
    pirateActiveTeams,
  }

  const source = input.source ?? 'database'

  /**
   * Confidence is a claim about whether anyone has READ this league, not about how many
   * rows happen to exist.
   *
   * This previously returned `high` for any league with >=1 roster row, and `medium` for a
   * league with NO rosters at all -- rating the emptiest possible state above the floor.
   * Production made that concrete: 873 rosters across 69 leagues while `lastSyncedAt` was
   * null on all 98, so the engine answered "high confidence, 57, DRIFTING" for leagues
   * nobody had ever read.
   *
   * The score is not merely uncertain in that state, it is biased DOWNWARD: missed lineups,
   * chat volume and active managers all come back zero for an unsynced league, so absence of
   * data reads as evidence of a bad league. A confident 57 on a league we know nothing about
   * is a measurement nobody took.
   *
   * `lib/core-app/todayStrip.ts` already refused to trust this field and gated on
   * `lastSyncedAt` itself before calling the engine. That gate now lives here, so the three
   * callers that did NOT compensate -- commissioner-hub, dashboard/nocturne, dashboard/v2 --
   * inherit it. todayStrip's own check stays as defence in depth.
   *
   * Same rule as a "C" trade grade meaning no data: surface the absence, never average it.
   */
  const syncedAt = toOptionalDate(league.lastSyncedAt)
  const syncAgeDays = syncedAt ? (now.getTime() - syncedAt.getTime()) / 86_400_000 : null
  /*
   * 🛑 A LEAGUE ALLFANTASY RUNS NEVER SYNCS (2026-11-15). Only the import sync writes `lastSyncedAt`, so every native
   * league read as "never synced": its score was withheld and the page told the commissioner to sync. Its data is
   * written here as things happen, so only an empty roster set lowers its confidence.
   */
  const nativeLeague = league.platform !== undefined && isNativePlatform(league.platform)
  const dataConfidence: CommissionerHealthDataConfidence =
    source === 'dashboard-fallback'
      ? 'low'
      : rosters.length === 0
        ? 'low'
        : nativeLeague
          ? 'high'
        : syncAgeDays === null
          ? 'low'
          : !eligibilityKnown || syncAgeDays > STALE_SYNC_DAYS
            ? 'medium'
            : 'high'
  const leagueName = String(league.name ?? 'League')
  const summary = eligibilityKnown ? health.summary
    : health.summary + ' Inactivity and lineup checks are paused while elimination status is unavailable.'
  const nflDataCoverage = String(league.sport ?? 'NFL').toUpperCase() === 'NFL'
    ? input.nflDataCoverage ?? null
    : null

  return {
    leagueId: league.id,
    leagueName,
    sport: String(league.sport ?? 'NFL'),
    leagueType,
    season: league.season ?? null,
    status: String(league.lifecycleState ?? league.status ?? '') || null,
    teamCount: liveTeamCount,
    currentWeek,
    generatedAt: now.toISOString(),
    source,
    dataConfidence,
    nativeLeague,
    healthScore: health.leagueHealthScore,
    engagementScore: health.engagementScore,
    /*
     * Null here always. This builder is SYNCHRONOUS and takes its league as an argument — it has
     * no database access, so it cannot know participation. `getCommissionerHubHealthForUser`
     * attaches it afterwards when the gate is on. Defaulting to anything but null would be this
     * file inventing a number it has no source for.
     */
    participation: null,
    scoreInputs: {
      waiverType: String(healthInput.waiverType),
      tradeReviewProcess: String(healthInput.tradeReviewProcess),
      abandonedTeams: healthInput.abandonedTeams,
      disputeCount: healthInput.disputeCount,
      unresolvedDisputes: healthInput.unresolvedDisputes,
      departureSignals: healthInput.departureSignals ?? 0,
      managersMeasured: healthInput.managerActivityTeamCount,
    },
    fairnessScore: health.fairnessScore,
    sustainabilityScore: health.sustainabilityScore,
    overallStatus: health.overallStatus,
    healthTrend: health.healthTrend,
    confidencePct: health.confidencePct,
    churnRiskScore: health.churnRiskScore,
    disputeRiskScore: health.disputeRiskScore,
    abandonmentRiskScore: health.abandonmentRiskScore,
    summary,
    metrics,
    alerts: [
      ...health.urgentAlerts,
      ...health.earlyWarningSignals,
    ].slice(0, 4),
    recommendations: [
      ...health.interventionRecommendations,
      ...(nflDataCoverage?.missingFields.length
        ? [`NFL data foundation missing: ${nflDataCoverage.missingFields.join(', ')}.`]
        : []),
      ...(nflDataCoverage?.staleFields.length
        ? [`NFL data foundation stale: ${nflDataCoverage.staleFields.join(', ')}.`]
        : []),
      ...(projectionCoveragePct < 60
        ? ['Projection coverage is thin; run player stat/projection imports before relying on start/sit or waiver recommendations.']
        : []),
      ...health.commissionerHealthNotes,
    ].slice(0, 4),
    actions: buildActions(
      league.id,
      Boolean(league.lockAllMoves),
      metrics.pendingWaiverClaims,
      metrics.pendingTrades,
    ),
    assistantQuestions: buildAssistantQuestions({ leagueName, metrics, summary }),
    nflDataCoverage,
  }
}

function buildDashboardFallbackLeague(league: UserLeague): LeagueHealthRow {
  return {
    id: league.id,
    name: league.name,
    sport: league.sport,
    season: league.season ?? null,
    leagueSize: league.teamCount,
    teamCount: league.teamCount,
    status: league.status ?? null,
    lifecycleState: league.lifecycleState ?? null,
    leagueType: league.leagueType ?? (league.isDynasty ? 'dynasty' : 'redraft'),
    isDynasty: league.isDynasty ?? false,
    scoring: league.scoring ?? null,
    settings: league.settings ?? {},
    rosters: [],
  }
}

/**
 * Imported-league trade and waiver activity for the last seven days, per AF league.
 *
 * 🛑 WITHOUT THIS EVERY IMPORTED LEAGUE READS AS DEAD. The counts above come from the native
 * redraft tables, which only AF-hosted leagues write — so a Sleeper, ESPN, Yahoo, MFL or
 * Fleaflicker league showed 0 trades and 0 waivers however busy it was, and the engagement
 * recommendations told its commissioner to "consider a trade deadline extension". Imported
 * activity lives in `decision_os_imported_activity`, filled for every provider by the rotating
 * `decision-os-activity-ingest` cron (so a league imported minutes ago still reads 0 until it runs).
 *
 * ⚠ THREE WAYS A ROW NAMES ITS LEAGUE, and all three are live — see `activityWhere` in
 * lib/league-history/leagueWarehouseReads.ts, which this mirrors:
 *   - `afLeagueId` — the intended key;
 *   - `providerLeagueId` holding OUR id — older rows swapped the two columns;
 *   - `provider` + `providerLeagueId` — `externalSourceKey` is globally unique, so a provider league
 *     imported by two users attaches its activity to only ONE of their AF leagues. Without this arm
 *     the other importer's hub reads 0 for a league that is trading every day.
 * The swap means one provider event can exist as two rows (old id space and new), so events are
 * counted once per league by provider event id, not by row.
 *
 * ⚠ "Waiver activity" here is `waiver` + `roster_move`. Yahoo's feed does not say whether an add
 * went through waivers or free agency, so every Yahoo add is a `roster_move` (see
 * platformActivityEmitter.ts); counting `waiver` alone would read every Yahoo league as idle.
 * Pending trades and claims stay native-only on purpose: imported rows are completed events, and
 * the Process Waivers / Reverse Trade actions they enable act on native tables.
 *
 * Never throws: a failed read returns empty maps, and the hub falls back to the native counts.
 */
// Exported for its tests.
export async function loadImportedActivityByLeague(
  leagueIds: readonly string[],
  since: Date,
): Promise<{ trades: CountMap; waivers: CountMap }> {
  const trades: CountMap = new Map()
  const waivers: CountMap = new Map()
  if (leagueIds.length === 0) return { trades, waivers }

  try {
    const identities = await (prisma as any).league.findMany({
      where: { id: { in: [...leagueIds] } },
      select: { id: true, platform: true, platformLeagueId: true },
    })
    const byProviderLeague = new Map<string, string[]>()
    const identityArms: Array<{ provider: string; providerLeagueId: string }> = []
    for (const row of Array.isArray(identities) ? identities : []) {
      const provider = typeof row?.platform === 'string' ? row.platform : ''
      const providerLeagueId = typeof row?.platformLeagueId === 'string' ? row.platformLeagueId : ''
      if (!provider || !providerLeagueId || isNativePlatform(provider)) continue
      const key = `${provider}^@${providerLeagueId}`
      const ids = byProviderLeague.get(key) ?? []
      if (ids.length === 0) identityArms.push({ provider, providerLeagueId })
      ids.push(row.id)
      byProviderLeague.set(key, ids)
    }

    const rows = await (prisma as any).decisionOsImportedActivity.findMany({
      where: {
        occurredAt: { gte: since },
        activityType: { in: ['trade', 'waiver', 'roster_move'] },
        OR: [
          { afLeagueId: { in: [...leagueIds] } },
          { providerLeagueId: { in: [...leagueIds] } },
          ...identityArms,
        ],
      },
      select: {
        id: true,
        provider: true,
        providerLeagueId: true,
        afLeagueId: true,
        activityType: true,
        providerEventId: true,
      },
    })

    const wanted = new Set(leagueIds)
    const seen = new Set<string>()
    for (const row of Array.isArray(rows) ? rows : []) {
      const targets = new Set<string>()
      if (typeof row.afLeagueId === 'string' && wanted.has(row.afLeagueId)) targets.add(row.afLeagueId)
      if (typeof row.providerLeagueId === 'string' && wanted.has(row.providerLeagueId)) targets.add(row.providerLeagueId)
      for (const id of byProviderLeague.get(`${row.provider}^@${row.providerLeagueId}`) ?? []) targets.add(id)

      const event = row.providerEventId ? `${row.provider}|${row.activityType}|${row.providerEventId}` : `row|${row.id}`
      const counter = row.activityType === 'trade' ? trades : waivers
      for (const leagueId of targets) {
        const dedupeKey = `${leagueId}|${event}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        counter.set(leagueId, (counter.get(leagueId) ?? 0) + 1)
      }
    }
  } catch (error) {
    console.warn('[commissionerHubHealth] imported activity read failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return { trades: new Map(), waivers: new Map() }
  }

  return { trades, waivers }
}

/**
 * Participation, for the leagues that can actually answer (6.1 step A).
 *
 * ⚠ OFF BY DEFAULT AND BOUNDED, FOR A REASON THIS FILE ALREADY RECORDS. `getLeagueIntelligence`
 * issues FOUR prisma queries per league, and the `isLive` block below documents a production
 * Postgres OOM (53200) taken from an unbounded per-league fan-out. An unguarded
 * `Promise.all(leagueIds.map(...))` here would be 4N concurrent queries on a dashboard path —
 * the same mistake with a bigger multiplier.
 *
 * 🛑 AND IT REFUSES RATHER THAN REPORTING ZERO. Measured: with no events at all the derivation
 * returns score 0, tier 'dormant', retentionRisk 'critical'. A league nobody has synced would be
 * told it is dying. `completeness` is the signal that separates "nobody is playing" from "we have
 * not looked", and it is the only reason this can be surfaced at all.
 */
// Exported for its tests. The refusal below is the whole contract and a rule nothing
// exercises is a comment.
export async function loadParticipationByLeague(
  leagueIds: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<Map<string, CommissionerLeagueHealthSnapshot['participation']>> {
  const out = new Map<string, CommissionerLeagueHealthSnapshot['participation']>()
  if (String(env['COMMISSIONER_PARTICIPATION_ENABLED'] ?? '').trim().toLowerCase() !== 'true') {
    return out
  }

  // Serial in chunks rather than one promise per league. Two at a time keeps the worst case at
  // eight concurrent queries regardless of how many leagues a commissioner runs.
  const CONCURRENCY = 2
  for (let i = 0; i < leagueIds.length; i += CONCURRENCY) {
    const chunk = leagueIds.slice(i, i + CONCURRENCY)
    await Promise.all(
      chunk.map(async (leagueId) => {
        const intel = await realDataProvider.getLeagueIntelligence(leagueId).catch(() => null)
        if (!intel) return
        const dist = intel.participationDistribution
        // The refusal. Both conditions mean "we have nothing", not "there is nothing".
        if (intel.completeness <= 0 || dist.totalManagers === 0) return
        out.set(leagueId, {
          score: intel.leagueEngagementScore,
          tier: intel.leagueEngagementTier,
          activeManagers: dist.activeManagers,
          totalManagers: dist.totalManagers,
          completeness: intel.completeness,
        })
      }),
    )
  }
  return out
}

/**
 * A dynasty league's measured findings joined to the engine's alerts. Two engine alerts first, so
 * the engine's most urgent ones survive, then the dynasty lines, then the rest — capped at the same
 * four the builder keeps.
 */
export function withDynastyAlerts(alerts: readonly string[], signals: DynastyHealthSignals): string[] {
  const lines = dynastyAlertLines(signals)
  if (lines.length === 0) return [...alerts]
  return [...alerts.slice(0, 2), ...lines, ...alerts.slice(2)].slice(0, 4)
}

export type CommissionerHealthCounts = {
  tradeActivity: number
  pendingTrades: number
  waiverActivity: number
  pendingWaiverClaims: number
  chatMessagesLast7Days: number
  commissionerActions: number
  openAiAlerts: number
  /** Teams with their own Pirate move in the window; absent when the read failed. Only Pirate leagues use it. */
  pirateActiveTeams?: number
}

export const EMPTY_HEALTH_COUNTS: CommissionerHealthCounts = {
  tradeActivity: 0, pendingTrades: 0, waiverActivity: 0, pendingWaiverClaims: 0,
  chatMessagesLast7Days: 0, commissionerActions: 0, openAiAlerts: 0,
}

/** The rows a manager writes by their own hand in a Pirate league (lib/pirate/service.ts). Steals moved by the system are not. */
const PIRATE_MANAGER_TYPES = ['pirate_manager_action', 'pirate_ranked_claim']

/** leagueId -> teams with a Pirate move since `since`. Null when the read failed, so no league is scored on a guess. */
async function loadPirateActiveTeams(leagueIds: string[], since: Date): Promise<Map<string, number> | null> {
  const model = asRecord((prisma as any).redraftLeagueTransaction)
  if (typeof model.groupBy !== 'function') return null
  try {
    const rows = await model.groupBy({
      by: ['leagueId', 'rosterId'],
      where: { leagueId: { in: leagueIds }, type: { in: PIRATE_MANAGER_TYPES }, createdAt: { gte: since } },
    })
    const out = new Map<string, number>()
    for (const row of Array.isArray(rows) ? rows : []) {
      const leagueId = String(asRecord(row).leagueId ?? '')
      if (leagueId) out.set(leagueId, (out.get(leagueId) ?? 0) + 1)
    }
    return out
  } catch {
    return null
  }
}

/** Trade statuses still waiting on someone: the other manager, the commissioner, or a league vote. */
const OPEN_TRADE_STATUSES = ['pending', 'awaiting_commissioner', 'awaiting_votes']

/**
 * The league activity a health snapshot is scored on, for every league at once (2026-11-15).
 *
 * 🛑 TWO GAPS MADE A BUSY LEAGUE LOOK DEAD.
 *   1. The in-league health page built its snapshot with NO counts, so trades, waivers, chat, commissioner actions and
 *      alerts all read 0 for every league. It now loads them here, the same way the hub does.
 *   2. The counts read only the NFL-redraft trade and claim tables. The main trade flow writes `AfLeagueTrade` and the
 *      waiver wire writes `WaiverClaim`, so most native leagues' trades and claims were never counted. Both are now
 *      counted beside the redraft tables (each trade or claim lives in exactly one of them, so nothing is counted twice),
 *      plus imported leagues' synced activity.
 *
 * Every read degrades to 0 rather than throwing.
 */
export async function loadCommissionerHealthCounts(
  leagueIds: string[],
  since: Date,
): Promise<Map<string, CommissionerHealthCounts>> {
  const inLeagues = { leagueId: { in: leagueIds } }
  const [
    redraftTrades, legacyTrades, afTrades,
    redraftPendingTrades, afPendingTrades,
    redraftClaims, wireClaims,
    redraftPendingClaims, wirePendingClaims,
    chat, commissionerActions, openAiAlerts, imported, pirateTeams,
  ] = await Promise.all([
    safeGroupCount((prisma as any).redraftTradeProposal, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).redraftLeagueTrade, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).afLeagueTrade, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).redraftTradeProposal, { ...inLeagues, status: 'pending' }),
    safeGroupCount((prisma as any).afLeagueTrade, { ...inLeagues, status: { in: OPEN_TRADE_STATUSES } }),
    safeGroupCount((prisma as any).redraftWaiverClaim, { ...inLeagues, submittedAt: { gte: since } }),
    safeGroupCount((prisma as any).waiverClaim, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).redraftWaiverClaim, { ...inLeagues, status: 'pending' }),
    safeGroupCount((prisma as any).waiverClaim, { ...inLeagues, status: 'pending' }),
    safeGroupCount((prisma as any).leagueChatMessage, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).leagueAuditLog, { ...inLeagues, createdAt: { gte: since } }),
    safeGroupCount((prisma as any).aiCommissionerAlert, { ...inLeagues, status: 'open' }),
    loadImportedActivityByLeague(leagueIds, since),
    loadPirateActiveTeams(leagueIds, since),
  ])
  const out = new Map<string, CommissionerHealthCounts>()
  for (const id of leagueIds) {
    out.set(id, {
      tradeActivity: countMapValue(redraftTrades, id) + countMapValue(legacyTrades, id) + countMapValue(afTrades, id) + countMapValue(imported.trades, id),
      pendingTrades: countMapValue(redraftPendingTrades, id) + countMapValue(afPendingTrades, id),
      waiverActivity: countMapValue(redraftClaims, id) + countMapValue(wireClaims, id) + countMapValue(imported.waivers, id),
      pendingWaiverClaims: countMapValue(redraftPendingClaims, id) + countMapValue(wirePendingClaims, id),
      chatMessagesLast7Days: countMapValue(chat, id),
      commissionerActions: countMapValue(commissionerActions, id),
      openAiAlerts: countMapValue(openAiAlerts, id),
      ...(pirateTeams ? { pirateActiveTeams: pirateTeams.get(id) ?? 0 } : {}),
    })
  }
  return out
}

/** Every roster of a NATIVE league, in the shape `loadOwnerLastActions` reads. */
export function nativeActionRosters(leagues: readonly LeagueHealthRow[]): OwnerActionRoster[] {
  return leagues
    .filter((l) => isNativePlatform(l.platform))
    .flatMap((l) =>
      (Array.isArray(l.rosters) ? l.rosters : []).map((r) => ({
        id: String(r.id ?? ''),
        leagueId: l.id,
        platformUserId: r.platformUserId ?? null,
        managerUserId: r.managerUserId ?? null,
        redraftRosterId: r.redraftRosterId ?? null,
      })),
    )
    .filter((r) => r.id)
}

/**
 * 🛑 NATIVE LEAGUES COUNT INACTIVE FROM THE MANAGER'S OWN LAST ACTION, NOT `Roster.updatedAt` (2026-11-20).
 * Every system write moves `updatedAt` (autopilot included), so an absent manager kept counting as active.
 * The per-manager table (`managerHealth.ts`) reads the same clock — `INACTIVE_AFTER_MS` says the two must
 * never disagree. PURE: `updatedAt` is replaced on a copy of each native roster; null means "no action on
 * record", which `isRosterInactive` treats as not inactive. Imported leagues, and a failed read (`ownAction`
 * null), pass through unchanged.
 */
export function withOwnerActionClock(
  leagues: readonly LeagueHealthRow[],
  ownAction: ReadonlyMap<string, Date | null> | null,
): LeagueHealthRow[] {
  if (!ownAction) return [...leagues]
  return leagues.map((league) => {
    if (!isNativePlatform(league.platform)) return league
    const rosters = (Array.isArray(league.rosters) ? league.rosters : []).map((r) => ({ ...r, updatedAt: ownAction.get(String(r.id ?? '')) ?? null }))
    return { ...league, rosters }
  })
}

export async function getCommissionerHubHealthForUser(
  userId: string,
  leagues: UserLeague[],
  options: {
    /**
     * Read pick balance and taxi limits for the dynasty leagues (dynastyHealthReads.ts). Off by
     * default: three bounded reads per dynasty league, which the one-league hub and Chimmy's
     * grounding pay for and the all-leagues dashboards do not need.
     */
    dynastySignals?: boolean
    importedActivity?: Promise<{ active: number; inactive: number } | null>
  } = {},
): Promise<CommissionerLeagueHealthSnapshot[]> {
  if (!userId) return []
  const commissionerLeagues = leagues.filter((league) => league.isCommissioner)
  const leagueIds = commissionerLeagues.map((league) => league.id).filter(Boolean)
  if (leagueIds.length === 0) return []

  const now = new Date()
  const sevenDaysAgo = new Date(now.getTime() - WEEK_MS)
  const shadowFilters = getDecisionShadowScopeFilters()
  const fallbackById = new Map(
    commissionerLeagues.map((league) => [
      league.id,
      buildCommissionerHealthSnapshot({
        league: buildDashboardFallbackLeague(league),
        now,
        source: 'dashboard-fallback',
      }),
    ]),
  )

  try {
    const [
      dbLeagues,
      countsByLeague,
      shadowProfile,
    ] = await Promise.all([
      (prisma as any).league.findMany({
        where: { id: { in: leagueIds } },
        select: {
          id: true,
          lastSyncedAt: true,
          platform: true,
          name: true,
          sport: true,
          season: true,
          leagueSize: true,
          status: true,
          lifecycleState: true,
          leagueType: true,
          isDynasty: true,
          bestBallMode: true,
          leagueVariant: true,
          bbTradesEnabled: true,
          bbWaiversEnabled: true,
          bbFaEnabled: true,
          guillotineMode: true,
          scoring: true,
          settings: true,
          starters: true,
          waiverType: true,
          tradeReviewHours: true,
          playoffTeams: true,
          lockAllMoves: true,
          rosters: {
            select: {
              id: true,
              platformUserId: true,
              managerUserId: true,
              redraftRosterId: true,
              playerData: true,
              settings: true,
            },
          },
        },
      }),
      loadCommissionerHealthCounts(leagueIds, sevenDaysAgo),
      shadowFilters.hasUsernameFilter
        ? prisma.userProfile.findUnique({
            where: { userId },
            select: { sleeperUsername: true },
          })
        : Promise.resolve(null),
    ])

    const leagueRows: LeagueHealthRow[] = Array.isArray(dbLeagues) ? dbLeagues : []
    const dbById = new Map<string, LeagueHealthRow>(leagueRows.map((league) => [league.id, league]))
    const nflCoverageByLeague = new Map<string, CanonicalNflDataCoverage | null>()
    await Promise.all(
      leagueIds.map(async (leagueId) => {
        const dbLeague = dbById.get(leagueId)
        if (String(dbLeague?.sport ?? '').toUpperCase() !== 'NFL') return
        const season = Number(dbLeague?.season ?? new Date().getUTCFullYear())
        const week = readCurrentWeek(dbLeague?.settings)
        const coverage = await getCanonicalNflDataCoverage({ season, week }).catch(() => null)
        nflCoverageByLeague.set(leagueId, coverage)
      }),
    )

    // Gated and bounded — see loadParticipationByLeague. Empty map when the gate is off, so
    // this costs nothing and every snapshot keeps `participation: null`.
    // Independent reads, so neither waits on the other. Both degrade to empty rather than throw.
    const [participationByLeague, dynastyByLeague, eliminatedByLeague, actionTimes, importedActivity] = await Promise.all([
      loadParticipationByLeague(leagueIds),
      options.dynastySignals
        ? loadDynastySignalsByLeague(leagueIds, userId).catch(() => new Map<string, DynastyHealthSignals>())
        : Promise.resolve(new Map<string, DynastyHealthSignals>()),
      readEliminatedTeamsByLeague(leagueIds).catch(() => null),
      loadOwnerLastActions(nativeActionRosters([...dbById.values()].filter((league) => commissionerActivityRules(league).inactivityExpected)), { strict: true }),
      options.importedActivity ?? null,
    ])

    const snapshots = leagueIds.map((leagueId) => {
      const dbLeague = dbById.get(leagueId)
      if (!dbLeague) return fallbackById.get(leagueId)!

      return buildCommissionerHealthSnapshot({
        league: dbLeague,
        now,
        source: 'database',
        eliminatedRosterIds: eliminatedByLeague?.get(leagueId)?.rosterIds,
        eliminationEligibilityKnown: eliminatedByLeague?.get(leagueId)?.eligibilityKnown,
        managerActions: eliminatedByLeague ? actionTimes : undefined,
        importedActivity: eliminatedByLeague && leagueIds.length === 1 && !isNativePlatform(dbLeague.platform ?? null) ? importedActivity : null,
        nflDataCoverage: nflCoverageByLeague.get(leagueId) ?? null,
        counts: countsByLeague.get(leagueId) ?? EMPTY_HEALTH_COUNTS,
      })
    }).map((snap) => {
      // `?? null` rather than leaving the key off: a surface reading this must see an explicit
      // "we do not know" rather than a missing field it might coerce to zero.
      const participation = participationByLeague.get(snap.leagueId) ?? null
      return participation ? { ...snap, participation } : snap
    }).map((snap) => {
      // Dynasty leagues only, and only from a database snapshot: a fallback read no rosters.
      const dynasty = snap.source === 'database' ? dynastyByLeague.get(snap.leagueId) : undefined
      return dynasty ? { ...snap, dynasty, alerts: withDynastyAlerts(snap.alerts, dynasty) } : snap
    })

    // Decision OS Slice 4 — commissioner.league.health shadow/live runner. Assessment only;
    // never executes commissioner actions, never mutates league state, never throws to the hub.
    // Stage 0 (SHADOW only): runs beside one scope-matched database-source league, logs parity.
    // Stage 1 (LIVE): populates decisionOsShadow on all database-source leagues unconditionally.
    const isLive = shouldRunCommissionerHealthLive(process.env)
    const liveStart = Date.now()
    let enrichedCount = 0

    if (isLive) {
      // The saved three-brain analysis was retired 2026-11-19 (re-score build item 9): nothing produced one, so
      // the batched count that gated it here found nothing on every hub load.
      await Promise.all(
        snapshots.map(async (snapshot, i) => {
          if (!snapshot || snapshot.source !== 'database') return
          try {
            const shadow = await runCommissionerHealthShadow({ userId, snapshot })
            if (shadow.ran && shadow.result) {
              const decision = shadow.result.decision
              snapshots[i] = {
                ...snapshot,
                decisionOsShadow: {
                  decisionId: shadow.result.decision.decision_id,
                  parityPassed: shadow.result.parity?.passed ?? null,
                  card: toCommissionerHealthCard(decision),
                },
              }
              enrichedCount++
            }
          } catch {
            // live path must never affect the Commissioner Hub
          }
        }),
      )
      const totalDbSource = snapshots.filter((s) => s?.source === 'database').length
      emitLiveTelemetry('commissioner.league.health', {
        enriched: enrichedCount > 0,
        enriched_count: enrichedCount,
        total_db_source: totalDbSource,
        latency_ms: Date.now() - liveStart,
      })
    } else {
      const shadowTargetIndex = snapshots.findIndex((snapshot) =>
        snapshot &&
        snapshot.source === 'database' &&
        shouldRunCommissionerHealthShadow(process.env, {
          username: shadowProfile?.sleeperUsername ?? null,
          leagueId: snapshot.leagueId,
        }),
      )

      if (shadowTargetIndex >= 0) {
        const target = snapshots[shadowTargetIndex]
        if (target) {
          try {
            const shadow = await runCommissionerHealthShadow({ userId, snapshot: target })
            if (shadow.ran && shadow.result) {
              snapshots[shadowTargetIndex] = {
                ...target,
                decisionOsShadow: {
                  decisionId: shadow.result.decision.decision_id,
                  parityPassed: shadow.result.parity?.passed ?? null,
                  card: toCommissionerHealthCard(shadow.result.decision),
                },
              }
            }
          } catch {
            // shadow must never affect the Commissioner Hub
          }
        }
      }
    }

    return snapshots
  } catch (err) {
    console.error('[commissioner-hub-health] failed to load health dashboard', err)
    return leagueIds.map((leagueId) => fallbackById.get(leagueId)!).filter(Boolean)
  }
}
