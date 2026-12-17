import 'server-only'

/**
 * The RE-ENTRY DRAFT (owner, 2026-12-02): Redemption, made real. Once the chop before the redemption week has landed
 * (./reentryDraft.ts decides when), the chopped team(s) with the best last-N totals (./redemption.ts decides who):
 *
 *   1. are counted ALIVE again — the same rows ./chopUndoService.ts resets, so every screen and the chop engine agree:
 *      GuillotineRosterState cleared, RedraftRoster.isEliminated false, LeagueTeam.eliminatedAt null, and the
 *      chop's GuillotineElimination row removed (kept in the event log), with the season's active count recounted;
 *   2. get the LOWEST FAAB balance among the survivors, so a comeback buys no edge at the waiver wire;
 *   3. draft a whole new roster from the FREE AGENTS — players on no team, not on waivers (a just-chopped team's
 *      players stay the survivors' to claim) and named in no pending claim — in the dispersal draft's room
 *      (scenario 'reentry'): best total picks first, the commissioner's pick clock, and auto-pick by roster need
 *      (lib/dispersal-draft/reentryAutoPick.ts) when it runs out. Each pick lands on the roster at once.
 *
 * The league is told in chat and each returning manager gets a notification with the room's link.
 *
 * Called from score-sync after the chop engine (app/api/redraft/score-sync). Cheap for every other league: one
 * settings read, and nothing more unless the league has Redemption on. Never throws; a failure is logged and the
 * next tick retries, because nothing is recorded as run until the teams are back.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { copyGenericFaabToRedraft } from '@/lib/league/faabMirror'
import { leagueRosterLimit } from '@/lib/league/rosterLimit'
import { resolveRedraftRosterIds } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { recordTeamsReinstated } from './guillotineLedger'
import { planRedemption, readRedemption, type GuillotineRedemption } from './redemption'
import { filterReentryPool, REENTRY_RUN_KEY, reentryDraftDecision, reentryFaab, reentryRunForSeason, type ReentryRun, type ReentrySeasonRef } from './reentryDraft'
import { readPeriodWeeks } from './eliminationPeriods'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { isImportedLeague } from './importedLeagueGuard'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { loadPickemSeasonPoints } from './nextChopPickStore'
import type { DispersalAsset } from '@/lib/dispersal-draft/types'

export type ReentryDraftOutcome =
  | { outcome: 'off' | 'done' | 'wait' }
  | { outcome: 'missed' | 'nobody'; week: number }
  | { outcome: 'opened'; week: number; draftId: string; rosterIds: string[] }
  | { outcome: 'failed'; week: number | null; error: string }

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {})

/**
 * Takes the league row lock and says whether this week's run is still unrecorded THIS SEASON. A record left by an
 * earlier season does not count (2026-12-15: it used to block the next season's comeback for the same week).
 */
async function claimRun(leagueId: string, week: number, season: ReentrySeasonRef, tx: Prisma.TransactionClient): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
  const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  return reentryRunForSeason(row?.settings, season)?.week !== week
}

/** Writes the run record (the caller holds the league row lock). */
async function writeRun(leagueId: string, run: ReentryRun, tx: Prisma.TransactionClient): Promise<void> {
  const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const settings = asRecord(row?.settings)
  settings[REENTRY_RUN_KEY] = run
  await tx.league.update({ where: { id: leagueId }, data: { settings: settings as Prisma.InputJsonValue } })
}

async function recordRun(leagueId: string, run: ReentryRun, season: ReentrySeasonRef): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (await claimRun(leagueId, run.week, season, tx)) await writeRun(leagueId, run, tx)
  })
}

/** The free agents a re-entry draft offers, best first (the league's own draft board, nobody rostered). */
export async function buildReentryPool(leagueId: string, seasonId: string, limit: number): Promise<DispersalAsset[]> {
  const { getResolvedDraftPoolForLeague } = await import('@/lib/draft-room/getResolvedDraftPoolForLeague')
  const board = await getResolvedDraftPoolForLeague(leagueId, {
    limit: Math.min(500, Math.max(150, limit)),
    modeOverride: { draftModeLabel: 'supplemental', playerPool: 'all' },
  })
  const ids = [...new Set(board.entries.map((e) => String(e.playerId ?? '').trim()).filter(Boolean))]
  const excluded = new Set<string>()
  if (ids.length) {
    // On a team in this season (the board reads rosters too; this is the season's own table, checked again).
    const held = await prisma.redraftRosterPlayer.findMany({
      where: { playerId: { in: ids }, droppedAt: null, roster: { seasonId } },
      select: { playerId: true },
    })
    for (const h of held) excluded.add(h.playerId)
    // Named in a pending claim: the survivors' claims settle first.
    const [generic, native] = await Promise.all([
      prisma.waiverClaim.findMany({ where: { leagueId, status: 'pending', addPlayerId: { in: ids } }, select: { addPlayerId: true } }),
      prisma.redraftWaiverClaim.findMany({ where: { seasonId, status: 'pending', addPlayerId: { in: ids } }, select: { addPlayerId: true } }),
    ])
    for (const c of [...generic, ...native]) if (c.addPlayerId) excluded.add(c.addPlayerId)
    // On waivers: a recent drop, a commissioner's drop, or a chopped team's released players (the after-drop hold).
    try {
      const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire')
      const { loadDroppedPlayerHoldPolicy, loadDroppedPlayerHolds } = await import('@/lib/waiver-wire/dropped-player-waivers')
      const policy = await loadDroppedPlayerHoldPolicy(leagueId, await getEffectiveLeagueWaiverSettings(leagueId))
      for (const id of (await loadDroppedPlayerHolds(leagueId, policy, { playerIds: ids })).keys()) excluded.add(id)
    } catch {
      // Fails closed on the players who matter most: every player released at a chop this season stays out.
      const released = await prisma.guillotineWaiverRelease.findMany({ where: { leagueId, playerId: { in: ids } }, select: { playerId: true } })
      for (const r of released) excluded.add(r.playerId)
    }
    // In a live chop-night auction (./chopAuctionHold.ts): the survivors are bidding on him right now.
    try {
      const { loadChopAuctionHeldPlayerIds } = await import('./chopAuctionHold')
      const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
      for (const id of await loadChopAuctionHeldPlayerIds(leagueId, row?.settings)) excluded.add(id)
    } catch {
      const released = await prisma.guillotineWaiverRelease.findMany({ where: { leagueId, playerId: { in: ids } }, select: { playerId: true } })
      for (const r of released) excluded.add(r.playerId)
    }
  }
  return filterReentryPool(board.entries, excluded).map((e) => ({
    id: randomUUID(),
    assetType: 'player' as const,
    sourceRosterId: '',
    freeAgent: true,
    playerId: String(e.playerId).trim(),
    playerName: e.name,
    playerPosition: e.position,
    playerTeam: e.team ?? undefined,
    isAvailable: true,
  }))
}

/**
 * Who returns, among chopped teams that still have a manager. Ties on total go to the more pick'em season points
 * (./redemption.ts); that read never throws, so a pick'em failure only drops the tie-break, never the comeback.
 */
async function returningTeams(leagueId: string, gSeasonCreatedAt: Date, season: number | null, redemption: GuillotineRedemption) {
  const chopped = await prisma.guillotineRosterState.findMany({
    where: { leagueId, choppedAt: { not: null, gte: gSeasonCreatedAt } },
    select: { rosterId: true, choppedInPeriod: true },
  })
  if (!chopped.length) return []
  const rosters = await prisma.roster.findMany({ where: { leagueId, id: { in: chopped.map((c) => c.rosterId) } }, select: { id: true, platformUserId: true } })
  const managed = new Set(rosters.filter((r) => r.platformUserId && !isOrphanPlatformUserId(r.platformUserId) && !r.platformUserId.startsWith('open-slot-')).map((r) => r.id))
  const eligible = chopped.filter((c) => managed.has(c.rosterId))
  const scores = eligible.length
    ? await prisma.guillotinePeriodScore.findMany({
        where: { leagueId, rosterId: { in: eligible.map((c) => c.rosterId) }, ...(season != null ? { OR: [{ season }, { season: null }] } : {}) },
        select: { rosterId: true, weekOrPeriod: true, periodPoints: true },
      })
    : []
  const pickemPoints = eligible.length ? await loadPickemSeasonPoints(leagueId, season) : new Map<string, number>()
  const plan = planRedemption({ redemption, chopped: eligible, scores: scores.map((s) => ({ rosterId: s.rosterId, week: s.weekOrPeriod, points: s.periodPoints })), pickemPoints })
  return plan?.returningAll ?? []
}

export async function runReentryDraftForSeason(args: { seasonId: string; now?: Date }): Promise<ReentryDraftOutcome> {
  const now = args.now ?? new Date()
  let week: number | null = null
  try {
    const season = await prisma.redraftSeason.findUnique({ where: { id: args.seasonId }, select: { id: true, leagueId: true, status: true } })
    if (!season) return { outcome: 'off' }
    const leagueId = season.leagueId
    const league = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { settings: true, season: true, sport: true, rosterSize: true, platform: true, userId: true, name: true },
    })
    const redemption = readRedemption(league?.settings)
    if (!league || !redemption.enabled) return { outcome: 'off' }
    week = redemption.week
    if (await isImportedLeague(leagueId)) return { outcome: 'off' }
    const gSeason = await prisma.guillotineSeason.findFirst({
      where: { leagueId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, currentScoringPeriod: true, createdAt: true, redraftSeasonId: true },
    })
    if (!gSeason) return { outcome: 'wait' }
    // 2026-12-15: the newest Guilly season can belong to ANOTHER season of this league (a renewed league that has
    // not drafted yet only has last year's). Nothing of this season has been chopped, so there is nothing to decide:
    // judged on last year's final week, the comeback was recorded as missed before the season began.
    if (gSeason.redraftSeasonId && gSeason.redraftSeasonId !== season.id) return { outcome: 'wait' }
    // The run record belongs to a season: one left by an earlier season reads as absent (./reentryDraft.ts).
    const seasonRef: ReentrySeasonRef = { seasonId: gSeason.id, startedAt: gSeason.createdAt }
    const run = reentryRunForSeason(league.settings, seasonRef)
    // Multi-week periods are counted from the first chop week (./eliminationPeriods.ts), so the decision needs it.
    // A one-week league does not, and reads nothing more than it did.
    const periodWeeks = readPeriodWeeks(league.settings)
    let startWeek: number | undefined
    if (periodWeeks > 1 && !(run && run.week === redemption.week)) {
      const config = await getGuillotineConfig(leagueId)
      if (!config) throw new Error('The league has no first chop week on file, so the redemption week cannot be placed.')
      startWeek = config.eliminationStartWeek
    }
    const decision = reentryDraftDecision({
      redemption,
      run,
      currentScoringPeriod: gSeason.currentScoringPeriod,
      seasonComplete: season.status === 'complete' || gSeason.status === 'complete',
      periodWeeks,
      startWeek,
    })
    if (decision === 'done') {
      // The teams came back but the draft did not open (a failed tick): open it now, never revive again.
      if (run?.status === 'opened' && !run.draftId && run.rosterIds.length && season.status !== 'complete') {
        const draftId = await openReentryDraft({ leagueId, seasonId: season.id, league, week: run.week, rosterIds: run.rosterIds, pickSeconds: redemption.pickSeconds, seasonRef })
        return { outcome: 'opened', week: run.week, draftId, rosterIds: run.rosterIds }
      }
      return { outcome: 'done' }
    }
    if (decision === 'off' || decision === 'wait') return { outcome: decision }
    const W = redemption.week!
    if (decision === 'missed') {
      await recordRun(leagueId, { week: W, status: 'missed', draftId: null, rosterIds: [], at: now.toISOString(), seasonId: gSeason.id }, seasonRef)
      return { outcome: 'missed', week: W }
    }

    const back = await returningTeams(leagueId, gSeason.createdAt, league.season ?? null, redemption)
    if (!back.length) {
      await recordRun(leagueId, { week: W, status: 'nobody', draftId: null, rosterIds: [], at: now.toISOString(), seasonId: gSeason.id }, seasonRef)
      return { outcome: 'nobody', week: W }
    }
    const rosterIds = back.map((c) => c.rosterId)
    const redraftByEngine = await resolveRedraftRosterIds(leagueId, rosterIds)
    const redraftIds = rosterIds.map((id) => redraftByEngine.get(id)).filter((x): x is string => Boolean(x))
    if (redraftIds.length !== rosterIds.length) throw new Error('A returning team has no season roster to come back to.')

    // 1–2. Back in, with the survivors' lowest FAAB. One transaction, under the league row lock, recorded LAST.
    const opened = await prisma.$transaction(async (tx) => {
      if (!(await claimRun(leagueId, W, seasonRef, tx))) return false
      const survivors = await tx.roster.findMany({
        where: { leagueId, id: { notIn: rosterIds }, redraftRosterId: { not: null } },
        select: { faabRemaining: true, redraftRosterId: true },
      })
      const alive = await tx.redraftRoster.findMany({ where: { seasonId: season.id, isEliminated: false }, select: { id: true } })
      const aliveIds = new Set(alive.map((a) => a.id))
      const faab = reentryFaab(survivors.filter((s) => s.redraftRosterId && aliveIds.has(s.redraftRosterId)).map((s) => s.faabRemaining))

      await tx.guillotineRosterState.updateMany({ where: { leagueId, rosterId: { in: rosterIds } }, data: { choppedAt: null, choppedInPeriod: null, choppedReason: null } })
      await tx.redraftRoster.updateMany({ where: { id: { in: redraftIds } }, data: { isEliminated: false } })
      await tx.leagueTeam.updateMany({ where: { leagueId, externalId: { in: rosterIds } }, data: { eliminatedAt: null } })
      const eliminations = await tx.guillotineElimination.findMany({ where: { seasonId: gSeason.id, eliminatedRosterId: { in: redraftIds } } })
      if (eliminations.length) await tx.guillotineElimination.deleteMany({ where: { id: { in: eliminations.map((e) => e.id) } } })
      await tx.roster.updateMany({ where: { id: { in: rosterIds } }, data: { faabRemaining: faab } })
      await copyGenericFaabToRedraft(tx, rosterIds)
      const activeNow = await tx.redraftRoster.count({ where: { seasonId: season.id, isEliminated: false } })
      await tx.guillotineSeason.update({ where: { id: gSeason.id }, data: { currentTeamsActive: activeNow } })
      await tx.guillotineEventLog.create({
        data: {
          leagueId,
          eventType: 'redemption_returned',
          metadata: JSON.parse(JSON.stringify({ week: W, rosterIds, faab, standings: back, eliminations })) as Prisma.InputJsonValue,
        },
      })
      await tx.leagueAuditLog.create({
        data: {
          leagueId,
          userId: league.userId,
          actionType: 'guillotine_redemption_returned',
          entityType: 'guillotine_week',
          entityId: `${gSeason.id}:${W}`,
          metadata: { week: W },
          afterState: { rosterIds, faab },
        },
      })
      await writeRun(leagueId, { week: W, status: 'opened', draftId: null, rosterIds, at: now.toISOString(), seasonId: gSeason.id }, tx)
      return true
    })
    if (!opened) return { outcome: 'done' }
    await recordTeamsReinstated({ leagueId, week: W, rosterIds: redraftIds, via: 'reentry' })
    const draftId = await openReentryDraft({ leagueId, seasonId: season.id, league, week: W, rosterIds, pickSeconds: redemption.pickSeconds, seasonRef })
    return { outcome: 'opened', week: W, draftId, rosterIds }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[guillotine] re-entry draft did not open', { seasonId: args.seasonId, week, error: message })
    return { outcome: 'failed', week, error: message.slice(0, 200) }
  }
}

/**
 * 3. The draft. The teams are already back (and the run recorded), so a failure here is retried by the next tick
 * (`retryUnopenedDraft`) rather than reviving anyone twice.
 */
async function openReentryDraft(args: {
  leagueId: string
  seasonId: string
  league: { settings: unknown; sport: unknown; rosterSize: number | null; platform: unknown; userId: string; name: string | null }
  week: number
  rosterIds: string[]
  pickSeconds: number
  /** The season whose run record gets the draft id; an earlier season's record is never touched. */
  seasonRef: ReentrySeasonRef
}): Promise<string> {
    const { leagueId, league, rosterIds } = args
    const W = args.week
    const { DispersalDraftEngine } = await import('@/lib/dispersal-draft/DispersalDraftEngine')
    const active = await DispersalDraftEngine.getActiveDraftForLeague(leagueId)
    if (active && active.scenario !== 'reentry') throw new Error('Another dispersal or supplemental draft is running in this league; the re-entry draft opens when it ends.')
    const rounds = leagueRosterLimit({ sport: league.sport, settings: league.settings, rosterSize: league.rosterSize, platform: league.platform } as never, 20).limit
    const assets = await buildReentryPool(leagueId, args.seasonId, rounds * rosterIds.length * 3)
    const draft = active ?? await DispersalDraftEngine.createDraft(
      {
        leagueId,
        scenario: 'reentry',
        sourceRosterIds: [],
        participantRosterIds: rosterIds,
        orderMode: 'commissioner_set',
        manualOrder: rosterIds,
        pickTimeSeconds: args.pickSeconds,
        autoPickOnTimeout: true,
        draftType: 'linear',
        assets,
        rounds,
      },
      league.userId,
    )
    if (draft.status === 'configuring') await DispersalDraftEngine.startDraft(draft.id, league.userId)
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
      const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
      const settings = asRecord(row?.settings)
      const run = reentryRunForSeason(settings, args.seasonRef)
      if (run && run.week === W) {
        settings[REENTRY_RUN_KEY] = { ...run, draftId: draft.id }
        await tx.league.update({ where: { id: leagueId }, data: { settings: settings as Prisma.InputJsonValue } })
      }
    })
    await announceReentry({ leagueId, leagueName: league.name, ownerUserId: league.userId, week: W, rosterIds, draftId: draft.id, rounds })
    return draft.id
}

async function announceReentry(args: {
  leagueId: string
  leagueName: string | null
  ownerUserId: string
  week: number
  rosterIds: string[]
  draftId: string
  rounds: number
}): Promise<void> {
  try {
    const href = `/league/${args.leagueId}/dispersal-draft/${args.draftId}`
    const names = await resolveRosterDisplayNames(args.leagueId, args.rosterIds)
    const list = args.rosterIds.map((id) => names.get(id) ?? 'a team').join(' and ')
    const one = args.rosterIds.length === 1
    const { createLeagueChatMessage } = await import('@/lib/league-chat/LeagueChatMessageService')
    await createLeagueChatMessage(
      args.leagueId,
      args.ownerUserId,
      `🔁 Redemption! ${list} ${one ? 'is' : 'are'} back from the chop for week ${args.week}. ${one ? 'It drafts' : 'They draft'} a new ${args.rounds}-player roster from free agents in the re-entry draft now.`,
      {
        idempotencyKey: `guillotine-reentry:${args.leagueId}:w${args.week}`,
        type: 'host_announcement',
        metadata: { senderIsHost: true, guillotineReentry: true, draftId: args.draftId },
      },
    )
    const owners = await prisma.roster.findMany({ where: { leagueId: args.leagueId, id: { in: args.rosterIds } }, select: { platformUserId: true } })
    const { resolveRecipients } = await import('@/lib/notifications/resolveAppUserIds')
    const { userIds } = await resolveRecipients(owners.map((o) => o.platformUserId).filter((v): v is string => !!v))
    if (userIds.length) {
      const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
      await dispatchNotification({
        userIds,
        category: 'matchup_results',
        type: 'guillotine_redemption',
        title: `You're back in ${args.leagueName?.trim() || 'your league'}`,
        body: `Redemption: your team returns for week ${args.week}. Draft your new roster now — the clock picks for you if time runs out.`,
        actionHref: href,
        actionLabel: 'Open the re-entry draft',
        leagueId: args.leagueId,
        meta: { week: args.week, draftId: args.draftId },
        severity: 'high',
        dedupePrefix: `guillotine-reentry:${args.leagueId}:w${args.week}`,
      })
    }
  } catch (error) {
    console.warn('[guillotine] re-entry announcement failed; the draft stands', {
      leagueId: args.leagueId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
