/**
 * GET: Compute and return rookie draft order preview. FREE: any member can see either order.
 * PUT: Save the rookie draft order config (league owner only).
 * Only for dynasty/C2C/devy leagues, future seasons (not first season).
 *
 * WORST RECORD FIRST IS FREE AND ON BY DEFAULT (owner's decision, 2026-11-19;
 * lib/rookie-order/automaticRookieOrder.ts). Any commissioner can switch the automatic order on or
 * off. Only switching it on with LOWEST MAX PF FIRST is the league owner's AF Commissioner plan,
 * refused here with AF_COMMISSIONER_REQUIRED. A max PF config already saved keeps its setting after
 * a plan lapses, and the draft is then seated worst record first.
 */
import { commissionerAccessResponse, canCommissionerAct } from '@/lib/league/commissionerAccess'
import { after, NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  computeRookieDraftOrder,
  saveRookieDraftOrderConfig,
  getRookieDraftOrderConfig,
} from '@/lib/league/rookieDraftOrder'
import { notifyCommissionerChange } from '@/lib/commissioner/CommissionerChangeNotifier'
import { publishRookieDraftOrderChange } from '@/lib/league-rules-explainer/rookieOrderChange'
import { isLeagueEntitledToLiveRookieOrder } from '@/lib/rookie-order/liveRookieOrderService'
import { automaticRookieOrderFromSettings } from '@/lib/rookie-order/automaticRookieOrder'

import { listHeldTeams } from '@/lib/league/viewerTeams'
import { canAccessLeague } from '@/lib/draft/access'
import { loadLeaguePickBoard } from '@/lib/dynasty-core/leaguePickBoardService'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import {
  drawSpecialRookieLottery, initialDraftWheel, previewSpecialRookieOrder, setRookieLotterySchedule, storedSpecialRookieOrder,
} from '@/lib/rookie-order/specialRookieOrderService'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'
import { rookieLotteryRevealEnd } from '@/lib/rookie-order/rookieBallLottery'
import { postRookieLotteryResults, rookieLotteryChatId } from '@/lib/rookie-order/rookieLotteryChat'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import {
  activeSpecialRookieOrder, isSpecialRookieOrderMode, rookieLotterySettings, SPECIAL_ROOKIE_ORDER_LABELS, type RookieLotteryFormat, type RookieLotteryRanking,
} from '@/lib/rookie-order/specialRookieOrder'

export const dynamic = 'force-dynamic'

function orderLabel(mode: unknown): string {
  return isSpecialRookieOrderMode(mode) ? SPECIAL_ROOKIE_ORDER_LABELS[mode] : mode === 'reverse_max_pf' ? 'Reverse Max PF' : 'Worst to First'
}

const LOTTERY_FORMAT_LABELS: Record<RookieLotteryFormat, string> = { nba_2027: 'New NBA format (2027)', weighted: 'Weighted lottery' }
const LOTTERY_RANKING_LABELS: Record<RookieLotteryRanking, string> = { record: 'Standings', max_pf: 'Max PF' }

/** First-round picks of this draft that changed hands: the team whose balls they ride on → who makes the pick. */
async function tradedFirsts(leagueId: string, userId: string, season: number) {
  const board = await loadLeaguePickBoard(leagueId, userId).then((read) => (read.ok ? read.board : null)).catch(() => null)
  const owners: Record<string, { rosterId: string; name: string }> = {}
  for (const team of board?.teams ?? []) {
    for (const pick of team.bySeason[season] ?? []) {
      if (pick.round === 1 && pick.originalRosterId && pick.originalRosterId !== team.rosterId) {
        owners[pick.originalRosterId] = { rosterId: team.rosterId, name: team.name }
      }
    }
  }
  return owners
}

/** On unless the league switched it off: worst record first is the default. */
async function rookieOrderIsAutomatic(leagueId: string, settings: unknown): Promise<boolean> {
  const dynasty = await prisma.dynastyLeagueConfig
    .findUnique({ where: { leagueId }, select: { rookiePickOrderMethod: true } })
    .catch(() => null)
  return automaticRookieOrderFromSettings(settings, dynasty?.rookiePickOrderMethod ?? null) !== null
}

const VALID_VARIANTS = new Set(['dynasty', 'devy', 'c2c', 'keeper'])

function isDynastyLike(league: { isDynasty: boolean; leagueVariant: string | null; settings: unknown }): boolean {
  if (league.isDynasty) return true
  const variant = (league.leagueVariant ?? '').toLowerCase()
  if (VALID_VARIANTS.has(variant)) return true
  const s = (league.settings as Record<string, unknown>) ?? {}
  const lt = ((s.league_type ?? s.leagueType ?? '') as string).toLowerCase()
  return VALID_VARIANTS.has(lt)
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { userId: true, isDynasty: true, leagueVariant: true, settings: true, season: true, platform: true },
  })
  if (!league) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Must be dynasty/C2C/devy/keeper
  if (!isDynastyLike(league)) {
    return NextResponse.json({ error: 'Only available for Dynasty, C2C, Devy, and Keeper leagues' }, { status: 400 })
  }

  const isCommissioner = await canCommissionerAct(leagueId, session.user.id, 'league')
  if (!isCommissioner && !(await canAccessLeague(leagueId, session.user.id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const search = new URL(req.url).searchParams
  const activeSpecialMode = activeSpecialRookieOrder(league.settings)
  const liveSeason = Number(search.get('liveSeason'))
  if (liveSeason > 0 && Number.isInteger(liveSeason) && isNativePlatform(league.platform)) {
    const stored = storedSpecialRookieOrder(league.settings)
    const saved = stored.ballLotteries?.[String(liveSeason)] ?? null
    // The stored playoff slots are placeholders when the draw ran before the playoffs ended.
    const lotteryTeams = new Set(saved?.oddsSnapshot.map((team) => team.rosterId))
    const lottery = saved?.playoffPending
      ? { ...saved, slotOrder: saved.slotOrder.filter((slot) => lotteryTeams.has(slot.rosterId)) }
      : saved
    const broadcast = rookieLotteryBroadcast(lottery)
    return NextResponse.json({
      active: activeSpecialMode === 'nba_lottery',
      scheduledAt: stored.ballLotterySchedules?.[String(liveSeason)] ?? null,
      broadcast,
    })
  }
  const [savedConfig, canAutomate, enabled] = await Promise.all([
    getRookieDraftOrderConfig(leagueId),
    isCommissioner ? isLeagueEntitledToLiveRookieOrder(league.userId) : Promise.resolve(false),
    rookieOrderIsAutomatic(leagueId, league.settings),
  ])
  const supportsSpecialOrders = isNativePlatform(league.platform)
  const requestedMode = search.get('mode')
  const previewMode = requestedMode === 'reverse_max_pf' || requestedMode === 'worst_to_first' ||
    (supportsSpecialOrders && isSpecialRookieOrderMode(requestedMode)) ? requestedMode : savedConfig?.mode ?? 'worst_to_first'
  const result = isSpecialRookieOrderMode(previewMode)
    ? await previewSpecialRookieOrder(leagueId, previewMode).then(async (preview) => {
      const broadcast = previewMode === 'nba_lottery' ? rookieLotteryBroadcast(preview.lottery) : null
      const revealing = broadcast?.startedAt && !broadcast.result
      const chatPosted = broadcast?.result ? Boolean(await prisma.leagueChatMessage.findUnique({
        where: { id: rookieLotteryChatId(leagueId, preview.season) }, select: { id: true },
      })) : false
      const [viewerRosterIds, pickOwners] = previewMode === 'nba_lottery'
        ? await Promise.all([
          listHeldTeams(leagueId, session.user!.id!).then((teams) => teams.map((team) => team.rosterId)),
          tradedFirsts(leagueId, session.user!.id!, preview.season),
        ])
        : [[], {}]
      return {
        ...preview, pickOwners, mode: previewMode, broadcast, chatPosted, viewerRosterIds,
        lottery: broadcast?.result ?? null,
        slots: revealing ? [] : preview.slots.map((slot) => ({ ...slot, teamName: slot.displayName })),
      }
    })
    : await computeRookieDraftOrder(leagueId, previewMode)

  return NextResponse.json({
    ...result,
    savedMode: savedConfig?.mode ?? null,
    lotterySettings: rookieLotterySettings(league.settings),
    supportsSpecialOrders,
    activeSpecialMode,
    enabled,
    isCommissioner,
    /** The league owner holds AF Commissioner, so lowest max PF first can be automated. */
    canAutomate,
  })
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { userId: true, isDynasty: true, leagueVariant: true, settings: true, platform: true, playoffLowerBracket: true },
  })
  if (!league) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const refused = await commissionerAccessResponse(leagueId, session.user.id, 'league')
  if (refused) return refused

  if (!isDynastyLike(league)) {
    return NextResponse.json({ error: 'Only available for Dynasty, C2C, Devy, and Keeper leagues' }, { status: 400 })
  }

  const body = await req.json().catch(() => ({}))
  const mode = body.mode === 'reverse_max_pf' || isSpecialRookieOrderMode(body.mode) ? body.mode : 'worst_to_first'
  if (isSpecialRookieOrderMode(mode) && !isNativePlatform(league.platform)) {
    return NextResponse.json({ error: 'This draft order requires a league hosted on AllFantasy.' }, { status: 400 })
  }
  const enabled = body.enabled !== false
  const before = rookieLotterySettings(league.settings)
  const lottery = mode === 'nba_lottery'
    ? {
      format: body.lotteryFormat === 'weighted' || body.lotteryFormat === 'nba_2027' ? body.lotteryFormat as RookieLotteryFormat : before.format,
      ranking: body.lotteryRanking === 'max_pf' || body.lotteryRanking === 'record' ? body.lotteryRanking as RookieLotteryRanking : before.ranking,
    }
    : null
  if (enabled && mode === 'consolation_finish' && (league.playoffLowerBracket === 'none' || league.playoffLowerBracket === 'toilet_bowl')) {
    return NextResponse.json({ error: 'Set the lower bracket to Consolation in Playoff Settings before enabling this draft order.' }, { status: 409 })
  }
  // Max PF is the paid part of the rookie order wherever it is used. A league already on it keeps it.
  const choosesMaxPf = mode === 'reverse_max_pf' || (lottery?.ranking === 'max_pf' && before.ranking !== 'max_pf')
  if (enabled && choosesMaxPf && !(await isLeagueEntitledToLiveRookieOrder(league.userId))) {
    return NextResponse.json(
      {
        error: 'AF Commissioner is required to order the rookie draft by lowest max points for.',
        errorCode: 'AF_COMMISSIONER_REQUIRED',
        upgradePath: '/upgrade?plan=commissioner',
      },
      { status: 402 },
    )
  }

  // What the settings page showed before this save: a league that never saved one is on, worst record first.
  const [oldConfig, wasEnabled] = await Promise.all([
    getRookieDraftOrderConfig(leagueId),
    rookieOrderIsAutomatic(leagueId, league.settings),
  ])
  const oldMode = oldConfig?.mode ?? 'worst_to_first'
  const wheel = mode === 'draft_wheel' && enabled ? await initialDraftWheel(leagueId) : undefined
  await saveRookieDraftOrderConfig(leagueId, { mode, enabled, wheel, ...(lottery ? { lottery } : {}), userId: session.user.id })

  // Notify chat
  const changes: { field: string; oldValue: string; newValue: string }[] = []
  if (oldMode !== mode) {
    changes.push({
      field: 'Rookie Draft Order Mode',
      oldValue: orderLabel(oldMode),
      newValue: orderLabel(mode),
    })
  }
  if (wasEnabled !== enabled) {
    changes.push({ field: 'Rookie Draft Auto-Order', oldValue: wasEnabled ? 'On' : 'Off', newValue: enabled ? 'On' : 'Off' })
  }
  if (lottery && lottery.format !== before.format) {
    changes.push({ field: 'Rookie Lottery Format', oldValue: LOTTERY_FORMAT_LABELS[before.format], newValue: LOTTERY_FORMAT_LABELS[lottery.format] })
  }
  if (lottery && lottery.ranking !== before.ranking) {
    changes.push({ field: 'Rookie Lottery Ranking', oldValue: LOTTERY_RANKING_LABELS[before.ranking], newValue: LOTTERY_RANKING_LABELS[lottery.ranking] })
  }
  if (changes.length > 0) {
    await notifyCommissionerChange(leagueId, session.user.id, 'Rookie Draft Settings', changes).catch(() => {})
  }

  // The popup's rookie order follows this setting; members get a "What changed" card when it moves.
  await publishRookieDraftOrderChange({ leagueId: leagueId, actorUserId: session.user.id, settingsBefore: league.settings })

  return NextResponse.json({ ok: true, mode, enabled })
}

function lotteryViewerUrl(leagueId: string, season: number) {
  return `https://www.allfantasy.ai/league/${encodeURIComponent(leagueId)}/rookie-lottery?season=${season}`
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  const refused = await commissionerAccessResponse(leagueId, userId, 'league')
  if (refused) return refused
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, platform: true } })
  if (!league || !isNativePlatform(league.platform) || activeSpecialRookieOrder(league.settings) !== 'nba_lottery') {
    return NextResponse.json({ error: 'Save NBA-style Ball Lottery as the active rule first.' }, { status: 409 })
  }
  const body = await req.json().catch(() => null)
  if (body?.action === 'publish_results') {
    const preview = await previewSpecialRookieOrder(leagueId, 'nba_lottery')
    if (!preview.lottery || rookieLotteryRevealEnd(preview.lottery) > Date.now()) {
      return NextResponse.json({ error: 'Wait for the live reveal to finish before posting results.' }, { status: 409 })
    }
    await postRookieLotteryResults({ leagueId, userId, season: preview.season, result: preview.lottery, viewerUrl: lotteryViewerUrl(leagueId, preview.season) })
    return NextResponse.json({ ok: true })
  }
  const input = body?.scheduledAt
  const date = typeof input === 'string' ? new Date(input) : null
  if (input !== null && (!date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now())) {
    return NextResponse.json({ error: 'Choose a future date and time for the lottery.' }, { status: 400 })
  }
  const scheduledAt = date?.toISOString() ?? null
  const saved = await setRookieLotterySchedule(leagueId, scheduledAt)
  if (!saved) return NextResponse.json({ error: 'This rookie lottery can no longer be scheduled.' }, { status: 409 })
  if (saved.changed) {
    const url = lotteryViewerUrl(leagueId, saved.season)
    const message = scheduledAt
      ? `The ${saved.season} rookie draft lottery is scheduled for ${scheduledAt.slice(0, 16).replace('T', ' ')} UTC. See your local time, ball count, and odds in the lottery room: ${url}`
      : `The ${saved.season} rookie draft lottery is awaiting a new time. Lottery room: ${url}`
    try {
      await createLeagueChatMessage(leagueId, userId, message, { type: 'system', metadata: { actionHref: url, rookieLotterySeason: saved.season } })
    } catch {
      return NextResponse.json({ ok: true, scheduledAt, warning: 'The schedule was saved, but the league chat announcement could not be posted.' })
    }
  }
  return NextResponse.json({ ok: true, scheduledAt })
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  const refused = await commissionerAccessResponse(leagueId, session.user.id, 'league')
  if (refused) return refused

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, platform: true } })
  if (!league || !isNativePlatform(league.platform) || activeSpecialRookieOrder(league.settings) !== 'nba_lottery') {
    return NextResponse.json({ error: 'Save NBA-style Ball Lottery as the active rule before drawing.' }, { status: 409 })
  }
  const preview = await drawSpecialRookieLottery(leagueId).catch(() => null)
  if (!preview?.lottery) {
    return NextResponse.json({ error: preview?.warning ?? 'The draw could not be completed. Reload and try again.' }, { status: 409 })
  }
  const result = preview.lottery
  const season = preview.season
  const actorUserId = session.user.id
  after(async () => {
    const remaining = rookieLotteryRevealEnd(result) - Date.now()
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
    await postRookieLotteryResults({ leagueId, userId: actorUserId, season, result, viewerUrl: lotteryViewerUrl(leagueId, season) })
  })
  return NextResponse.json({ broadcast: rookieLotteryBroadcast(result) })
}
