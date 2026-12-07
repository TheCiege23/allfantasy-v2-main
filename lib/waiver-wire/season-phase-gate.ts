/**
 * Loads the inputs of the season-phase waiver policy (lib/waiver-wire/season-phase-policy.ts) and
 * answers it for one team or for a whole waiver run. Used by the add/drop route, `createClaim`, the
 * processor and the settings GET.
 *
 * If the phase or draft cannot be read, roster moves stay locked until the policy is available.
 */
import { prisma } from '@/lib/prisma'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/carryDynastyRosters'
import { parseWaiverEngineConfig } from './waiver-engine-config'
import {
  readDynastyOffseasonWaiverRule,
  readDynastyWaiverOpenDate,
  readOffseasonWaiverRule,
  readPlayoffWaiverRule,
  type OffseasonWaiverRule,
  type PlayoffWaiverRule,
} from './hub-waiver-options'
import {
  dynastyWaiverOpensAt,
  resolveWaiverPhasePolicy,
  resolveWaiverSeasonPhase,
  type BestBallRosterPolicy,
  type DynastyOffseasonState,
  type WaiverPhasePolicy,
  type WaiverSeasonPhase,
} from './season-phase-policy'
import { resolveBestBallLeagueState } from '@/lib/bestball/bestBallLeagueState'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'

export type WaiverPhaseContext = {
  phase: WaiverSeasonPhase
  offseasonRule: OffseasonWaiverRule
  playoffRule: PlayoffWaiverRule
  dynastyFamily: boolean
  /** The latest native season, for the title-bracket read. */
  seasonId: string | null
  /** A native Classic Best Ball league's saved waiver / free-agency switches; null for every other league. */
  bestBallRoster?: BestBallRosterPolicy | null
  /** A dynasty-family league in its offseason, year two or later: the commissioner's rule and what it needs. */
  dynastyOffseason?: DynastyOffseasonState | null
}

/**
 * 🛑 A YEAR-TWO DYNASTY LEAGUE WAITING FOR ITS ROOKIE DRAFT IS IN ITS OFFSEASON, NOT "BEFORE THE DRAFT".
 * `createNextLeagueDraft` puts the league back in `pre_draft` with a new open draft, and until 2026-11-30
 * this gate read that exactly like a brand-new league: every claim and add refused with "closed until the
 * draft is complete", from the moment the rookie draft was created — while the lifecycle gate
 * (isDynastyOffseasonMoveAllowed) meant the same window to be open. Now the commissioner's dynasty
 * offseason rule decides it. A rookie draft actually being picked (`drafting`) stays closed, and a
 * brand-new league (no completed season) keeps the plain pre-draft lock.
 */
export function isDynastyRookieDraftWait(input: {
  dynastyFamily: boolean
  lifecycleState: string | null | undefined
  hasCompletedSeason: boolean
}): boolean {
  return input.dynastyFamily && input.hasCompletedSeason && String(input.lifecycleState ?? '') === 'pre_draft'
}

/**
 * The saved transaction policy of a NATIVE CLASSIC Best Ball league, or null.
 *
 * ⚠ GUILLY + BEST BALL IS DELIBERATELY NULL. Its lineups are automatic but its survivors claim the
 * chopped rosters through waivers/FAAB; it is stored as `guillotineMode` + `settings.best_ball` with
 * `bestBallMode` false (lib/guillotine/guillotineBestBall.ts), and the guard below also refuses any
 * guillotine-flagged row in case both flags are ever set. An imported league is the platform's call,
 * the same rule `tradeSettingsResolver` applies to best ball trades.
 */
export function resolveBestBallRosterPolicy(league: {
  platform?: string | null
  bestBallMode?: boolean | null
  leagueVariant?: string | null
  leagueType?: string | null
  guillotineMode?: boolean | null
  bbWaiversEnabled?: boolean | null
  bbFaEnabled?: boolean | null
  /** `League.settings`: an imported league made official on AllFantasy keeps its own policy (lib/league/switching). */
  settings: unknown
}): BestBallRosterPolicy | null {
  // Read through the one best ball read model (lib/bestball/bestBallLeagueState.ts), which applies
  // exactly the rules above: Classic shape only, never a guillotine row, native only.
  const state = resolveBestBallLeagueState(league)
  const { waivers, freeAgency } = state.transactions
  if (state.shape !== 'classic' || waivers === null || freeAgency === null) return null
  return { waiversEnabled: waivers, freeAgencyEnabled: freeAgency }
}

const REGULAR: WaiverPhaseContext = {
  phase: 'regular',
  offseasonRule: 'closed',
  playoffRule: 'all_teams',
  dynastyFamily: false,
  seasonId: null,
}

export async function loadWaiverPhaseContext(leagueId: string, now: Date = new Date()): Promise<WaiverPhaseContext> {
  try {
    const [league, row, latest, completed] = await Promise.all([
      prisma.league.findUnique({
        where: { id: leagueId },
        select: {
          lifecycleState: true, status: true, leagueType: true, isDynasty: true,
          platform: true, bestBallMode: true, leagueVariant: true, guillotineMode: true,
          bbWaiversEnabled: true, bbFaEnabled: true, settings: true, timezone: true,
        },
      }),
      prisma.leagueWaiverSettings.findUnique({ where: { leagueId }, select: { waiverEngineConfig: true } }),
      prisma.redraftSeason.findFirst({
        where: { leagueId },
        orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
        select: { id: true, status: true, createdAt: true, updatedAt: true },
      }),
      prisma.redraftSeason.count({ where: { leagueId, status: 'complete' } }),
    ])
    if (!league) return REGULAR
    const dynastyFamily = isDynastyFamilyLeague(league)
    const hasCompletedSeason = Number(completed) > 0
    const beforeDraft = ['setup', 'pre_draft', 'draft', 'drafting', 'in_progress'].includes(String(league.lifecycleState || league.status || 'setup').toLowerCase())
    const draft = beforeDraft || dynastyFamily
      ? await prisma.draftSession.findFirst({ where: { leagueId, sessionKind: 'live' }, orderBy: { createdAt: 'desc' }, select: { status: true, createdAt: true } })
      : null
    const config = parseWaiverEngineConfig(row?.waiverEngineConfig ?? null)
    const rookieWait = isDynastyRookieDraftWait({ dynastyFamily, lifecycleState: league.lifecycleState, hasCompletedSeason })
    const phase: WaiverSeasonPhase = rookieWait
      ? 'offseason'
      : beforeDraft && draft?.status !== 'completed'
        ? 'pre_draft'
        : resolveWaiverSeasonPhase({
            lifecycleState: league.lifecycleState,
            latestSeasonStatus: latest?.status ?? null,
            hasCompletedSeason,
          })
    let dynastyOffseason: DynastyOffseasonState | null = null
    if (dynastyFamily && phase === 'offseason') {
      const rule = readDynastyOffseasonWaiverRule(config.dynasty_offseason_waivers)
      const monthDay = readDynastyWaiverOpenDate(config.dynasty_waivers_open_date)
      // The annual draft is created after its incoming season. Other live draft sessions do not
      // decide when this year's waiver window opens.
      const shell = latest?.status === 'setup' ? latest : null
      const [completedRookie, outgoingSeason] = await Promise.all([
        shell && (rule === 'after_rookie_draft' || (rule === 'on_date' && !monthDay))
          ? prisma.draftSession.findFirst({
              where: {
                leagueId,
                sessionKind: 'live',
                status: 'completed',
                draftModeLabel: { in: ['rookie', ANNUAL_C2C_DRAFT] },
                createdAt: { gte: shell.createdAt },
              },
              select: { id: true },
            })
          : null,
        shell && rule === 'on_date' && monthDay
          ? prisma.redraftSeason.findFirst({
              where: { leagueId, status: 'complete' },
              orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
              select: { updatedAt: true },
            })
          : null,
      ])
      // Creating a rookie draft can be done weeks after the outgoing season ended.
      const offseasonStartedAt = outgoingSeason?.updatedAt ?? shell?.createdAt ?? latest?.updatedAt ?? now
      dynastyOffseason = {
        rule,
        rookieDraftDone: Boolean(completedRookie),
        opensAt: monthDay ? dynastyWaiverOpensAt({ monthDay, offseasonStartedAt, timeZone: league.timezone }) : null,
        now,
        timeZone: league.timezone,
      }
    }
    return {
      phase,
      offseasonRule: readOffseasonWaiverRule(config.offseason_waiver_rules),
      playoffRule: readPlayoffWaiverRule(config.playoff_waiver_rules),
      dynastyFamily,
      seasonId: latest?.id ?? null,
      bestBallRoster: resolveBestBallRosterPolicy(league),
      dynastyOffseason,
    }
  } catch {
    return { ...REGULAR, phase: 'pre_draft' }
  }
}

/**
 * Generic `Roster.id`s whose team is out of the title bracket this season. `RedraftRoster.isEliminated`
 * is the bracket's own record: bracket generation sets it for every team that missed the playoffs and
 * each round's advance for its losers (resolveNflRedraftPlayoffRuntime.ts). A roster is matched by
 * `redraftRosterId`, else `platformUserId === ownerId`, the pairing the weekly reset uses.
 */
export async function loadTitleBracketEliminatedRosterIds(leagueId: string, seasonId: string): Promise<Set<string>> {
  const [redraft, rosters] = await Promise.all([
    prisma.redraftRoster.findMany({ where: { seasonId, leagueId }, select: { id: true, ownerId: true, isEliminated: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } }),
  ])
  const byId = new Map(redraft.map((r) => [r.id, r]))
  const byOwner = new Map(redraft.map((r) => [r.ownerId, r]))
  const out = new Set<string>()
  for (const r of rosters) {
    const match = (r.redraftRosterId ? byId.get(r.redraftRosterId) : undefined) ?? byOwner.get(r.platformUserId)
    if (match?.isEliminated) out.add(r.id)
  }
  return out
}

/** The policy for one team (`rosterId`), or the league-wide one when there is no team (null). */
export async function loadWaiverPhasePolicy(leagueId: string, rosterId: string | null): Promise<WaiverPhasePolicy> {
  const ctx = await loadWaiverPhaseContext(leagueId)
  let eliminated: boolean | null = null
  if (rosterId && ctx.phase === 'playoffs' && ctx.playoffRule === 'alive_only' && ctx.seasonId) {
    eliminated = await loadTitleBracketEliminatedRosterIds(leagueId, ctx.seasonId)
      .then((ids) => ids.has(rosterId))
      .catch(() => null)
  }
  return resolveWaiverPhasePolicy({ ...ctx, eliminated })
}

/**
 * For a waiver run: the phase refusal for each claiming team, or null when its claim may run.
 * The eliminated set is read once per run, only when the alive-only rule is in force.
 */
export async function loadWaiverRunPhaseGate(leagueId: string): Promise<(rosterId: string) => string | null> {
  const ctx = await loadWaiverPhaseContext(leagueId)
  let eliminated: Set<string> | null = null
  if (ctx.phase === 'playoffs' && ctx.playoffRule === 'alive_only' && ctx.seasonId) {
    eliminated = await loadTitleBracketEliminatedRosterIds(leagueId, ctx.seasonId).catch(() => null)
  }
  return (rosterId: string) => {
    const policy = resolveWaiverPhasePolicy({ ...ctx, eliminated: eliminated ? eliminated.has(rosterId) : null })
    return policy.claimsAllowed ? null : policy.reason
  }
}

/**
 * Rebuild priority (AF Commissioner waiver extra, lib/waivers/waiverExtras.ts): once the playoffs begin,
 * the teams out of the title bracket. Empty before the playoffs, or when the bracket cannot be read.
 */
export async function loadRebuildPriorityRosterIds(leagueId: string): Promise<Set<string>> {
  const ctx = await loadWaiverPhaseContext(leagueId)
  if (ctx.phase !== 'playoffs' || !ctx.seasonId) return new Set()
  return loadTitleBracketEliminatedRosterIds(leagueId, ctx.seasonId).catch(() => new Set<string>())
}
