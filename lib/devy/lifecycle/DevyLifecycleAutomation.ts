/**
 * Devy Dynasty lifecycle automation engine. PROMPT 3/6.
 * Handles: declare detection, draft detection, auto-promotion by timing,
 * rights expiration, roster legality blockers, promotion window status.
 * All operations are deterministic — no AI.
 */

import { prisma } from '@/lib/prisma'
import { canTransitionC2C } from '@/lib/merged-devy-c2c/lifecycle/C2CLifecycleEngine'
import { C2C_LIFECYCLE_STATE } from '@/lib/merged-devy-c2c/types'
import { getDevyConfig } from '../DevyLeagueConfig'
import { canTransition } from './DevyLifecycleEngine'
import { appendDevyLifecycleEvent } from './DevyAuditLog'
import { checkPromotionEligibility, executePromotion } from '../promotion/DevyPromotionService'
import { PROMOTION_LEAGUE_SELECT, proRosterSpace } from '../promotion/proRosterSpace'
import { getPromotionRules } from '../promotion/promotionRules'
import { resolveNbaProLinks, TURNED_PRO_NBA, type NbaLinkRefusal } from '../nbaProLink'
import { resolveNflProLinks, type NflLinkRefusal } from '../nflProLink'
import type { ProSport } from '../proPlayerLookup'
import { DEVY_LIFECYCLE_STATE, NBA_SIGNED_STATUS } from '../types'
import type { DevyLifecycleState, PromotionTiming } from '../types'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PromotionWindowStatus {
  timing: PromotionTiming
  /** For manager_choice: ISO deadline string, if set on config. */
  deadlineIso: string | null
  /** Human-readable label. */
  timingLabel: string
  /** Number of PROMOTION_ELIGIBLE rights in this league. */
  eligibleCount: number
}

export interface RosterLegalityBlocker {
  rosterId: string
  rightsId: string
  devyPlayerId: string
  reason: string
}

export type ProLinkRefusal = NbaLinkRefusal | NflLinkRefusal

/** How each sport marks a prospect the pros have taken (../ncaabDraftGraduation.ts, lib/devy-classification.ts). */
export const GRADUATED_PROSPECT = {
  NBA: TURNED_PRO_NBA,
  NFL: { sport: 'NCAAF', graduatedToNFL: true },
} satisfies Record<ProSport, object>

export interface AutomationSyncResult {
  leagueId: string
  declaredSynced: number
  draftedSynced: number
  /** Drafted players matched to their NBA or NFL player, and so ready to promote. */
  linkedToPro: number
  autoPromoted: number
  /** Automatic promotions the league's own rules held back: a full roster, the yearly limit. */
  autoPromotionBlocked: number
  expired: number
  errors: string[]
  processedAt: string
}

// Guard against trades and concurrent ticks between scanning the league and writing a right.
// Missing a declaration tick is recoverable. A missing pro mapping never authorizes promotion.
async function recordTransitions(
  leagueId: string,
  right: { id: string; rosterId: string; devyPlayerId: string; state: string; seasonYear: number | null },
  steps: DevyLifecycleState[],
  seasonYear: number,
): Promise<number> {
  if (!steps.length) return 0
  return prisma.$transaction(async tx => {
    let from = right.state as DevyLifecycleState
    for (const to of steps) {
      if (!canTransition(from, to) && !canTransitionC2C(from, to)) throw new Error(`Invalid rights transition ${from} to ${to}`)
      const expiration = to === DEVY_LIFECYCLE_STATE.RIGHTS_EXPIRED
      const changed = await tx.devyRights.updateMany({
        where: { id: right.id, leagueId, rosterId: right.rosterId, devyPlayerId: right.devyPlayerId,
          state: from, seasonYear: from === right.state ? right.seasonYear : seasonYear },
        data: expiration ? { state: to } : { state: to, seasonYear },
      })
      if (!changed.count) {
        if (from !== right.state) throw new Error('Rights changed during graduation')
        return 0
      }
      await appendDevyLifecycleEvent({
        leagueId, rosterId: right.rosterId, devyPlayerId: right.devyPlayerId,
        eventType: expiration ? 'rights_expired' : to === DEVY_LIFECYCLE_STATE.DECLARED ? 'declare_detected' : 'draft_detected',
        payload: expiration ? { from, to, seasonYear: right.seasonYear, expiredAtSeason: seasonYear } : { from, to, seasonYear },
      }, tx)
      from = to
    }
    return 1
  })
}

// ─── Declare status sync ─────────────────────────────────────────────────────

/**
 * Scan DevyPlayer rows where `draftStatus === 'declared'` and rights are still NCAA_DEVY_ACTIVE
 * or NCAA_DEVY_TAXI. Transition those rights to DECLARED.
 * Does not require external data; reads our own DevyPlayer.draftStatus field.
 */
export async function syncDeclaredStatus(
  leagueId: string,
  seasonYear: number
): Promise<{ count: number; errors: string[] }> {
  const errors: string[] = []

  // Find all DevyRights in this league in NCAA active/taxi state
  const rights = await prisma.devyRights.findMany({
    where: {
      leagueId,
      state: { in: [DEVY_LIFECYCLE_STATE.NCAA_DEVY_ACTIVE, DEVY_LIFECYCLE_STATE.NCAA_DEVY_TAXI] },
    },
    select: { id: true, devyPlayerId: true, state: true, rosterId: true, seasonYear: true },
  })

  if (rights.length === 0) return { count: 0, errors }

  // Bulk-fetch the associated DevyPlayer records
  const devyPlayerIds = [...new Set(rights.map((r) => r.devyPlayerId))]
  const players = await prisma.devyPlayer.findMany({
    where: { id: { in: devyPlayerIds }, draftStatus: 'declared' },
    select: { id: true },
  })
  const declaredSet = new Set(players.map((p) => p.id))

  let count = 0
  for (const r of rights) {
    if (!declaredSet.has(r.devyPlayerId)) continue
    try {
      count += await recordTransitions(leagueId, r, [DEVY_LIFECYCLE_STATE.DECLARED], seasonYear)
    } catch (e) {
      errors.push(`Rights ${r.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { count, errors }
}

// ─── Drafted (graduated) status sync ─────────────────────────────────────────

/**
 * Recover verified graduations through DRAFTED_RIGHTS_HELD. Pro mapping is a separate step.
 *
 * A prospect who turned pro without being drafted has no draft year, so his rights take `seasonYear`. A caller that
 * runs several draft years passes `undrafted: false` for all but the current one, or the oldest would claim him.
 */
export async function syncDraftedStatus(
  leagueId: string,
  sport: 'NFL' | 'NBA',
  seasonYear: number,
  opts: { undrafted?: boolean } = {},
): Promise<{ count: number; errors: string[] }> {
  const errors: string[] = []
  const undrafted = opts.undrafted ?? true

  // Rights in any pre-promotion state for this league
  const transitionableStates: string[] = [
    C2C_LIFECYCLE_STATE.COLLEGE_ACTIVE,
    DEVY_LIFECYCLE_STATE.NCAA_DEVY_ACTIVE,
    DEVY_LIFECYCLE_STATE.NCAA_DEVY_TAXI,
    DEVY_LIFECYCLE_STATE.DECLARED,
  ]

  const rights = await prisma.devyRights.findMany({
    where: { leagueId, state: { in: transitionableStates } },
    select: { id: true, devyPlayerId: true, state: true, rosterId: true, seasonYear: true },
  })
  if (!rights.length) return { count: 0, errors }

  const graduated = await prisma.devyPlayer.findMany({
    where: {
      id: { in: [...new Set(rights.map(r => r.devyPlayerId))] },
      // Football: Sleeper often lists a rookie before the draft results are read, and an undrafted one never gets a year.
      ...(sport === 'NBA'
        ? {
            devyEligible: false, graduatedToNFL: false,
            OR: [{ draftStatus: 'drafted', draftYear: seasonYear }, ...(undrafted ? [{ draftStatus: NBA_SIGNED_STATUS }] : [])],
          }
        : { graduatedToNFL: true, OR: [{ draftYear: seasonYear }, ...(undrafted ? [{ draftYear: null }] : [])] }),
    },
    select: { id: true },
  })
  const graduatedIds = new Set(graduated.map(p => p.id))

  let count = 0
  for (const r of rights) {
    if (!graduatedIds.has(r.devyPlayerId)) continue
    try {
      const { DECLARED, DRAFTED_RIGHTS_HELD } = DEVY_LIFECYCLE_STATE
      count += await recordTransitions(leagueId, r, r.state === DECLARED ? [DRAFTED_RIGHTS_HELD] : [DECLARED, DRAFTED_RIGHTS_HELD], seasonYear)
    } catch (e) {
      errors.push(`Rights ${r.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { count, errors }
}

// ─── College player to pro player ─────────────────────────────────────────────

/**
 * Match this league's rights-held prospects who turned pro to their pro players, and make each one matched ready to promote:
 * by ESPN id in the NBA (../nbaProLink), by the stored Sleeper id in the NFL (../nflProLink).
 *
 * Only `DRAFTED_RIGHTS_HELD` moves. A right already past that with no pro player is one the commissioner reversed on
 * purpose (`revokePromotion`), and matching it again would undo that decision on the next tick.
 */
export async function linkDraftedRightsToPros(
  leagueId: string,
  sport: ProSport,
): Promise<{ count: number; waiting: Partial<Record<ProLinkRefusal, number>>; errors: string[] }> {
  const errors: string[] = []
  const waiting: Partial<Record<ProLinkRefusal, number>> = {}
  const from = DEVY_LIFECYCLE_STATE.DRAFTED_RIGHTS_HELD
  const to = DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE

  const rights = await prisma.devyRights.findMany({
    where: { leagueId, state: from },
    select: { id: true, rosterId: true, devyPlayerId: true },
  })
  if (!rights.length) return { count: 0, waiting, errors }

  const players = await prisma.devyPlayer.findMany({
    where: { id: { in: [...new Set(rights.map((r) => r.devyPlayerId))] }, ...GRADUATED_PROSPECT[sport] },
    select: { id: true, name: true, sleeperId: true },
  })
  const { proIdByProspect, refused }: { proIdByProspect: Map<string, string>; refused: Map<string, ProLinkRefusal> } =
    sport === 'NBA' ? await resolveNbaProLinks(prisma, players) : await resolveNflProLinks(prisma, players)

  let count = 0
  for (const r of rights) {
    const proPlayerId = proIdByProspect.get(r.devyPlayerId)
    if (!proPlayerId) {
      const why = refused.get(r.devyPlayerId)
      if (why) waiting[why] = (waiting[why] ?? 0) + 1
      continue
    }
    try {
      count += await prisma.$transaction(async (tx) => {
        const changed = await tx.devyRights.updateMany({
          where: { id: r.id, leagueId, rosterId: r.rosterId, devyPlayerId: r.devyPlayerId, state: from },
          data: { state: to, promotedProPlayerId: proPlayerId, sourceConfidence: 100 },
        })
        if (!changed.count) return 0
        await appendDevyLifecycleEvent({
          leagueId, rosterId: r.rosterId, devyPlayerId: r.devyPlayerId, proPlayerId,
          eventType: 'graduation', payload: { from, to, matchedBy: sport === 'NBA' ? 'espn_id' : 'sleeper_id' },
        }, tx)
        return 1
      })
    } catch (e) {
      errors.push(`Rights ${r.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { count, waiting, errors }
}

// ─── Auto-promotion by timing rule ───────────────────────────────────────────

/**
 * Apply `promotionTiming` config to auto-promote eligible rights.
 *
 * - `immediate_after_pro_draft`: promote all PROMOTION_ELIGIBLE on this call
 * - `rollover`: promote all PROMOTION_ELIGIBLE (called at new year). A caller that runs all year instead passes
 *   `rolloverSeason`, the league's own season: only players drafted up to it are promoted.
 * - `manager_choice_before_rookie_draft`: no-op (managers choose; this fn returns 0)
 *
 * Automatic is not exempt from the league's rules: a full roster or the yearly limit holds a player back, counted in
 * `blocked`, and his manager still sees Promote. Until 2026-12-23 it promoted straight past both.
 *
 * `promotedRightsIds` are the ones this run promoted: their managers did not do it, so they are told (./promotionNotices).
 */
export async function runAutoPromotionByTiming(
  leagueId: string,
  seasonYear: number,
  opts: { rolloverSeason?: number | null } = {}
): Promise<{ promoted: number; promotedRightsIds: string[]; blocked: number; errors: string[] }> {
  const errors: string[] = []
  const rules = await getPromotionRules(leagueId)
  if (!rules) return { promoted: 0, promotedRightsIds: [], blocked: 0, errors: ['Not a devy or C2C league'] }

  const { timing } = rules
  if (timing === 'manager_choice_before_rookie_draft') {
    return { promoted: 0, promotedRightsIds: [], blocked: 0, errors: [] }
  }

  // Both 'immediate_after_pro_draft' and 'rollover' auto-promote all PROMOTION_ELIGIBLE rights
  // that already have a pro player mapped (promotedProPlayerId set).
  const eligible = await prisma.devyRights.findMany({
    where: {
      leagueId,
      state: DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
      promotedProPlayerId: { not: null },
      ...(timing === 'rollover' && opts.rolloverSeason !== undefined ? { seasonYear: { lte: opts.rolloverSeason ?? 0 } } : {}),
    },
    select: { id: true, promotedProPlayerId: true, rosterId: true, devyPlayerId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })

  const promotedRightsIds: string[] = []
  let blocked = 0
  for (const r of eligible) {
    if (!r.promotedProPlayerId) continue
    try {
      const allowed = await checkPromotionEligibility({ leagueId, rosterId: r.rosterId, rightsId: r.id, seasonYear })
      if (!allowed.canPromote) {
        blocked++
        continue
      }
      const result = await executePromotion({
        rightsId: r.id,
        promotedProPlayerId: r.promotedProPlayerId,
        addToRoster: true,
      })
      if (result.ok) {
        promotedRightsIds.push(r.id)
      } else {
        errors.push(`Rights ${r.id}: ${result.error}`)
      }
    } catch (e) {
      errors.push(`Rights ${r.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const promoted = promotedRightsIds.length
  if (promoted > 0) {
    await appendDevyLifecycleEvent({
      leagueId,
      eventType: 'commissioner_override',
      payload: {
        action: 'auto_promotion_by_timing',
        timing,
        seasonYear,
        promoted,
        automationSource: 'runAutoPromotionByTiming',
      },
    })
  }
  return { promoted, promotedRightsIds, blocked, errors }
}

// ─── Rights expiration ────────────────────────────────────────────────────────

/**
 * Expire PROMOTION_ELIGIBLE rights where `rightsExpirationEnabled` is true
 * and the rights are older than the expiration threshold (default: if seasonYear < current - 1).
 */
export async function runRightsExpiration(
  leagueId: string,
  currentSeasonYear: number
): Promise<{ expired: number; errors: string[] }> {
  const errors: string[] = []
  const config = await getDevyConfig(leagueId)
  if (!config?.rightsExpirationEnabled) return { expired: 0, errors: [] }

  // Rights expire if they've been PROMOTION_ELIGIBLE for more than 1 season
  const expirationCutoffYear = currentSeasonYear - 1

  const stale = await prisma.devyRights.findMany({
    where: {
      leagueId,
      state: DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
      seasonYear: { lte: expirationCutoffYear },
    },
    select: { id: true, rosterId: true, devyPlayerId: true, seasonYear: true, state: true },
  })

  let expired = 0
  for (const r of stale) {
    try {
      expired += await recordTransitions(leagueId, r, [DEVY_LIFECYCLE_STATE.RIGHTS_EXPIRED], currentSeasonYear)
    } catch (e) {
      errors.push(`Rights ${r.id}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { expired, errors }
}

// ─── Promotion window status ──────────────────────────────────────────────────

/**
 * Return promotion window status for a league: timing mode, deadline, eligible count.
 */
export async function getPromotionWindowStatus(leagueId: string): Promise<PromotionWindowStatus> {
  const [config, eligibleCount] = await Promise.all([
    getDevyConfig(leagueId),
    prisma.devyRights.count({
      where: { leagueId, state: DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE },
    }),
  ])

  const timing: PromotionTiming =
    (config?.promotionTiming as PromotionTiming) ?? 'manager_choice_before_rookie_draft'

  const timingLabels: Record<PromotionTiming, string> = {
    immediate_after_pro_draft: 'Auto-promote immediately after pro draft',
    rollover: 'Auto-promote at league new year rollover',
    manager_choice_before_rookie_draft: 'Manager must choose before rookie draft',
  }

  // Deadline is stored on config as a freeform ISO string comment or derived from league calendar.
  // We expose whatever the config carries — no hard-coded date logic.
  const deadlineIso: string | null =
    (config as unknown as Record<string, unknown> & { promotionDeadlineIso?: string })?.promotionDeadlineIso ??
    null

  return {
    timing,
    deadlineIso,
    timingLabel: timingLabels[timing] ?? timing,
    eligibleCount,
  }
}

// ─── Roster legality blockers ─────────────────────────────────────────────────

/**
 * Return rosters with PROMOTION_ELIGIBLE rights that cannot promote due to roster space.
 * Used for task banners and commissioner audit.
 */
export async function getRosterLegalityBlockers(leagueId: string): Promise<RosterLegalityBlocker[]> {
  const [held, league] = await Promise.all([
    prisma.devyRights.findMany({
      where: { leagueId, state: { not: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO } },
      select: { id: true, rosterId: true, devyPlayerId: true, state: true },
    }),
    prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        ...PROMOTION_LEAGUE_SELECT,
        rosters: {
          select: { id: true, playerData: true },
        },
      },
    }),
  ])

  const eligible = held.filter((r) => r.state === DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE)
  if (!league || eligible.length === 0) return []

  const spaceByRoster = new Map(
    league.rosters.map((r) => [
      r.id,
      proRosterSpace(league, r.playerData, held.filter((h) => h.rosterId === r.id).map((h) => h.devyPlayerId)),
    ] as const)
  )

  const blockers: RosterLegalityBlocker[] = []
  for (const r of eligible) {
    const space = spaceByRoster.get(r.rosterId)
    if (space && space.used >= space.limit) {
      blockers.push({
        rosterId: r.rosterId,
        rightsId: r.id,
        devyPlayerId: r.devyPlayerId,
        reason: `Roster full (${space.used}/${space.limit}); create space before promoting.`,
      })
    }
  }
  return blockers
}

// ─── Full lifecycle automation sync ──────────────────────────────────────────

/**
 * Master automation entry point — called by job handler.
 * Runs declare sync → drafted sync → pro player match → auto-promotion → expiration for a league, then tells the
 * managers whose players are ready to promote or were just promoted.
 */
export async function runLifecycleAutomationSync(args: {
  leagueId: string
  sport: 'NFL' | 'NBA'
  seasonYear: number
  enableAutoPromotion?: boolean
  enableExpiration?: boolean
}): Promise<AutomationSyncResult> {
  const { leagueId, sport, seasonYear, enableAutoPromotion = true, enableExpiration = true } = args
  const allErrors: string[] = []
  const processedAt = new Date().toISOString()

  const declareResult = await syncDeclaredStatus(leagueId, seasonYear)
  const draftedResult = await syncDraftedStatus(leagueId, sport, seasonYear)
  allErrors.push(...declareResult.errors, ...draftedResult.errors)

  const linkResult = await linkDraftedRightsToPros(leagueId, sport)
  allErrors.push(...linkResult.errors)

  let autoPromoted = 0
  let autoPromotionBlocked = 0
  let justPromoted: string[] = []
  if (enableAutoPromotion) {
    const promResult = await runAutoPromotionByTiming(leagueId, seasonYear)
    autoPromoted = promResult.promoted
    justPromoted = promResult.promotedRightsIds
    autoPromotionBlocked = promResult.blocked
    allErrors.push(...promResult.errors)
  }

  let expired = 0
  if (enableExpiration) {
    const expResult = await runRightsExpiration(leagueId, seasonYear)
    expired = expResult.expired
    allErrors.push(...expResult.errors)
  }

  // Loaded here, not at the top: draft rooms read this file's exports and never send anything. A notice that fails is
  // logged, not an error of the sync, which would make its job run the whole league again.
  try {
    const { sendPromotionNotices } = await import('./promotionNotices')
    const notices = await sendPromotionNotices({ leagueId, now: new Date(), justPromoted })
    if (notices.errors.length) console.warn('[devy] promotion notices', { leagueId, errors: notices.errors })
  } catch (error) {
    console.warn('[devy] promotion notices failed', { leagueId, error: error instanceof Error ? error.message.slice(0, 160) : 'failed' })
  }

  return {
    leagueId,
    declaredSynced: declareResult.count,
    draftedSynced: draftedResult.count,
    linkedToPro: linkResult.count,
    autoPromoted,
    autoPromotionBlocked,
    expired,
    errors: allErrors,
    processedAt,
  }
}
