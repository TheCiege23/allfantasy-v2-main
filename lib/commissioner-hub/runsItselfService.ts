import 'server-only'

/**
 * The reads behind "What runs itself" (./runsItself.ts) for one league: its switches, what its format needs, and what
 * AllFantasy recorded doing in the last seven days.
 *
 * ⚠ The record is read table by table, each on its own: one table that cannot be read costs its line, never the page.
 * The caller checks league access.
 */
import { prisma } from '@/lib/prisma'
import { bestBallLineupSetsItself, resolveBestBallLeagueState } from '@/lib/bestball/bestBallLeagueState'
import { isBigBrotherLeagueLike } from '@/lib/big-brother/isBigBrotherLeagueLike'
import { resolveCommissionerOsDepth } from '@/lib/commissioner-ui/commissionerOsDepth'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { eliminationFormat } from '@/lib/core-app/railMatchupMode'
import { RECIPES, RECIPES_SEND_TOGGLE, RECIPE_KEYS, defaultRecipeValue, readRecipeSettings, recipeCatalogEntry, type RecipeKey } from '@/lib/core-app/commissioner/recipes'
import { readAutopilotSettings } from '@/lib/deadline-autopilot/autopilot'
import { autopilotEntitled, autopilotSendEnabled } from '@/lib/deadline-autopilot/autopilotService'
import { getBoolean } from '@/lib/feature-toggle'
import { TRANSACTION_SCAN_ACTION } from '@/lib/integrity/scanTransactionPatterns'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { readChimmySpeaksUp } from '@/lib/league-chat/chimmyIdentity'
import { TRADE_AUTO_APPROVED_ACTION } from '@/lib/league-trade-engine/tradeReviewAutoApproveService'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { isPirateLeague } from '@/lib/pirate/rules'
import { leagueHasNoPlayoffs } from '@/lib/playoff-settings/noPlayoffFormats'
import { seasonHasNoPlayoffs } from '@/lib/redraft/seasonWithoutPlayoffs'
import { readLiveRookieOrderSettings } from '@/lib/rookie-order/liveRookieOrderService'
import { isAutoPostSweepDisabled, storylineEntitled } from '@/lib/storyline-studio/storylineService'
import { readStorylineSettings } from '@/lib/storyline-studio/storylineSettings'
import { SURVIVOR_VARIANT } from '@/lib/survivor/constants'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'
import { readAutomationFacts } from './automationOverviewService'
import { readAutomationReceipts } from './readAutomationReceipts'
import { buildRunsItself, type RunsItselfFormat, type RunsItselfInput, type RunsItselfRecord, type RunsItselfView, type Tally } from './runsItself'

const WINDOW_MS = 7 * 86_400_000
const NONE: Tally = { n: 0, at: null }

const LEAGUE_SELECT = {
  id: true, userId: true, platform: true, sport: true, settings: true, lastSyncedAt: true, season: true,
  leagueType: true, leagueVariant: true, isDynasty: true, guillotineMode: true, bestBallMode: true, bestBallVariant: true,
  bbContestId: true, bbMatchupFormat: true, bbWaiversEnabled: true, bbFaEnabled: true, bbTradesEnabled: true,
  lockAllMoves: true, draftPickTrading: true, tradeReviewHours: true, tradeDeadlineWeek: true,
} as const

/** Which format's own engine runs the week, if one does. The same tests the engines use. */
export function runsItselfFormat(league: { leagueType?: string | null; leagueVariant?: string | null; guillotineMode?: boolean | null; settings?: unknown }): RunsItselfFormat | null {
  if (isBigBrotherLeagueLike(league)) return 'big_brother'
  if (isZombieLeagueLike(league)) return 'zombie'
  if (isPirateLeague(league)) return 'pirate'
  if ([league.leagueVariant, league.leagueType].some((v) => String(v ?? '').trim().toLowerCase() === SURVIVOR_VARIANT)) return 'survivor'
  return eliminationFormat(league) ? 'guillotine' : null
}

const tally = (rows: ReadonlyArray<{ createdAt: Date }>): Tally => ({
  n: rows.length,
  at: rows.length ? new Date(Math.max(...rows.map((r) => r.createdAt.getTime()))).toISOString() : null,
})

/** The last week whose every matchup is final. Null before one is. */
async function finalWeekOf(leagueId: string): Promise<number | null> {
  const season = await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true } })
  if (!season) return null
  const rows = await prisma.redraftMatchup.groupBy({ by: ['week', 'status'], where: { seasonId: season.id } })
  const open = new Set(rows.filter((r) => r.status !== 'final').map((r) => r.week))
  const closed = rows.filter((r) => r.status === 'final' && !open.has(r.week)).map((r) => r.week)
  return closed.length ? Math.max(...closed) : null
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

type FormatRecord = { events: Record<string, Tally>; chopped: string[] }

/** What the format's engine wrote since `start`, as the event names `./runsItself.ts` words. */
async function formatRecord(leagueId: string, format: RunsItselfFormat, start: Date): Promise<FormatRecord> {
  const createdAt = { gte: start }
  if (format === 'guillotine') {
    const rows = await prisma.guillotineElimination.findMany({
      where: { leagueId, eliminatedAt: { gte: start } }, orderBy: { eliminatedAt: 'asc' }, select: { eliminatedTeamName: true, eliminatedAt: true },
    })
    return { events: { chop: tally(rows.map((r) => ({ createdAt: r.eliminatedAt }))) }, chopped: rows.map((r) => r.eliminatedTeamName) }
  }
  if (format === 'big_brother') {
    const rows = await prisma.bigBrotherAuditLog.findMany({
      where: { leagueId, createdAt, eventType: { in: ['phase_transition', 'week_scored', 'eviction'] } },
      orderBy: { createdAt: 'desc' }, take: 200, select: { eventType: true, metadata: true, createdAt: true },
    })
    // A `phase_transition` with no `toPhase` is the commissioner's own action, or the season being created.
    const steps = rows.filter((r) => r.eventType === 'phase_transition' && asRecord(r.metadata).toPhase != null)
    return {
      events: {
        step: tally(steps),
        week_scored: tally(rows.filter((r) => r.eventType === 'week_scored')),
        eviction: tally(rows.filter((r) => r.eventType === 'eviction')),
      },
      chopped: [],
    }
  }
  if (format === 'survivor') {
    const rows = await prisma.survivorAuditEntry.findMany({
      where: { leagueId, createdAt, action: { in: ['council_closed', 'WEEK_ADVANCED', 'weekly_recap_posted'] } },
      orderBy: { createdAt: 'desc' }, take: 200, select: { action: true, createdAt: true },
    })
    const actions = [...new Set(rows.map((r) => r.action))]
    return { events: Object.fromEntries(actions.map((a) => [a, tally(rows.filter((r) => r.action === a))])), chopped: [] }
  }
  if (format === 'zombie') {
    const rows = await prisma.zombieWeeklyResolution.findMany({ where: { league: { leagueId }, resolvedAt: { gte: start } }, select: { resolvedAt: true } })
    return { events: { infections: tally(rows.flatMap((r) => (r.resolvedAt ? [{ createdAt: r.resolvedAt }] : []))) }, chopped: [] }
  }
  const rows = await prisma.pirateClaim.findMany({ where: { leagueId, transferredAt: { gte: start } }, select: { transferredAt: true } })
  return { events: { plunder: tally(rows.flatMap((r) => (r.transferredAt ? [{ createdAt: r.transferredAt }] : []))) }, chopped: [] }
}

/** The posts AllFantasy itself made in league chat. A storyline the commissioner posted by hand has an ordinary id. */
async function readPosts(leagueId: string, start: Date): Promise<Record<string, Tally>> {
  const autoStoryline = `storyline_${leagueId}_`
  const rows = await prisma.$queryRaw<Array<{ kind: string; n: number; at: Date }>>`
    SELECT COALESCE(metadata->'chimmyMoment'->>'kind', metadata->>'commissionerRecipe', 'storyline') AS kind,
           COUNT(*)::int AS n, MAX("createdAt") AS at
    FROM league_chat_messages
    WHERE "leagueId" = ${leagueId} AND "createdAt" >= ${start}
      AND (metadata->'chimmyMoment'->>'kind' IS NOT NULL OR metadata->>'commissionerRecipe' IS NOT NULL
           OR starts_with(id, ${autoStoryline}))
    GROUP BY 1`
  return Object.fromEntries(rows.map((r) => [r.kind, { n: Number(r.n), at: new Date(r.at).toISOString() }]))
}

export async function readRunsItselfRecord(
  leagueId: string,
  now: Date,
  league: { native: boolean; format: RunsItselfFormat | null; lastSyncedAt: Date | null },
): Promise<RunsItselfRecord> {
  const start = new Date(now.getTime() - WINDOW_MS)
  const lost = <T,>(empty: T) => (e: unknown): T => {
    console.warn('[runs-itself] a record could not be read', { leagueId, error: e instanceof Error ? e.message : String(e) })
    return empty
  }
  const noFormat: FormatRecord = { events: {}, chopped: [] }
  const noPosts: Record<string, Tally> = {}
  const { native, format } = league
  const audit = (actionType: string) =>
    prisma.leagueAuditLog.findMany({ where: { leagueId, actionType, createdAt: { gte: start } }, select: { createdAt: true } }).then(tally).catch(lost(NONE))

  const [waivers, lastWaiver, finalWeek, engine, playoffs, posts, scans, lastScan, approved, receipts] = await Promise.all([
    native
      ? prisma.waiverRun.findMany({ where: { leagueId, status: 'completed', runAt: { gte: start } }, select: { runAt: true } })
          .then((r) => tally(r.map((x) => ({ createdAt: x.runAt })))).catch(lost(NONE))
      : NONE,
    native ? prisma.waiverRun.findFirst({ where: { leagueId, status: 'completed' }, orderBy: { runAt: 'desc' }, select: { runAt: true } }).catch(lost(null)) : null,
    native ? finalWeekOf(leagueId).catch(lost(null)) : null,
    native && format ? formatRecord(leagueId, format, start).catch(lost(noFormat)) : noFormat,
    native
      ? prisma.leagueEvent.findMany({
          where: { leagueId, createdAt: { gte: start }, eventType: { in: ['playoffs.bracket.generated', 'playoffs.advancement', 'playoffs.champion.crowned'] } },
          select: { createdAt: true },
        }).then(tally).catch(lost(NONE))
      : NONE,
    readPosts(leagueId, start).catch(lost(noPosts)),
    audit(TRANSACTION_SCAN_ACTION),
    prisma.leagueAuditLog.findFirst({ where: { leagueId, actionType: TRANSACTION_SCAN_ACTION }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }).catch(lost(null)),
    native ? audit(TRADE_AUTO_APPROVED_ACTION) : NONE,
    native ? readAutomationReceipts(leagueId, start, now).catch(lost([])) : [],
  ])
  return {
    syncedAt: native ? null : league.lastSyncedAt?.toISOString() ?? null,
    waivers,
    lastWaiverRunAt: lastWaiver?.runAt.toISOString() ?? null,
    finalWeek,
    events: engine.events,
    chopped: engine.chopped,
    playoffs,
    posts,
    scans,
    lastScanAt: lastScan?.createdAt.toISOString() ?? null,
    autoApprovedTrades: approved,
    receipts,
  }
}

export async function readRunsItself(leagueId: string, userId: string, now: Date = new Date()): Promise<RunsItselfView | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: LEAGUE_SELECT })
  if (!league) return null
  const native = resolveWriteAuthority(league) === 'NATIVE'
  const format = native ? runsItselfFormat(league) : null
  const platform = String(league.platform ?? '')
  const sendsDeadlines = autopilotSendEnabled()
  const [read, depth, recipesSend, deadlinesEntitled, storyEntitled, record] = await Promise.all([
    native ? readAutomationFacts(leagueId) : null,
    resolveCommissionerOsDepth().catch(() => null),
    getBoolean(RECIPES_SEND_TOGGLE).catch(() => false),
    sendsDeadlines ? autopilotEntitled(league.userId) : false,
    storylineEntitled(userId),
    readRunsItselfRecord(leagueId, now, { native, format, lastSyncedAt: league.lastSyncedAt }),
  ])

  const recipeLeague = { platform, sport: String(league.sport ?? ''), bestBall: isBestBallLeagueRow(league), guilly: eliminationFormat(league) != null }
  const catalog: RunsItselfInput['messages']['catalog'] = {}
  for (const recipe of RECIPES) {
    // The weekly recap has its own Tuesday job; the other four wait for the platform to send them.
    if (recipe.key !== 'weeklyRecap' && !recipesSend) continue
    const en = recipeCatalogEntry(recipe, recipeLeague, 'en')
    if (en.unavailable != null) continue
    const es = recipeCatalogEntry(recipe, recipeLeague, 'es')
    catalog[recipe.key] = { label: { en: en.label, es: es.label }, detail: { en: en.description, es: es.description } }
  }

  const trades = resolveLeagueTradeSettings(league)
  const storyline = readStorylineSettings(league.settings)
  return buildRunsItself({
    leagueId,
    now,
    host: native ? null : platformLabel(platform),
    facts: read?.native ? read.facts : null,
    format,
    // Only a Classic Best Ball league can have them switched off; every other format claims players.
    hasWaivers: resolveBestBallLeagueState(league).transactions.waivers !== false,
    hasPlayoffs: !leagueHasNoPlayoffs(league) && !seasonHasNoPlayoffs(league),
    hasTrades: trades.tradesAllowed,
    commissionerReviewsTrades: trades.tradeReviewMode === 'commissioner',
    lineupSetsItself: bestBallLineupSetsItself(league),
    rookieOrderConfig: native ? { ...readLiveRookieOrderSettings(league.settings).config } : null,
    autoSubsOn: native ? asRecord(league.settings).nativeAutoSubsEnabled === true : null,
    messages: {
      chimmyOn: readChimmySpeaksUp(league.settings),
      recipes: readRecipeSettings(league.settings, platform).values,
      catalog,
      defaultOn: RECIPE_KEYS.filter((k: RecipeKey) => defaultRecipeValue(k, platform)),
      locked: depth != null && !depth.unlocked,
    },
    deadlines: sendsDeadlines ? { on: readAutopilotSettings(league.settings).enabled, entitled: deadlinesEntitled } : null,
    storyline: isAutoPostSweepDisabled() ? null : { on: storyline.autoPost, entitled: storyEntitled },
    record,
  })
}
