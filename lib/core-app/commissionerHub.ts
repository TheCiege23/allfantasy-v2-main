import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import 'server-only'

import { Prisma } from '@prisma/client'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { homeRookieOrder } from '@/lib/rookie-order/homeRookieOrder'
import { prisma } from '@/lib/prisma'
import { getLeagueRole, type LeagueRole } from '@/lib/league/permissions'
import { primeCommissionerHealthSnapshot } from '@/lib/decision-os/commissioner-os'
import { inactiveFlagHubRecord, loadInactiveFlagRecord } from '@/lib/commissioner-hub/inactiveFlagRecord'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { getCommissionerHubHealthForUser } from '@/lib/commissioner-hub/commissionerHubHealth'
import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { readEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { readRequiredStarterCount } from '@/lib/commissioner-hub/requiredStarters'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { readViewerPoll } from '@/lib/chat-core/messagePolls'
import { getBoolean } from '@/lib/feature-toggle'
import { getBaseUrl } from '@/lib/get-base-url'
import { leagueDisplayName, type SectionState, type UnavailableSection } from './leagueHome'
import { resolveHubHealthScore } from './commissioner/healthScore'
import { getCommissionerWaiverOversight, type WaiverOversight } from './commissionerWaivers'
import type { CoreIssue } from './outstandingIssues'
import type { CoreDepthAccess } from './coreDepthAccess'
import { isScored } from './currentWeek'
import { platformLabel, verifiedHandoff } from './platformLinks'
import { importedWaiverSettings } from './waiverRowMeta'
import { followsRenewalAutomatically } from '@/lib/league-import/sleeper/followRenewedLeagues'
import { leagueWeekFromSettings, playoffStartWeek, regularSeasonWeeks, tradeDeadlineWeek } from './seasonTimeline'
import {
  abandonedTeamsFlag,
  formatMoney,
  missingLineupsFlag,
  openPolls,
  rankFlags,
  readDuesTracker,
  unequalSchedulesFlag,
  unpaidDuesFlag,
  unresolvedVotesFlag,
  type HealthFlag,
  type LeaguePoll,
} from './commissioner/health'
import { buildIcs, buildLeagueCalendar, nextDeadline, type LeagueCalendar } from './commissioner/calendar'
import { absoluteCalendarTime } from './weeklyCalendar'
import { buildTaskCards, type TaskCardsResult } from './commissioner/tasks'
import { readWeeklyChecklist } from '@/lib/commissioner/weeklyChecklistService'
import {
  buildCommunities,
  buildLeagueAreas,
  buildWorkflows,
  type CommunityChannel,
  type LeagueArea,
  type Workflow,
} from './commissioner/areas'
import { balanceChart, engagementChart, scoringChart, type HubChart } from './commissioner/charts'
import { RECIPES, RECIPES_SEND_TOGGLE, readRecipeSettings, recipeCatalogEntry, type RecipeKey } from './commissioner/recipes'
import { readChimmySpeaksUp } from '@/lib/league-chat/chimmyIdentity'
import {
  importedActivityCounts,
  memberActivityFromReads,
  quietManagerNames,
  staleActivityReason,
  teamDisplayName,
  unownedTeamNames,
  type LeagueMemberActivity,
} from './commissioner/activity'
import { readMemberActivityInputs } from './commissioner/memberActivityReads'
import { readReviewSignals } from './commissioner/signalReads'
import { NO_REVIEW_SIGNALS } from './commissioner/signals'
import { leagueHubArt, type HubArt } from './commissioner/leagueArt'
import { MANAGER_INACTIVE_AFTER_DAYS } from '@/lib/decision-os/behavioral/manager-intelligence'
import { resolveCommissionerLeagueProfile } from '@/lib/commissioner-os/profile/resolveCommissionerLeagueProfile'
import { commissionerFormatCards, type CommissionerFormatCard } from './commissioner/formatCards'
import { applicableTemplates } from '@/lib/commissioner-os/profile/templateOffers'
import { loadCommissionerHistory, type CommissionerHistory } from './commissioner/history'
import { loadDynastyFormatFacts } from './commissioner/dynastyFormatFacts'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { messagesFor } from '@/lib/i18n/messages'
import { commissionerHubMessages } from './messages/commissionerHub'
import { pickTradeDeadlineFor } from '@/lib/trade-deadline/pickTradeDeadline'
import { readDynastyRolloverView, type DynastyRolloverView } from '@/lib/season-rollover/dynastyRolloverService'
import type { DynastyRolloverStep } from '@/lib/season-rollover/dynastyRolloverWizard'
import type { DynastyPickBalance, DynastyTaxiOverLimit } from '@/lib/commissioner-hub/dynastyHealthSignals'
import { pickBalanceFlag, rookieOrderFlag, taxiOverLimitFlag } from './commissioner/dynastyHealthFlags'
import { capExpiringFlag, capOverFlag } from './commissioner/salaryCapHealthFlags'
import { loadSalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubReads'
import type { SalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubHealth'
import { isSalaryCapWorkspaceLeague } from '@/lib/salary-cap/workspaceTabs'
import { isBestBallLeagueRow } from './leagueBestBall'
import { eliminationFormat as guillyFormat } from './railMatchupMode'
import { importCarriesNoWaiverBudget, waiverBudgetOnFile } from '@/lib/trade-value-console/league-loader'

/**
 * Commissioner Hub — 38a screen 9.
 *
 * ⚠ THIS TAB RENDERED "this screen has not been built yet" IN PRODUCTION. The
 * nav key existed and the render branch did not, so it fell through to the
 * placeholder panel. This is the screen.
 *
 * ── Why not on the /commissioner-os tree ─────────────────────────────────
 *
 * `app/commissioner-os/layout.tsx` has no auth and no commissioner gate — all
 * thirteen pages under it are reachable by anyone — and every module resolves
 * through `resolveServerDataMode()` whose `DEFAULT_DATA_MODE` is `'demo'`, so it
 * renders curated fake data unless something explicitly asks for live. Building
 * a real commissioner surface on top of that would inherit both problems.
 *
 * ── Which commissioner predicate ─────────────────────────────────────────
 *
 * There are four in this repo and they disagree:
 *
 *   - `lib/commissioner/permissions.ts` `isCommissioner` checks `League.userId`
 *     ONLY, so it 403s a co-commissioner from ~40 `/api/commissioner/**` routes
 *     while the settings routes let the same person in.
 *   - `resolveActiveLeagueContext` is the most complete but collapses
 *     commissioner and co-commissioner into one boolean, and this screen has to
 *     tell them apart — the whole point of its access panel is the boundary
 *     between the two.
 *   - `ImportedLeagueCommitService` never sets `LeagueTeam.isCommissioner` at
 *     all, so any predicate reading only that flag misses every MFL/ESPN/Yahoo
 *     commissioner.
 *
 * This uses `getLeagueRole`, which distinguishes the roles AND checks
 * `League.userId` first — and `League.userId` is the importing user, so the
 * imported-league gap above is covered for the case that actually occurs.
 *
 * ⚠ IT DELIBERATELY DOES NOT ADD A FIFTH PREDICATE, AND DOES NOT WIDEN
 * `getLeagueRole`. Teaching that function to also trust the attestation audit
 * record would have granted settings-route write access to a new population,
 * because `requireCommissionerRole` is built on it. Read-only screen, existing
 * gate, no new surface area.
 */

export type CommissionerAccessDenied = {
  allowed: false
  /** What the person actually is here, so the blocked state can say so. */
  role: LeagueRole
  leagueName: string
  reason: string
}

export type CommissionerTile = {
  key: 'health' | 'needs-you' | 'deadline' | 'managers' | 'claimed' | 'sync'
  label: string
  state: SectionState<{ value: string; sub: string | null }>
  tone: 'good' | 'warn' | 'bad' | 'neutral'
}

export type CommissionerSettingRow = {
  key: string
  state: SectionState<string>
}

export type CommissionerAccessRow = {
  handle: string
  initials: string
  role: 'commissioner' | 'co_commissioner'
  isYou: boolean
  /**
   * WHERE this person runs the league. An imported league has two authorities: AllFantasy gives
   * its owner (`League.userId`, the importer) the commissioner tools here, and the platform
   * publishes its own commissioner. `both` is one person holding both; a native league is always
   * `allfantasy`, because there is no second platform.
   */
  basis: 'allfantasy' | 'platform' | 'both'
}

type AccessTeam = {
  isCommissioner?: boolean | null
  isCoCommissioner?: boolean | null
  ownerName?: string | null
  teamName?: string | null
  claimedByUserId?: string | null
}

/**
 * "Who can run this league", for the hub's access panel.
 *
 * 🛑 THE PANEL WAS EMPTY FOR EVERY MFL, FLEAFLICKER AND FANTRAX LEAGUE. It lists teams whose
 * `LeagueTeam.isCommissioner`/`isCoCommissioner` flag is set, and only the Sleeper, ESPN and Yahoo
 * adapters ever set one — those three providers publish commissioners, the others do not. So the
 * commissioner looking at the panel was told nobody runs their league.
 *
 * 🛑 AND WHERE A FLAG EXISTED IT LEFT OUT THE PERSON RUNNING THE LEAGUE HERE. `getLeagueRole` makes
 * the AllFantasy owner the head commissioner "regardless of imported Sleeper flags", so an importer
 * who is not the platform's commissioner opens this hub as its commissioner — and the panel listed
 * only the platform's flags. Seen 2026-10-01: Layes23 imported "EFL Dynasty League" and ran its
 * hub; the panel named only Altoidman, Sleeper's commissioner. The flags are still listed exactly as
 * published; the owner is added beside them, and `basis` says which authority each row is.
 *
 * Display only: it grants nothing and reads no new predicate. The owner row repeats what
 * `getLeagueRole` already decided, and a viewer the gate admitted on no other basis is listed with
 * the role it proved — the same answer that let them onto this screen.
 */
export function buildCommissionerAccessRows(
  teams: readonly AccessTeam[],
  userId: string,
  viewerRole: LeagueRole,
  league: { ownerUserId?: string | null; native?: boolean; language?: string } = {},
): CommissionerAccessRow[] {
  const { ownerUserId = null, native = false } = league
  // The fallbacks below stand in for a name, so they are worded in the reader's language too.
  const m = messagesFor(commissionerHubMessages, league.language)
  const YOU = m.you
  const handleOf = (t: AccessTeam | undefined, fallback: string) => t?.ownerName?.trim() || t?.teamName?.trim() || fallback

  const flagged: CommissionerAccessRow[] = teams
    .filter((t) => t.isCommissioner || t.isCoCommissioner)
    .map((t) => {
      const handle = handleOf(t, m.unknownManager)
      const isOwner = Boolean(ownerUserId) && t.claimedByUserId === ownerUserId
      return {
        handle,
        initials: initialsOf(handle),
        role: t.isCommissioner || isOwner ? ('commissioner' as const) : ('co_commissioner' as const),
        isYou: t.claimedByUserId === userId,
        basis: native ? ('allfantasy' as const) : isOwner ? ('both' as const) : ('platform' as const),
      }
    })

  const rows = [...flagged]
  const listed = (id: string) => teams.some((t) => t.claimedByUserId === id && (t.isCommissioner || t.isCoCommissioner))

  if (ownerUserId && !listed(ownerUserId)) {
    const handle = handleOf(teams.find((t) => t.claimedByUserId === ownerUserId), ownerUserId === userId ? YOU : m.leagueOwner)
    rows.push({ handle, initials: initialsOf(handle), role: 'commissioner', isYou: ownerUserId === userId, basis: 'allfantasy' })
  }

  if ((viewerRole === 'commissioner' || viewerRole === 'co_commissioner') && !rows.some((r) => r.isYou)) {
    const handle = handleOf(teams.find((t) => t.claimedByUserId === userId), YOU)
    rows.push({ handle, initials: initialsOf(handle), role: viewerRole, isYou: true, basis: 'allfantasy' })
  }

  // Commissioners before co-commissioners; within a role, whoever runs it here comes first.
  const rank = (r: CommissionerAccessRow) => (r.role === 'commissioner' ? 0 : 2) + (r.basis === 'platform' ? 1 : 0)
  return rows.sort((a, b) => rank(a) - rank(b))
}

/**
 * Proof that the commissioner gate passed for one league and one viewer.
 *
 * ⚠ ONLY `getCommissionerHub` CAN MAKE ONE. The hub streams its heavier reports
 * (charts, the audit timeline) in their own Suspense boundaries, and those
 * loaders take a grant rather than a bare league id — so a report cannot be
 * rendered for a league whose gate was never run, even by a caller that forgets
 * to check. The brand is a compile-time guarantee; there is no runtime token.
 */
declare const GRANT: unique symbol
export type CommissionerGrant = {
  readonly [GRANT]: true
  readonly leagueId: string
  readonly userId: string
  readonly platform: string
  readonly platformLeagueId: string | null
  readonly season: number | null
  /** `claimedByUserId` is the AllFantasy account that runs the team — chat is matched to teams by it. */
  readonly teams: ReadonlyArray<{ name: string; platformUserId: string | null; claimedByUserId?: string | null }>
}

export type { MemberActivityRow } from './commissioner/activity'

/**
 * The league's Commissioner OS format template, and what the viewer may do about it.
 *
 * A platform cannot publish "this league promotes and relegates" — Sleeper has no such setting — so
 * a template is the owner's statement of how the league is really run. See
 * app/api/leagues/[leagueId]/commissioner-template/handler.ts for the write and its rules.
 */
export type CommissionerFormatTemplate = {
  /** The pinned template. `resolved: false` is a pin to a version that is not published. */
  applied: { id: string; version: string; label: string; resolved: boolean } | null
  /** Templates the OWNER may apply here. Empty for anyone else, and while one is applied. */
  offers: Array<{ id: string; label: string; description: string }>
  /** Only the league's owner may apply or remove a template. */
  canChange: boolean
}

export type CommissionerHubData = {
  allowed: true
  formatCards: CommissionerFormatCard[]
  formatTemplate: CommissionerFormatTemplate
  network: { id: string; name: string; role: string } | null
  history: CommissionerHistory
  grant: CommissionerGrant
  league: {
    id: string
    name: string
    platform: string
    sport?: string
    sleeperDraftId?: string
    season: number | null
    native: boolean
    /**
     * The budget the trade grader prices budget moves against, and whether it is set HERE: only for a platform whose
     * import records none (Fantrax, Yahoo). `value` null = not known, so budget in a trade reads as not graded.
     */
    waiverBudget?: { value: number | null; settableHere: boolean }
  }
  roto?: boolean
  visualFormat?: string
  /** The viewer's own role — drives the co-commissioner boundary note. */
  role: 'commissioner' | 'co_commissioner'
  /** `League.userId`. The Discord bridge routes accept only this person. */
  viewerIsOwner: boolean
  /**
   * May send an @everyone announcement from this screen: any viewer who passed this screen's gate
   * (head commissioner or co-commissioner — `canBroadcast`), in a league AllFantasy runs. The 10b
   * composer lists imported leagues read-only, so the button is not offered on them.
   */
  viewerCanBroadcast: boolean
  tiles: CommissionerTile[]
  /** Urgent work, first on every width. Replaces the old single attention list. */
  tasks: TaskCardsResult
  /** Stated when there are no cards, because an empty list is not a quiet league. */
  tasksEmptyReason: string | null
  health: {
    /** The canonical engine score (`getCommissionerHubHealthForUser`). */
    score: SectionState<{ score: number; status: string; summary: string; confidencePct: number }>
    flags: HealthFlag[]
  }
  /** Who is playing — see ./commissioner/activity.ts for why imported leagues are judged by moves. */
  members: LeagueMemberActivity
  calendar: LeagueCalendar & { ics: string | null }
  areas: LeagueArea[]
  workflows: Workflow[]
  communities: CommunityChannel[]
  recipes: {
    values: Record<RecipeKey, boolean>
    saved: boolean
    updatedAt: string | null
    /** False until the platform toggle is set — saved switches do not send yet. */
    sendEnabled: boolean
    catalog: Array<{ key: RecipeKey; label: string; description: string; cadence: string; unavailable: string | null }>
    /**
     * "Chimmy speaks up in league chat" — `League.settings.chimmySpeaksUp`, default ON. Off silences
     * every Chimmy moment (weekly awards, trade takes …); see lib/league-chat/chimmyMoments.ts.
     */
    chimmySpeaksUp: boolean
  }
  /** The charts whose rows this loader already holds; the rest stream in. */
  charts: { scoring: HubChart | null; balance: HubChart | null; engagement: HubChart | null }
  settings: CommissionerSettingRow[]
  access: CommissionerAccessRow[]
  /**
   * True when nobody has actually read this league yet, so every health number
   * on the screen is a shape rather than a measurement.
   *
   * ⚠ WITHOUT THIS THE TILES RENDER GREEN FOR A LEAGUE WE KNOW NOTHING ABOUT.
   * "0 inactive managers" and "we have never looked" produce identical tiles,
   * and the first one is a claim we cannot support.
   */
  unread: boolean
  /** Integrity coverage is checked on the dedicated monitor; this section does not infer a clean league. */
  disputes: UnavailableSection
  /**
   * Whether this league's standings are published at `/standings/{id}`.
   *
   * ⚠ SHOWN ONLY TO PEOPLE WHO CAN CHANGE IT. It sits on this screen and
   * nowhere else because publishing a league's names to the open web is a
   * commissioner decision, and the person who made it is the person who should
   * be reminded it is still on.
   */
  publicStandings: { enabled: boolean; url: string }
  /** FAAB left per manager and what the last waiver run did — see commissionerWaivers.ts. */
  waivers: WaiverOversight
  /** The hero band's key art: this league's own format loop, or the robot king. */
  art: HubArt
  /** This league's chat, for the footer. */
  chatHref: string
  /** Teams nobody has connected to an AllFantasy account — the band's invite prompt. */
  unclaimedTeams: number
  /** Managers with no move in the window, by name — people, never empty seats. */
  quietManagers: string[]
  /**
   * Commissioner depth (AF Commissioner, ./coreDepthAccess.ts). Locked, the waiver oversight read
   * and the calendar export were skipped here and the screen draws locks over member activity,
   * the charts, automations, waivers and the audit log. Absent renders everything, as before.
   */
  depth?: CoreDepthAccess | null
  /** Dynasty leagues only; null (or absent) for every other league, which renders as before. */
  dynasty?: CommissionerHubDynasty | null
  /**
   * Salary Cap leagues with a stored cap only (lib/commissioner-hub/salaryCapHubReads.ts): each team's
   * cap space, contracts ending, the tag/extension window and rollover. Absent everywhere else.
   */
  salaryCap?: SalaryCapHubHealth | null
  /**
   * Set when the imported activity is too old to judge (`staleActivityReason`) — the same rule that
   * withholds the health score and member activity. The health breakdown and the activity charts
   * read it so they stay silent on the same leagues. Absent on a fresh or native league.
   */
  activityStale?: { days: number; reason: string } | null
}

export type CommissionerHubResult = CommissionerHubData | CommissionerAccessDenied

/**
 * A dynasty league's extra health: what the pick-balance bars and the rollover checklist draw. The
 * matching flags are already in `health.flags` (and so in the task cards).
 */
export type CommissionerHubDynasty = {
  picks: DynastyPickBalance
  /** Null when the taxi read did not complete. */
  taxi: DynastyTaxiOverLimit | null
  /**
   * The dynasty rollover wizard's own steps and states (lib/season-rollover/dynastyRolloverWizard.ts),
   * read from the league as the wizard reads it. Null for an imported league — its platform runs the
   * rollover — and for a native one with no finished season on file.
   */
  rollover: {
    season: number
    nextSeason: number
    seasonOver: boolean
    started: boolean
    steps: DynastyRolloverStep[]
    /** The wizard itself is on this screen, so the checklist can link to it. */
    wizardHref: string | null
  } | null
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * Reads a league setting out of the ingested `settings` snapshot, falling back
 * to the column only when the column can be trusted.
 *
 * ⚠ THE COLUMNS CARRY SCHEMA DEFAULTS AND CANNOT BE DISTINGUISHED FROM REAL
 * VALUES. `playoffStartWeek` is `@default(14)` and `playoffTeams` is
 * `@default(4)`, so a league that was never configured reads exactly like one
 * configured to the same numbers. The importer also renames Sleeper's keys on
 * the way in — `playoff_week_start` becomes `playoff_start_week` and
 * `trade_deadline` becomes `trade_deadline_week` — so the JSON is both the more
 * trustworthy source and the one with the awkward names.
 */
function readSetting(settings: unknown, keys: string[]): number | null {
  if (!settings || typeof settings !== 'object') return null
  const bag = settings as Record<string, unknown>
  for (const key of keys) {
    const raw = bag[key]
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
      return Number(raw)
    }
  }
  // Sleeper's own payload is often nested one level down under `settings`.
  const nested = bag.settings
  if (nested && typeof nested === 'object' && nested !== bag) return readSetting(nested, keys)
  return null
}

function readAbsoluteDeadline(settings: unknown, keys: string[]): string | null {
  if (!settings || typeof settings !== 'object') return null
  const bag = settings as Record<string, unknown>
  const date = keys.map((key) => absoluteCalendarTime(bag[key])).find(Boolean)
  return date ?? (bag.settings === bag ? null : readAbsoluteDeadline(bag.settings, keys))
}

const WAIVER_TYPE_LABEL: Record<string, string> = {
  faab: 'FAAB blind bidding',
  rolling: 'Rolling waiver priority',
  reverse_standings: 'Reverse standings priority',
  fcfs: 'First come, first served',
  standard: 'Standard waiver priority',
  off: 'No waivers — free agents are instant',
}
const WAIVER_TYPE_LABEL_ES: Record<string, string> = {
  faab: 'Pujas FAAB a ciegas',
  rolling: 'Prioridad de reclamo rotativa',
  reverse_standings: 'Prioridad por clasificación inversa',
  fcfs: 'Por orden de llegada',
  standard: 'Prioridad de reclamo estándar',
  off: 'Sin agentes libres en espera: los fichajes son inmediatos',
}

const UNRESOLVED_TASK = new Set(['open', 'in_progress', 'waiting_on_manager', 'waiting_on_league_vote'])

/**
 * A roster's starting slots as the platform stored them.
 *
 * Sleeper keeps a flat `starters` array; leagues created here keep
 * `lineup_sections.starters` rows. Sleeper's `"0"` empty-slot marker is dropped at
 * import, so an empty slot is a SHORTER list — `emptyStarterSlots` counts it against
 * the league's rules. Null means the shape could not be read — never "no starters".
 */
function starterSlots(playerData: unknown): unknown[] | null {
  if (!playerData || typeof playerData !== 'object' || Array.isArray(playerData)) return null
  const data = playerData as Record<string, unknown>
  if (Array.isArray(data.starters)) return data.starters
  const sections = getNormalizedLineupSections(playerData).starters
  if (sections.length > 0) return sections.map((row) => (row as Record<string, unknown>)?.id ?? null)
  return null
}

/**
 * One naming rule for the whole hub, shared with the abandoned-teams list: the balance chart used
 * to print an importer's literal "Unknown" three times over for three open slots.
 */
function teamLabel(
  t: { teamName?: string | null; ownerName?: string | null; externalId?: string | null },
  language = 'en',
): string {
  return teamDisplayName(t, language)
}

/** First regular-season NFL kickoff per week. SportsGame holds up to 4 rows a fixture; min() is safe. */
async function readWeekStarts(season: number | null, sport: string): Promise<Map<number, Date>> {
  const out = new Map<number, Date>()
  if (season == null || sport.toUpperCase() !== 'NFL') return out
  const rows = await prisma.sportsGame
    .groupBy({
      by: ['week'],
      where: { sport: 'NFL', season, seasonType: 'regular', week: { not: null }, startTime: { not: null } },
      _min: { startTime: true },
    })
    .catch(() => [])
  for (const r of rows) {
    if (r.week != null && r._min.startTime) out.set(r.week, r._min.startTime)
  }
  return out
}

/** League-chat polls from the last 60 days. Anything unreadable is skipped, not fatal. */
async function readRecentPolls(leagueId: string, now: Date): Promise<LeaguePoll[] | null> {
  try {
    const rows = await prisma.leagueChatMessage.findMany({
      where: {
        leagueId,
        createdAt: { gte: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000) },
        NOT: { metadata: { path: ['poll'], equals: Prisma.AnyNull } },
      },
      select: { id: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    return rows.flatMap((r) => {
      // No viewer: only counts and deadlines are needed, never who voted.
      const poll = readViewerPoll(r.metadata, null)
      return poll ? [{ ...poll, id: r.id, postedAt: r.createdAt.toISOString() }] : []
    })
  } catch {
    return null
  }
}

/** The league's open fair play flags, so a stored copy of one already settled is not put back on the to-do list. */
async function readOpenFlagIds(leagueId: string): Promise<Set<string> | null> {
  try {
    const rows = await prisma.integrityFlag.findMany({ where: { leagueId, status: 'open' }, select: { id: true } })
    return new Set(rows.map((r) => r.id))
  } catch {
    return null
  }
}

export async function getCommissionerHub(input: {
  leagueId: string
  userId: string
  /** Already derived for the shell; filtered to this league by the caller. */
  issues: CoreIssue[]
  now?: Date
  /** The viewer's commissioner depth; null or absent loads everything. */
  depth?: CoreDepthAccess | null
  /**
   * The reader's language (2026-10-05). The hub's composed sentences — flags, task cards, tiles,
   * reasons — are written in it here, at the source, where the values they are built from are in
   * hand; a sentence translated by pattern at render comes out half Spanish. Default English.
   */
  language?: string
}): Promise<CommissionerHubResult> {
  const { leagueId, userId, issues } = input
  const language = input.language ?? 'en'
  const m = messagesFor(commissionerHubMessages, language)
  const now = input.now ?? new Date()
  const depthOpen = input.depth?.unlocked !== false

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      name: true,
      userId: true,
      platform: true,
      platformLeagueId: true,
      sport: true,
      season: true,
      status: true,
      settings: true,
      waiverBudget: true,
      starters: true,
      scoring: true,
      bbWaiversEnabled: true,
      bbFaEnabled: true,
      lockAllMoves: true,
      lastSyncedAt: true,
      syncStatus: true,
      tradeDeadlineWeek: true,
      playoffStartWeek: true,
      playoffTeams: true,
      leagueType: true,
      leagueVariant: true,
      keeperCount: true,
      keeperCostSystem: true,
      keeperRoundPenalty: true,
      guillotineMode: true,
      survivorMode: true,
      bestBallMode: true,
      isDynasty: true,
      lifecycleState: true,
      rosterSize: true,
      taxiSlots: true,
    },
  })

  const leagueName = leagueDisplayName(league?.name)

  /*
   * ── The gate ──────────────────────────────────────────────────────────
   *
   * Resolved here, server-side, before a single figure is read. The nav item
   * calls the same function through `canSeeCommissionerTab` below, so the tab's
   * absence and this guard cannot disagree — which is the thing the design's
   * role switcher is a cosmetic demonstration OF, and which has to be real.
   */
  const role = league ? await getLeagueRole(leagueId, userId) : null

  if (!league || (role !== 'commissioner' && role !== 'co_commissioner')) {
    return {
      allowed: false,
      role,
      leagueName,
      reason: m.commissionersOnly,
    }
  }

  const platform = String(league.platform ?? 'manual').toLowerCase()
  const sport = String(league.sport ?? 'NFL')
  const native = resolveWriteAuthority({ platform, settings: league.settings }) === 'NATIVE'
  const platformName = platformLabel(platform)
  const seasonStatus = (league.status ?? '').toLowerCase()
  // Dynasty-family leagues get the dynasty health signals; nothing else changes for anyone else.
  const dynastyLeague = usesDynastyBackground(league)
  // Salary Cap leagues get their cap section; started here so it reads beside everything below.
  const salaryCapRead: Promise<SalaryCapHubHealth | null> = isSalaryCapWorkspaceLeague(league)
    ? loadSalaryCapHubHealth(leagueId)
    : Promise.resolve(null)

  /*
   * ⚠ LOADED ONLY AFTER THE GATE PASSES. Reading health for a league the caller
   * cannot see would leak its shape through timing and through any error that
   * escaped, and it is work nobody is going to look at.
   *
   * Every read settles on its own. One failing table costs its own section,
   * which then says so — never the whole screen.
   */
  const rules = commissionerActivityRules(league)
  const teamsRead = prisma.leagueTeam
    .findMany({
      where: { leagueId },
      select: {
        id: true,
        externalId: true,
        teamName: true,
        ownerName: true,
        platformUserId: true,
        claimedByUserId: true,
        isCommissioner: true,
        isCoCommissioner: true,
        isOrphan: true,
        wins: true,
        losses: true,
        ties: true,
        pointsFor: true,
      },
    })
    .catch(() => [])
  const activityReadsPromise = readMemberActivityInputs(leagueId, native)
  const importedActivity = native ? undefined : Promise.all([teamsRead, activityReadsPromise]).then(([teams, reads]) =>
    importedActivityCounts(reads, teams, now, MANAGER_INACTIVE_AFTER_DAYS, language))

  const [
    teams,
    storedWaiverSettings,
    rosters,
    waivers,
    healthSnapshots,
    draftSettings,
    matchups,
    polls,
    workspaceTasks,
    discordLink,
    weekStarts,
    sendEnabled,
    activityReads,
    reviewSignals,
    networkMember,
    history,
    dynastyRollover,
    eliminated,
    weeklyChecklist,
    openFlagIds,
  ] = await Promise.all([
    teamsRead,
    prisma.leagueWaiverSettings
      .findUnique({
        where: { leagueId },
        select: { waiverType: true, faabBudget: true, processingDayOfWeek: true, processingTimeUtc: true },
      })
      .catch(() => null),
    prisma.roster
      .findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true, platformUserId: true, playerData: true } })
      .catch(() => []),
    // Seven queries (commissionerWaivers.ts), for a panel a locked viewer is not shown.
    depthOpen
      ? getCommissionerWaiverOversight({ leagueId, platform, role, now, language }).catch(
          (): WaiverOversight => ({
            available: false,
            reason: m.waiverReadFailed,
          }),
        )
      : Promise.resolve<WaiverOversight>({
          available: false,
          reason: m.waiverOversightUpsell,
        }),
    getCommissionerHubHealthForUser(userId, [
      {
        id: leagueId,
        name: leagueName,
        isCommissioner: true,
        platform,
        sport,
        season: league.season,
        status: league.status,
        lastSyncedAt: league.lastSyncedAt,
      } as unknown as Parameters<typeof getCommissionerHubHealthForUser>[1][number],
    ], { dynastySignals: dynastyLeague, importedActivity }).catch(() => []),
    native
      ? prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftDateUtc: true } }).catch(() => null)
      : Promise.resolve(null),
    league.platformLeagueId && league.season != null
      ? prisma.weeklyMatchup
          .findMany({
            where: { leagueId: league.platformLeagueId, seasonYear: league.season },
            select: { rosterId: true, week: true, matchupId: true, pointsFor: true, pointsAgainst: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    readRecentPolls(leagueId, now),
    prisma.commissionerWorkspaceTask
      .findMany({
        where: { leagueId, status: { in: [...UNRESOLVED_TASK] } },
        select: { id: true, sourceKey: true, title: true, description: true, priority: true, dueAt: true, relatedLinks: true },
        // One row per team for some findings, folded into one card (commissioner/workspaceCards.ts): a cap of 20
        // filled up with those rows and dropped whatever else was stored.
        orderBy: { createdAt: 'asc' },
        take: 200,
      })
      .catch(() => []),
    prisma.discordLeagueChannel
      .findFirst({
        where: { leagueId },
        select: { channelName: true, guild: { select: { guildName: true } } },
      })
      .catch(() => null),
    readWeekStarts(league.season, sport),
    getBoolean(RECIPES_SEND_TOGGLE).catch(() => false),
    activityReadsPromise,
    // The old all-leagues hub's review work, so this league reads the same in both views.
    readReviewSignals([{ id: leagueId, native, status: league.status, lifecycleState: league.lifecycleState }], now, userId)
      .then((r) => r.byLeague.get(leagueId) ?? NO_REVIEW_SIGNALS)
      .catch(() => NO_REVIEW_SIGNALS),
    Promise.resolve().then(() => prisma.commissionerNetworkMember.findFirst({
      where: { leagueId, network: { ownerUserId: userId } },
      select: { role: true, network: { select: { id: true, name: true } } },
    })).catch(() => null),
    loadCommissionerHistory(leagueId, native, { platform, sport, settings: league.settings }, language).catch((): CommissionerHistory => ({ tradeAvailable: false, draftAvailable: false, trades: [], drafts: [], tradeNote: m.tradeHistoryUnread, draftNote: m.draftHistoryUnread })),
    // The dynasty rollover wizard's own read (the card below renders it too): native dynasty only.
    dynastyLeague && native
      ? readDynastyRolloverView(leagueId, userId).catch((): DynastyRolloverView | null => null)
      : Promise.resolve<DynastyRolloverView | null>(null),
    readEliminatedTeams(leagueId).catch(() => null),
    // This week's jobs, for a league AllFantasy runs: cards on the one to-do list below, not a list of their own.
    native ? readWeeklyChecklist(leagueId, now).catch(() => null) : Promise.resolve(null),
    readOpenFlagIds(leagueId),
  ])
  const playingTeams = eliminated ? teams.filter((t) => !(eliminated.teamIds?.has(t.id) ?? false)) : []
  /* A Fantrax row is AllFantasy's bootstrap defaults, never the league's rules (waiverRowMeta.ts). */
  const waiverSettings = importedWaiverSettings(storedWaiverSettings, platform)

  const profile = resolveCommissionerLeagueProfile({
    league,
    commissionerRole: role,
    networkMembership: networkMember
      ? { networkId: networkMember.network.id, role: networkMember.role === 'host' ? 'host' : 'member', label: networkMember.network.name }
      : null,
  })

  // The dynasty format card (formatCards.ts) — read only for a dynasty league, so every other
  // league's hub is unchanged.
  const dynastyFacts = usesDynastyBackground(league)
    ? await loadDynastyFormatFacts({
        leagueId,
        native,
        variant: profile.canonicalFormatId === 'devy' ? 'devy' : profile.canonicalFormatId === 'c2c' ? 'c2c' : null,
        league: { rosterSize: league.rosterSize, taxiSlots: league.taxiSlots },
      }).catch(() => null)
    : null

  const teamCount = teams.length || rosters.length
  const settingsJson = league.settings

  /*
   * "Nobody has read this league" and "this league is healthy" produce the same
   * tiles unless something says otherwise. `lastSyncedAt` is that something: a
   * league that has never synced has no basis for any of these numbers.
   */
  const unread = league.lastSyncedAt == null && !native

  const syncAgeMs = league.lastSyncedAt ? now.getTime() - league.lastSyncedAt.getTime() : null
  const syncStale = syncAgeMs != null && syncAgeMs > 6 * 60 * 60 * 1000

  /*
   * Claimed teams are the only ones we can call active — an unclaimed team is a
   * team nobody has connected to an AllFantasy account, which says nothing
   * about whether its manager is engaged on the platform itself.
   */
  const claimed = teams.filter((t) => t.claimedByUserId).length

  const teamByPlatformUser = new Map(
    teams.filter((t) => t.platformUserId).map((t) => [t.platformUserId as string, t]),
  )
  const teamByExternal = new Map(teams.map((t) => [t.externalId, t]))

  const hubLeague = {
    id: leagueId,
    name: leagueName,
    platform,
    sport,
    platformLeagueId: league.platformLeagueId,
    season: league.season,
    native,
  }

  // ── Season position ─────────────────────────────────────────────────────
  const statedWeek = leagueWeekFromSettings(settingsJson)
  const seasonComplete = ['complete', 'completed', 'finished'].includes(seasonStatus)
  const scoredWeeks = (matchups ?? []).filter((m) => isScored(m) &&
    (seasonComplete || statedWeek == null || m.week < statedWeek)).map((m) => m.week)
  const lastPlayedWeek = scoredWeeks.length > 0 ? Math.max(...scoredWeeks) : null
  const currentWeek = statedWeek ?? (lastPlayedWeek != null ? lastPlayedWeek + 1 : null)

  /*
   * The platform's JSON first. The columns are trusted only for a native league,
   * where AllFantasy wrote them itself — on an import `playoffStartWeek` is the
   * schema default (14) whenever the platform did not say.
   */
  const rawDeadline =
    readSetting(settingsJson, ['trade_deadline_week', 'trade_deadline']) ??
    (native ? (league.tradeDeadlineWeek ?? null) : null)
  const regularWeeks = regularSeasonWeeks(settingsJson)
  const noTradeDeadline =
    rawDeadline != null && (rawDeadline >= 99 || (regularWeeks != null && rawDeadline > regularWeeks))
  const tradeDeadline =
    tradeDeadlineWeek(settingsJson) ?? (noTradeDeadline || rawDeadline == null || rawDeadline <= 0 ? null : rawDeadline)
  const playoffStart =
    playoffStartWeek(settingsJson) ?? (native && league.playoffStartWeek ? league.playoffStartWeek : null)
  // Guilly leagues have no playoffs; the week on file is the column's default or the platform's own.
  const guilly = guillyFormat(league) != null
  const eliminationFormat =
    league.guillotineMode === true ||
    /guillotine|survivor|zombie/i.test(`${league.leagueType ?? ''} ${league.leagueVariant ?? ''}`)

  // ── Health flags ────────────────────────────────────────────────────────
  const inAppLink = (label: string, href: string) => ({ label, href, external: false })
  // If the provider feed stops, withhold manager judgments and surface the sync task.
  const staleReason = staleActivityReason({ native, lastSyncedAt: league.lastSyncedAt, now, language })
  const activityStale = staleReason != null
  const staleDays = syncAgeMs != null ? Math.floor(syncAgeMs / (24 * 60 * 60 * 1000)) : 0
  const stale = staleReason
    ? {
        reason: staleReason,
        action: inAppLink(m.resyncLeague, `/core/sync?league=${encodeURIComponent(leagueId)}`),
      }
    : null
  const replaceGuide = inAppLink(m.replaceManager, '#workflow-replace-manager')
  const duesTracker = readDuesTracker(settingsJson)

  // The same judgement the league Overview's commissioner card shows.
  const memberActivity: LeagueMemberActivity = memberActivityFromReads(
    activityReads,
    teams,
    now,
    MANAGER_INACTIVE_AFTER_DAYS,
    language,
  )
  const memberRows = memberActivity.available ? memberActivity.data.rows : null

  const quietManagers = memberRows && !activityStale ? quietManagerNames(memberRows, teams, native, userId) : []

  // ── Dynasty signals ─────────────────────────────────────────────────────
  const dynastySignals = dynastyLeague
    ? healthSnapshots.find((s) => s.leagueId === leagueId)?.dynasty ?? null
    : null
  const dynasty: CommissionerHubDynasty | null = dynastyLeague
    ? {
        picks: dynastySignals?.picks ?? { measured: false, reason: 'missing' },
        taxi: dynastySignals?.taxi ?? null,
        rollover: dynastyRollover
          ? {
              season: dynastyRollover.input.season,
              nextSeason: dynastyRollover.nextSeason,
              seasonOver: dynastyRollover.input.seasonOver,
              started: dynastyRollover.input.started,
              steps: dynastyRollover.plan.steps,
              // RolloverWizard renders for the head commissioner while `show` is on.
              wizardHref: role === 'commissioner' && dynastyRollover.show ? '#ch-rollover' : null,
            }
          : null,
      }
    : null
  const salaryCap = await salaryCapRead
  const capLink = salaryCap ? inAppLink('', salaryCap.capHref) : null
  const salaryCapFlags: HealthFlag[] = salaryCap
    ? [capOverFlag(salaryCap, capLink, language), capExpiringFlag(salaryCap, inAppLink('', salaryCap.contractsHref), language)]
    : []
  const dynastyFlags: HealthFlag[] = dynasty
    ? [
        pickBalanceFlag(dynasty.picks, inAppLink('', '#ch-dynasty-picks'), language),
        rookieOrderFlag(
          native
            ? { kind: 'native', rollover: dynastyRollover?.input ?? null }
            : { kind: 'imported', platformLabel: platformName },
          dynasty.rollover?.wizardHref ? inAppLink('', dynasty.rollover.wizardHref) : null,
          language,
        ),
        taxiOverLimitFlag(
          dynasty.taxi,
          native ? inAppLink('', `/league/${encodeURIComponent(leagueId)}`) : null,
          language,
        ),
      ]
    : []

  /*
   * The "no moves in 14 days" warning's graded record (2026-11-20), in a league AllFantasy hosts — the one clock it is
   * graded on. The same loader and bands as the commissioner's health decision in Chimmy (`inactiveFlagRecord.ts`), so
   * the hub and Chimmy say the same thing about how far to trust it. Memoised by its store; a failure reads as none.
   */
  const inactiveRecord = native ? inactiveFlagHubRecord(await loadInactiveFlagRecord().catch(() => null)) : null

  const orphanTeams = unownedTeamNames(playingTeams, language)
  const flags = rankFlags([
    abandonedTeamsFlag({
      managers: memberRows,
      inactiveRecord,
      activityReason: memberActivity.available ? null : memberActivity.reason,
      orphanTeams,
      totalTeams: Math.max(0, teamCount - (teams.length - playingTeams.length)),
      action: orphanTeams.length === 0
        ? inAppLink(m.openManagerActivity, '#ch-members')
        : native
        ? inAppLink(m.openOrphanTeams, `/league/${encodeURIComponent(leagueId)}/orphan-teams`)
        : replaceGuide,
      stale,
      language,
    }),
    missingLineupsFlag({
      platform,
      inSeason: rules.lineupsExpected && eliminated != null,
      stale,
      /*
       * A roster row with no team behind it is a leftover (a previous owner's row the
       * sync no longer touches) — not a lineup anyone can set. Skipped, not named.
       */
      rosters: rosters.flatMap((r) => {
        if (!eliminated || eliminated.rosterIds.has(r.id) || eliminated.rosterIds.has(r.redraftRosterId ?? '')) return []
        const team = teamByPlatformUser.get(r.platformUserId)
        return team && !(eliminated.teamIds?.has(team.id) ?? false) ? [{ name: teamLabel(team, language), starters: starterSlots(r.playerData) }] : []
      }),
      // A stored lineup has no empty-slot marker, so holes are counted against the rules.
      requiredStarters: readRequiredStarterCount(league),
      action: native
        ? inAppLink(m.openLeague, `/league/${encodeURIComponent(leagueId)}`)
        : (() => {
            const link = verifiedHandoff(hubLeague, 'league')
            return link ? { label: link.label, href: link.href, external: true } : null
          })(),
      language,
    }),
    unequalSchedulesFlag({
      games: matchups ?? [],
      rosterIds: teams.map((t) => t.externalId),
      teamName: (id) => {
        const t = teamByExternal.get(id)
        return t ? teamLabel(t, language) : m.teamFallback(id)
      },
      throughWeek: lastPlayedWeek,
      eliminationFormat,
      roto: rules.roto,
      action: inAppLink(m.openSchedule, `/league/${encodeURIComponent(leagueId)}?view=schedule`),
      language,
    }),
    unpaidDuesFlag({
      tracker: duesTracker,
      teams: teams.map((t) => ({ id: t.id, name: teamLabel(t, language) })),
      action: inAppLink(m.openDuesTracker, `/league/${encodeURIComponent(leagueId)}?view=settings`),
      language,
    }),
    unresolvedVotesFlag({
      polls,
      now,
      action: inAppLink(m.openLeagueChat, `/league/${encodeURIComponent(leagueId)}?view=league_chat`),
      language,
    }),
    ...dynastyFlags,
    ...salaryCapFlags,
  ])

  // ── Calendar ────────────────────────────────────────────────────────────
  const unpaidFlag = flags.find((f) => f.key === 'dues')
  const open = polls ? openPolls(polls, now) : []
  const calendar = buildLeagueCalendar({
    now,
    leagueId,
    platformLabel: platformName,
    native,
    followsRenewal: followsRenewalAutomatically(platform),
    status: league.status,
    season: league.season,
    draftAt: draftSettings?.draftDateUtc ?? null,
    lineupLockAt: rules.lineupsExpected ? readAbsoluteDeadline(settingsJson, ['lineupLockAt', 'lineup_lock_at']) : null,
    keeperDeadlineAt: readAbsoluteDeadline(settingsJson, ['keeperDeadlineAt', 'keeper_deadline_at']),
    waivers: waiverSettings
      ? {
          type: waiverSettings.waiverType ?? null,
          // Sleeper's daily schedule is not mapped; mirror defaults are not a
          // provider deadline and must not create a calendar reminder.
          dayOfWeek: platform === 'sleeper' ? null : waiverSettings.processingDayOfWeek ?? null,
          timeUtc: platform === 'sleeper' ? null : waiverSettings.processingTimeUtc ?? null,
        }
      : null,
    tradeDeadlineWeek: noTradeDeadline ? null : tradeDeadline,
    noTradeDeadline,
    pickTradeDeadline: (() => {
      const rule = pickTradeDeadlineFor(league)
      return rule.mode === 'same' ? null : rule
    })(),
    playoffStartWeek: playoffStart,
    noPlayoffs: guilly,
    currentWeek,
    weekStarts,
    dues: duesTracker
      ? {
          enabled: duesTracker.enabled,
          amountLabel: duesTracker.amount != null ? formatMoney(duesTracker.amount, duesTracker.currency) : null,
          unpaid: unpaidFlag && unpaidFlag.measured ? unpaidFlag.count : 0,
        }
      : null,
    polls: open.map((p) => ({ id: p.id, question: p.question, closesAt: p.closesAt })),
    language,
  })
  // The calendar is free to read; exporting it to a calendar app is AF Commissioner. Null hides both export buttons.
  const ics = depthOpen
    ? buildIcs({
        leagueId,
        leagueName,
        events: calendar.events,
        now,
        language,
        appUrl: `${getBaseUrl()}/core/commissioner?league=${encodeURIComponent(leagueId)}`,
      })
    : null
  const upcoming = nextDeadline(calendar)

  // ── Canonical health score ─────────────────────────────────────────────
  // A stale import is NOT scored — see resolveHubHealthScore for the measured contradiction.
  const snapshot = healthSnapshots.find((s) => s.leagueId === leagueId) ?? null
  /*
   * What this page shows is what Chimmy reads (2026-11-20): the snapshot goes to Commissioner OS's five-minute fact,
   * so "how healthy is my league?" asked right after opening the hub gets these numbers, not a second build. Access
   * was proved above. Not awaited and never throws — a failed write only means Chimmy derives as before.
   */
  void primeCommissionerHealthSnapshot({ userId, leagueId }, snapshot, { dynastySignals: dynastyLeague, dynastyLeague })
  const healthScore: CommissionerHubData['health']['score'] = resolveHubHealthScore({
    snapshot,
    unread,
    activityStale,
    staleDays,
    language,
  })

  // ── Tasks ───────────────────────────────────────────────────────────────
  const tasks = buildTaskCards({
    issues,
    suppressInactiveFindings: !rules.inactivityExpected || !eliminated || !memberActivity.available || activityStale,
    flags,
    language,
    staleSync: activityStale
      ? { days: staleDays, href: `/core/sync?league=${encodeURIComponent(leagueId)}`, platformLabel: platformName }
      : null,
    calendar: calendar.events,
    signals: { leagueId, values: reviewSignals },
    checklist: weeklyChecklist?.applies ? weeklyChecklist.items : null,
    lineupsExpected: rules.lineupsExpected,
    openFlagIds,
    workspace: workspaceTasks.map((w) => {
      const links = Array.isArray(w.relatedLinks) ? (w.relatedLinks as Array<Record<string, unknown>>) : []
      const href = links.map((l) => (typeof l?.href === 'string' ? l.href : null)).find((h) => h && h.startsWith('/')) ?? null
      return {
        id: w.id,
        sourceKey: w.sourceKey,
        title: w.title,
        description: w.description,
        priority: w.priority,
        dueAt: w.dueAt,
        href,
      }
    }),
  })

  // ── Tiles ───────────────────────────────────────────────────────────────
  const taskCount = tasks.cards.length + tasks.overflow.length
  const worstTask = tasks.cards[0]?.severity ?? null
  const activityMeasured = !activityStale && memberActivity.available && memberActivity.data.rows.some((row) => row.status !== 'unknown')
  const tiles: CommissionerTile[] = [
    {
      key: 'health',
      label: m.tileHealth,
      tone: !healthScore.available
        ? 'neutral'
        : healthScore.data.score >= 70
          ? 'good'
          : healthScore.data.score >= 45
            ? 'warn'
            : 'bad',
      state: healthScore.available
        ? {
            available: true,
            data: {
              value: String(Math.round(healthScore.data.score)),
              // A stale import never reaches here: resolveHubHealthScore withholds its score.
              sub: m.healthSub(humanStatus(healthScore.data.status, language), Math.round(healthScore.data.confidencePct)),
            },
          }
        : { available: false, reason: healthScore.reason },
    },
    {
      key: 'needs-you',
      label: m.tileNeedsYou,
      tone: worstTask === 'bad' ? 'bad' : worstTask === 'warn' ? 'warn' : taskCount > 0 ? 'neutral' : 'good',
      state: {
        available: true,
        data: {
          value: String(taskCount),
          sub: taskCount === 0 ? m.needsYouNone : m.needsYouSome,
        },
      },
    },
    {
      key: 'deadline',
      label: m.tileDeadline,
      tone: upcoming?.status === 'soon' ? 'warn' : 'neutral',
      state: upcoming
        ? { available: true, data: { value: upcoming.title, sub: upcoming.whenLabel } }
        : {
            available: false,
            reason: m.deadlineNone,
          },
    },
    {
      key: 'managers',
      label: m.tileManagers,
      tone:
        activityMeasured && memberActivity.available
          ? memberActivity.data.inactive > 0
            ? 'warn'
            : 'good'
          : 'neutral',
      state: activityStale
        ? {
            available: false,
            reason: m.managersStale(staleDays),
          }
        : activityMeasured && memberActivity.available
          ? {
              available: true,
              data: {
                value: String(memberActivity.data.active),
                sub: m.managersSub(memberActivity.data.total, memberActivity.data.inactive, MANAGER_INACTIVE_AFTER_DAYS),
              },
            }
          : { available: false, reason: memberActivity.available ? m.managersUnmeasured : memberActivity.reason },
    },
    {
      key: 'claimed',
      label: m.tileClaimed,
      tone: claimed === teamCount && teamCount > 0 ? 'good' : 'neutral',
      state:
        teamCount > 0
          ? {
              available: true,
              data: {
                value: String(claimed),
                sub: claimed === teamCount ? m.claimedAll(teamCount) : m.claimedSome(teamCount, teamCount - claimed),
              },
            }
          : {
              available: false,
              reason: m.noTeamsIngested,
            },
    },
    {
      key: 'sync',
      label: m.tileSync,
      tone: unread ? 'warn' : syncStale ? 'warn' : 'good',
      state: native
        ? { available: true, data: { value: m.syncLive, sub: m.syncLiveSub } }
        : unread
          ? {
              available: false,
              reason: m.neverSyncedReason,
            }
          : {
              available: true,
              data: {
                value: syncStale ? m.syncStale : m.syncOk,
                sub: describeSyncAge(syncAgeMs, language),
              },
            },
    },
  ]

  const settings: CommissionerSettingRow[] = [
    {
      key: m.settingTradeDeadline,
      state: describeTradeDeadline(settingsJson, league.tradeDeadlineWeek ?? null, language),
    },
    {
      key: 'Playoffs',
      state: guilly
        ? { available: true, data: m.playoffsNoneGuilly }
        : describePlayoffs(settingsJson, league.playoffStartWeek ?? null, league.playoffTeams ?? null, language),
    },
    {
      key: m.settingWaivers,
      state: waiverSettings?.waiverType
        ? {
            available: true,
            data: (() => {
              const kind = String(waiverSettings.waiverType).toLowerCase()
              const label = m.waiverTypeLabel(kind, WAIVER_TYPE_LABEL[kind], WAIVER_TYPE_LABEL_ES[kind])
              return kind === 'faab' && waiverSettings.faabBudget != null ? `${label} · ${formatFaab(waiverSettings.faabBudget)}` : label
            })(),
          }
        : {
            available: false,
            reason: m.noWaiverSettings,
          },
    },
  ]

  const access = buildCommissionerAccessRows(teams, userId, role, { ownerUserId: league.userId, native, language })

  const recipeSettings = readRecipeSettings(settingsJson, platform)
  const viewerIsOwner = league.userId === userId
  // The gate above admitted only commissioner and co-commissioner, which is exactly `canBroadcast`.
  const viewerCanBroadcast = native

  const grant = {
    leagueId,
    userId,
    platform,
    platformLeagueId: league.platformLeagueId ?? null,
    season: league.season ?? null,
    teams: teams.map((t) => ({
      name: teamLabel(t, language),
      platformUserId: t.platformUserId ?? null,
      claimedByUserId: t.claimedByUserId ?? null,
    })),
  } as unknown as CommissionerGrant

  return {
    allowed: true,
    roto: rules.roto,
    visualFormat: league.guillotineMode && !/survivor/i.test(profile.conceptId ?? '') ? 'guillotine'
      : profile.conceptId === 'survivor_guillotine' ? 'survivor_guillotine'
        : profile.canonicalFormatId ?? (eliminationFormat ? 'elimination' : undefined),
    formatCards: commissionerFormatCards(profile, league.leagueType, language, dynastyFacts ? { ...dynastyFacts, native } : null),
    formatTemplate: {
      applied: profile.template
        ? {
            id: profile.template.id,
            version: profile.template.version,
            label: profile.template.definition?.label ?? profile.template.key,
            resolved: Boolean(profile.template.definition),
          }
        : null,
      // The same rule the write enforces, so the screen never offers what the server would refuse.
      offers:
        viewerIsOwner && !profile.template
          ? applicableTemplates({ sport: league.sport, canonicalFormatId: profile.canonicalFormatId, teamCount: teams.length }).map(
              (t) => ({ id: t.id, label: t.label, description: t.description }),
            )
          : [],
      canChange: viewerIsOwner,
    },
    network: networkMember ? { id: networkMember.network.id, name: networkMember.network.name, role: networkMember.role } : null,
    history,
    grant,
    league: {
      id: leagueId,
      name: leagueName,
      platform,
      sport,
      season: league.season ?? null,
      native,
      ...(platform === 'sleeper' && (isDynastyLeague(league) || homeRookieOrder(league.settings))
        ? { sleeperDraftId: leagueId } : {}),
      waiverBudget: {
        value: waiverBudgetOnFile({ platform: league.platform, waiverBudget: league.waiverBudget, settings: league.settings }),
        settableHere: importCarriesNoWaiverBudget(league.platform),
      },
    },
    role,
    viewerIsOwner,
    viewerCanBroadcast,
    tiles,
    tasks,
    tasksEmptyReason:
      taskCount > 0
        ? null
        : unread
          ? m.tasksEmptyNeverSynced
          : m.tasksEmptyQuiet,
    health: { score: healthScore, flags },
    // Absent rather than null on every other league, so its hub data is exactly what it was.
    ...(dynasty ? { dynasty } : {}),
    ...(salaryCap ? { salaryCap } : {}),
    members: activityStale ? { available: false, reason: stale?.reason ?? '' } : memberActivity,
    ...(stale ? { activityStale: { days: staleDays, reason: stale.reason } } : {}),
    calendar: { ...calendar, ics },
    areas: buildLeagueAreas(hubLeague, language),
    workflows: buildWorkflows(hubLeague, language),
    communities: buildCommunities({
      language,
      league: hubLeague,
      viewerIsOwner,
      viewerCanBroadcast,
      discord: discordLink
        ? { guildName: discordLink.guild?.guildName ?? null, channelName: discordLink.channelName ?? null }
        : null,
      datedEventCount: calendar.events.filter((e) => e.at && e.status !== 'past').length,
      payment: {
        link: duesTracker?.paymentLink ?? null,
        provider: duesTracker?.paymentProvider ?? null,
        tracked: Boolean(duesTracker?.enabled),
      },
      claimedTeams: claimed,
      totalTeams: teamCount,
    }),
    recipes: {
      ...recipeSettings,
      sendEnabled,
      catalog: RECIPES.map((r) => recipeCatalogEntry(r, { platform, sport, bestBall: isBestBallLeagueRow(league), guilly }, language)),
      chimmySpeaksUp: readChimmySpeaksUp(settingsJson),
    },
    charts: {
      scoring: matchups && !rules.roto ? scoringChart(matchups, { currentWeek: statedWeek, complete: seasonComplete }, language) : null,
      balance: rules.roto ? null : balanceChart(
        teams.map((t) => ({ name: teamLabel(t, language), wins: t.wins, losses: t.losses, ties: t.ties, pointsFor: t.pointsFor })),
        language,
      ),
      engagement: memberRows && !activityStale ? engagementChart(memberRows, language) : null,
    },
    settings,
    access,
    unread,
    disputes: {
      available: false,
      reason: native
        ? m.disputesNative
        : m.disputesImported,
    },
    publicStandings: {
      /*
       * Read from the same `League.settings` key the public page checks, so the
       * two can never disagree about whether a league is published.
       */
      enabled:
        Boolean(settingsJson) &&
        typeof settingsJson === 'object' &&
        (settingsJson as Record<string, unknown>).publicStandings === true,
      url: `/standings/${leagueId}`,
    },
    waivers,
    art: leagueHubArt({ ...league, settings: settingsJson }),
    chatHref: `/league/${encodeURIComponent(leagueId)}?view=league_chat`,
    // Ingested teams only: a league with no team rows has nothing to invite anyone to yet.
    unclaimedTeams: teams.length > 0 ? teams.length - claimed : 0,
    quietManagers,
    depth: input.depth ?? null,
  }
}

function humanStatus(status: string, language = 'en'): string {
  return messagesFor(commissionerHubMessages, language).healthStatus(status)
}

function describeSyncAge(ms: number | null, language = 'en'): string {
  const m = messagesFor(commissionerHubMessages, language)
  if (ms == null) return m.syncAgeNever
  const minutes = Math.floor(ms / 60000)
  if (minutes < 1) return m.syncAgeNow
  if (minutes < 60) return m.syncAgeMinutes(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return m.syncAgeHours(hours)
  return m.syncAgeDays(Math.floor(hours / 24))
}

/**
 * ⚠ `99` MEANS "NO TRADE DEADLINE", NOT WEEK 99. Four production leagues carry
 * it, and so does any week past the regular season's length. Printing "Week 99"
 * would be the literal value and the wrong fact.
 */
function describeTradeDeadline(settings: unknown, column: number | null, language = 'en'): SectionState<string> {
  const m = messagesFor(commissionerHubMessages, language)
  const fromJson = readSetting(settings, ['trade_deadline_week', 'trade_deadline'])
  const week = fromJson ?? column
  if (week == null) {
    return {
      available: false,
      reason: m.notPublished,
    }
  }
  if (week >= 99) {
    return { available: true, data: m.noTradeDeadline }
  }
  return { available: true, data: m.tradeDeadlineWeek(week) }
}

function describePlayoffs(
  settings: unknown,
  startColumn: number | null,
  teamsColumn: number | null,
  language = 'en',
): SectionState<string> {
  const m = messagesFor(commissionerHubMessages, language)
  const start = readSetting(settings, ['playoff_start_week', 'playoff_week_start'])
  const teams = readSetting(settings, ['playoff_teams', 'playoffTeams'])

  /*
   * Only the JSON is trusted for these two. `playoffStartWeek` is
   * `@default(14)` and `playoffTeams` is `@default(4)`, so the columns cannot
   * distinguish a league configured that way from one never configured at all —
   * and this screen is read by the person who would have to act on it being
   * wrong.
   */
  if (start == null && teams == null) {
    const columnsAreDefaults = startColumn === 14 && teamsColumn === 4
    return {
      available: false,
      reason: columnsAreDefaults ? m.playoffsDefaults : m.notPublished,
    }
  }

  const parts: string[] = []
  if (teams != null) parts.push(m.playoffsTop(teams))
  if (start != null) parts.push(m.playoffsFrom(start))
  return { available: true, data: parts.join(' · ') }
}

/**
 * Whether to render the Commissioner nav item at all.
 *
 * ⚠ ABSENCE, NOT A DISABLED STATE. The handoff is explicit that role-gated UI is
 * omitted for people without access rather than shown greyed out, because a
 * disabled control still tells you the feature exists and that you are not
 * allowed to use it. Nothing is leaked by a tab that was never drawn.
 *
 * This is a cheap check by design — it answers "do you run ANY league", which
 * is what a global nav item can honestly reflect. Whether you run THIS league
 * is decided by `getCommissionerHub` above, server-side, on every render.
 */
export function canSeeCommissionerTab(commissionerLeagueCount: number): boolean {
  return commissionerLeagueCount > 0
}
