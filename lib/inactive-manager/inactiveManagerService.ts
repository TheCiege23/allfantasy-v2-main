import 'server-only'

import type { Prisma } from '@prisma/client'
import { isSiteAdminLeagueOwner } from './siteAdminLeague'
import { prisma } from '@/lib/prisma'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { isElevatedCommissioner } from '@/server/services/permissionService'
import { logAction } from '@/server/services/auditService'
import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'
import { automaticLineup } from '@/lib/core-app/teamWorkspace'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { getRosterTemplateForLeague } from '@/lib/multi-sport/MultiSportRosterService'
import { getFormatTypeForVariant } from '@/lib/sport-defaults/LeagueVariantRegistry'
import { resolveLineupStarterSlots } from '@/lib/league/lineupStarterSlots'
import { resolveFullLineupLockContext } from '@/lib/roster-lineup-engine/lineupLockService'
import { persistRosterLineupWithEngine } from '@/lib/roster-lineup-engine/lineupService'
import { getNormalizedPlayerData } from '@/lib/player-data/getNormalizedPlayerData'
import { serializeUnifiedPlayerForApi } from '@/lib/player-data/serializeUnifiedPlayerForApi'
import type { LineupPlayerInfo } from '@/lib/league/native/nativeScreenModels'
import { startersOnBye } from '@/lib/league/native/lineupMoves'
import { lineupVersionOf } from '@/lib/roster/lineupVersion'
import { isRuledOut } from '@/lib/core-app/injuryStatus'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { DRAFT_AS_ME_FEATURE, DRAFT_AS_ME_SETTING } from '@/lib/draft-room/draftAsMeAutopick'
import {
  AF_MANAGED_LINEUPS_KEY,
  autopilotRosterIds,
  CHIMMY_FREE_TEAMS,
  CHIMMY_MANAGER_LIMIT,
  CHIMMY_SITE_ADMIN_LIMIT,
  freeChimmyRosterIds,
  chimmyManagerLimitReached,
  DEFAULT_AUTOPILOT_STYLE,
  isAutopilotStyle,
  isAutopilotTradeMode,
  autopilotTradeMode,
  autopilotAllowsCounters,
  autopilotMakesWaiverMoves,
  managedSetsLineups,
  type AutopilotTradeMode,
  managedForOwner,
  planBestLineup,
  readManagedLineups,
  suggestInactiveTeams,
  type ManagedLineup,
  type ManagedLineups,
} from './inactiveManagerMode'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { AUTO_HANDOVER_KEY, parseAutoHandover, readAutoHandover, teamsToHandOver, type AutoHandoverRule } from './autoHandover'
import { loadOwnerLastActions } from '@/lib/commissioner-hub/ownerLastAction'
import { isNpcDraftPersonalityId, type NpcDraftPersonalityId } from '@/lib/live-draft-engine/npcDraftPersonalityTypes'
import { FORMER_MANAGER_HISTORY_OPTION } from './formerManagerOption'
import { FORMER_MANAGER_RELEASE_ACTION, formerLineupProjection } from './formerManagerProfile'
import { MANAGER_PERSONALITY_OPTIONS, resolveManagerProfile, resolvePersonalityChoice } from './managerProfile'

/**
 * Inactive manager mode (./inactiveManagerMode.ts): the commissioner's view and switch, the owner's
 * return, and the hourly run that sets each managed team's best lineup.
 */

export const ON_ACTION = 'inactive_manager_mode.on'
export const OFF_ACTION = 'inactive_manager_mode.off'
export const ENDED_ACTION = 'inactive_manager_mode.ended'
export const AUTOPILOT_ON_ACTION = 'chimmy_autopilot.on'
export const AUTOPILOT_OFF_ACTION = 'chimmy_autopilot.off'
export const AUTOPILOT_FEATURE = 'commissioner_chimmy_autopilot' as const

/** Chimmy autopilot is on AF Pro and AF Supreme (owner decision 2026-11-22) — the LEAGUE OWNER's plan, as before. */
export async function autopilotEntitled(leagueOwnerUserId: string | null | undefined): Promise<boolean> {
  if (!leagueOwnerUserId) return false
  // A site admin's own league is a test league: every Chimmy team in it plays, plan or no plan. Without
  // this, such a league took twelve Chimmy teams and then drafted instantly for one of them.
  if (await isSiteAdminLeagueOwner(leagueOwnerUserId)) return true
  try {
    return Boolean((await new EntitlementResolver().resolveForUser(leagueOwnerUserId, AUTOPILOT_FEATURE)).hasAccess)
  } catch {
    return false
  }
}

/**
 * How many teams Chimmy may run in a league with this owner. A site admin's league has no practical
 * limit, so the owner can fill a whole test league with Chimmy; everyone else gets the product limit.
 * Any failure to read the account falls back to the product limit.
 */
export async function chimmyTeamLimitFor(leagueOwnerUserId: string | null | undefined): Promise<number> {
  return (await isSiteAdminLeagueOwner(leagueOwnerUserId)) ? CHIMMY_SITE_ADMIN_LIMIT : CHIMMY_MANAGER_LIMIT
}

const settingsObject = (s: unknown) => (s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, unknown>) : {})

/** Rewrite the managed map under the league row lock, so two switches and an owner's return cannot interleave. */
async function updateManaged(leagueId: string, change: (current: ManagedLineups, tx: Prisma.TransactionClient) => ManagedLineups | null | Promise<ManagedLineups | null>): Promise<ManagedLineups | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!league) return null
    const settings = settingsObject(league.settings)
    const next = await change(readManagedLineups(settings), tx)
    if (!next) return null
    const written = { ...settings }
    if (Object.keys(next).length) written[AF_MANAGED_LINEUPS_KEY] = next
    else delete written[AF_MANAGED_LINEUPS_KEY]
    await tx.league.update({ where: { id: leagueId }, data: { settings: written as Prisma.InputJsonValue } })
    return next
  })
}

async function assertManagedRosterAction(
  tx: Prisma.TransactionClient, leagueId: string, rosterId: string, expectedOwner: string,
  action: 'lineup' | 'waiver',
) {
  // A commissioner can switch management off while the worker is planning. Lock the same
  // league row the settings writer uses and check ownership inside the command transaction.
  await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
  const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true, lockAllMoves: true } })
  const owner = await tx.$queryRaw<Array<{ platformUserId: string }>>`SELECT "platformUserId" FROM rosters WHERE id = ${rosterId} AND "leagueId" = ${leagueId} FOR UPDATE`
  const entry = readManagedLineups(league?.settings)[rosterId]
  if (!league || league.lockAllMoves || owner[0]?.platformUserId !== expectedOwner || !entry ||
      managedForOwner(entry, expectedOwner) === 'new_owner' ||
      !(action === 'lineup' ? managedSetsLineups(entry) : autopilotMakesWaiverMoves(entry))) {
    throw new Error('Chimmy permission or team ownership changed.')
  }
}

export type InactiveManagerTeam = {
  rosterId: string
  teamName: string | null
  managerName: string | null
  status: 'active' | 'at_risk' | 'inactive' | 'unknown'
  lastActionAt: string | null
  managed: ManagedLineup | null
  suggested: boolean
  /** No manager has this seat: Chimmy can still be handed it, to draft and run all season. */
  emptySeat: boolean
  /** An empty seat somebody managed and left, so Chimmy can be asked to follow how they ran it. */
  formerManager?: boolean
  /** The league owner's own team: never suggested to them as inactive (they are the one reading). */
  leagueOwnerTeam?: boolean
  /**
   * Who Chimmy is for this team and what it does about trades, for a team on autopilot; null otherwise.
   * COMMISSIONER-ONLY (owner decision 2026-11-25): this view is only ever served behind
   * `canCommissionerAct`, and the personality must not be added to any member-facing payload.
   */
  chimmy: { personality: string; label: string; summary: string; trades: AutopilotTradeMode; counterOffers: boolean; waivers: boolean; lineups: boolean; learned?: { lineupWeeks: number; waiverClaims: number; completedTrades: number } } | null
}

function chimmyViewFor(rosterId: string, entry: ManagedLineup | undefined): InactiveManagerTeam['chimmy'] {
  if (!entry?.autopilot) return null
  const p = resolveManagerProfile({ rosterId, style: entry.autopilot.style, savedPersonality: entry.autopilot.personality })
  const learned = entry.autopilot.formerManagerHistory
  return { personality: p.personality, label: p.label, summary: p.summary, trades: autopilotTradeMode(entry), counterOffers: autopilotAllowsCounters(entry), waivers: autopilotMakesWaiverMoves(entry), lineups: managedSetsLineups(entry),
    ...(learned ? { learned: { lineupWeeks: learned.lineupWeeks, waiverClaims: learned.waiverClaims, completedTrades: learned.completedTrades } } : {}) }
}

export async function readInactiveManagerView(
  leagueId: string,
): Promise<{ native: boolean; autopilotEntitled: boolean; draftAsMe: boolean; autoHandover: AutoHandoverRule | null; chimmyLimit: number; chimmyFreeTeams: number; chimmyReports: ChimmyReportEntry[]; chimmyPersonalities: ReadonlyArray<{ id: string; label: string }>; /** Dynasty, devy, C2C: Chimmy plays the long game there, not win-now. */ keepsRosters?: boolean; teams: InactiveManagerTeam[] }> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true, userId: true, leagueType: true, isDynasty: true } })
  if (!league || resolveWriteAuthority(league) !== 'NATIVE') return { native: false, autopilotEntitled: false, draftAsMe: false, autoHandover: null, chimmyLimit: CHIMMY_MANAGER_LIMIT, chimmyFreeTeams: CHIMMY_FREE_TEAMS, chimmyReports: [], chimmyPersonalities: [], teams: [] }
  const managed = readManagedLineups(league.settings)
  const health = await getLeagueManagerHealth(leagueId)
  const owners = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })
  const emptySeats = new Set(owners.filter((r) => !r.platformUserId || isSeatPlaceholderUserId(r.platformUserId)).map((r) => r.id))
  const leftSeats = new Set(emptySeats.size === 0 ? [] : (await prisma.leagueAuditLog
    .findMany({ where: { leagueId, actionType: FORMER_MANAGER_RELEASE_ACTION, entityId: { in: [...emptySeats] } }, select: { entityId: true } })
    .catch(() => [])).map((row) => row.entityId))
  const ownerSeats = new Set(owners.filter((r) => league.userId && r.platformUserId === league.userId).map((r) => r.id))
  const suggested = new Set(suggestInactiveTeams(health.rows, managed))
  return {
    native: true,
    keepsRosters: isDynastyFamilyLeague(league),
    autopilotEntitled: await autopilotEntitled(league.userId),
    draftAsMe: settingsObject(league.settings)[DRAFT_AS_ME_SETTING] !== false,
    autoHandover: readAutoHandover(league.settings),
    chimmyLimit: await chimmyTeamLimitFor(league.userId),
    chimmyFreeTeams: CHIMMY_FREE_TEAMS,
    chimmyReports: await readChimmyReports(leagueId),
    // Commissioner-only, like the rest of this view.
    chimmyPersonalities: MANAGER_PERSONALITY_OPTIONS.map(({ id, label }) => ({ id, label })),
    teams: health.rows.map((r) => ({
      rosterId: r.rosterId,
      teamName: r.teamName,
      managerName: r.managerName,
      status: r.status,
      lastActionAt: r.lastActionAt,
      managed: managed[r.rosterId] ?? null,
      suggested: suggested.has(r.rosterId),
      emptySeat: emptySeats.has(r.rosterId),
      formerManager: leftSeats.has(r.rosterId),
      leagueOwnerTeam: ownerSeats.has(r.rosterId),
      chimmy: chimmyViewFor(r.rosterId, managed[r.rosterId]),
    })),
  }
}

export type ChimmyReportEntry = { title: string; body: string; sentAt: string }

/**
 * The Survivor weekly Chimmy reports (lib/survivor/chimmyWeeklyReport.ts) already sent to this
 * league's commissioner, newest first, so the Chimmy section can show them as a history. Read from
 * the notices themselves; a league that never had one shows none. Never fails the view.
 */
export const CHIMMY_REPORT_HISTORY = 8

async function readChimmyReports(leagueId: string): Promise<ChimmyReportEntry[]> {
  try {
    const rows = await prisma.survivorNotification.findMany({
      where: { leagueId, type: 'commissioner_chimmy_weekly_report' },
      orderBy: { createdAt: 'desc' },
      take: CHIMMY_REPORT_HISTORY,
      select: { title: true, body: true, createdAt: true },
    })
    return rows.map((r) => ({ title: r.title, body: r.body, sentAt: r.createdAt.toISOString() }))
  } catch {
    return []
  }
}

export type SwitchResult = { ok: true; managed: boolean } | { ok: false; status: number; error: string }

/** Commissioner or co-commissioner: start or stop AllFantasy setting one team's lineup. */
export async function setInactiveManagerMode(leagueId: string, userId: string, rosterId: unknown, on: unknown): Promise<SwitchResult> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  if (typeof rosterId !== 'string' || !rosterId || typeof on !== 'boolean') return { ok: false, status: 400, error: 'Name a team and whether to turn it on.' }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true, name: true } })
  if (!league) return { ok: false, status: 404, error: 'League not found' }
  if (resolveWriteAuthority(league) !== 'NATIVE') return { ok: false, status: 409, error: 'AllFantasy can only set lineups in leagues it runs.' }
  const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true, platformUserId: true } })
  if (!roster) return { ok: false, status: 404, error: 'That team is not in this league.' }

  let changed = false
  await updateManaged(leagueId, (current) => {
    if (Boolean(current[rosterId]) === on) return null
    changed = true
    const next = { ...current }
    if (on) next[rosterId] = { since: new Date().toISOString(), byUserId: userId, ownerUserId: roster.platformUserId ?? null }
    else delete next[rosterId]
    return next
  })
  if (changed) {
    await logAction({ leagueId, userId, actionType: on ? ON_ACTION : OFF_ACTION, entityType: 'roster', entityId: rosterId, metadata: { rosterId } })
  }
  /*
   * The manager is told when the commissioner hands their lineup to Chimmy (owner decision 2026-11-18:
   * notify, and the manager can take it back). Saving a lineup of their own ends it — the existing way
   * back (`endInactiveManagerModeOnOwnerSave`) — so the notice says exactly that.
   */
  const owner = roster.platformUserId
  if (changed && on && owner && owner !== userId && !isSeatPlaceholderUserId(owner)) {
    await dispatchNotification({
      userIds: [owner],
      category: 'autocoach',
      type: 'chimmy_lineup_on',
      title: `Chimmy is setting your lineup · ${league.name ?? 'your league'}`,
      body: 'Your commissioner turned on Chimmy lineup for your team: Chimmy sets your best starters before each lock. Save a lineup yourself at any time and it turns off.',
      severity: 'low',
      leagueId,
      actionHref: `/league/${leagueId}?tab=team`,
      actionLabel: 'View team',
      dedupePrefix: `chimmy-lineup-on:${rosterId}:${new Date().toISOString().slice(0, 10)}`,
      meta: { leagueId, rosterId },
    }).catch(() => {})
  }
  return { ok: true, managed: on }
}

/**
 * Commissioner or co-commissioner, on the league owner's AF Commissioner plan: hand a team to Chimmy
 * autopilot in a style, change the style, or (`style: null`) take autopilot off. Turning it on also
 * turns on inactive manager mode for the team; turning it off leaves lineup management running, which
 * is free and is switched off on its own.
 */
export async function setChimmyAutopilot(leagueId: string, userId: string, rosterId: unknown, style: unknown, opts?: { personality?: unknown }): Promise<SwitchResult & { style?: string | null }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  return applyChimmyAutopilot(leagueId, userId, rosterId, style, opts)
}

/**
 * The switch itself, for callers that have already checked the commissioner (the draft room's AI
 * manager assignments hand their teams to Chimmy for the season through here). Empty seats and
 * claimed teams alike, up to `CHIMMY_MANAGER_LIMIT` per league.
 */
export async function applyChimmyAutopilot(
  leagueId: string,
  userId: string,
  rosterId: unknown,
  style: unknown,
  /** The personality the team drafts with, when the caller knows it: Chimmy keeps it for the season. */
  opts?: { personality?: unknown },
): Promise<SwitchResult & { style?: string | null }> {
  if (typeof rosterId !== 'string' || !rosterId) return { ok: false, status: 400, error: 'Name a team.' }
  const nextStyle = style === null ? null : isAutopilotStyle(style) ? style : style === undefined ? DEFAULT_AUTOPILOT_STYLE : undefined
  if (nextStyle === undefined) return { ok: false, status: 400, error: 'Choose a style: dynasty_owner, win_now or rebuild.' }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { id: true, sport: true, season: true, platform: true, settings: true, userId: true } })
  if (!league) return { ok: false, status: 404, error: 'League not found' }
  if (resolveWriteAuthority(league) !== 'NATIVE') return { ok: false, status: 409, error: 'Chimmy can only run teams in leagues AllFantasy runs.' }
  // Without the plan Chimmy still runs one team for free (CHIMMY_FREE_TEAMS); the plan raises it to the
  // league limit. Which one is free is decided under the league lock below, with the limit.
  const teamLimit = await chimmyTeamLimitFor(league.userId)
  const entitled = nextStyle === null ? true : await autopilotEntitled(league.userId)
  const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true, platformUserId: true, updatedAt: true } })
  if (!roster) return { ok: false, status: 404, error: 'That team is not in this league.' }

  const season = league.season
  const useHistory = nextStyle !== null && opts?.personality === FORMER_MANAGER_HISTORY_OPTION
  const history = useHistory && season ? await import('./loadFormerManagerHistory').then(m =>
    m.loadFormerManagerHistory({ ...league, season }, roster)).catch(() => null) : null
  if (useHistory && !history) {
    return { ok: false, status: 422, error: 'There is not enough history from the last manager for Chimmy to follow. Choose a personality instead.' }
  }

  let changed = false
  let overLimit = false
  let overFree = false
  let seatChanged = false
  const now = new Date().toISOString()
  await updateManaged(leagueId, async (current, tx) => {
    if (useHistory) {
      const rows = await tx.$queryRaw<Array<{ platformUserId: string; updatedAt: Date }>>`SELECT "platformUserId", "updatedAt" FROM rosters WHERE id = ${rosterId} AND "leagueId" = ${leagueId} FOR UPDATE`
      const locked = rows[0]
      if (locked?.platformUserId !== roster.platformUserId || locked.updatedAt.getTime() !== roster.updatedAt.getTime()) {
        seatChanged = true
        return null
      }
    }
    const entry = current[rosterId]
    if (nextStyle !== null && chimmyManagerLimitReached(current, rosterId, entitled ? teamLimit : CHIMMY_FREE_TEAMS)) {
      if (entitled) overLimit = true
      else overFree = true
      return null
    }
    if (nextStyle === null) {
      if (!entry?.autopilot) return null
      changed = true
      const { autopilot: _off, ...rest } = entry
      return { ...current, [rosterId]: rest }
    }
    if (entry?.autopilot?.style === nextStyle && !useHistory && managedForOwner(entry, roster.platformUserId) !== 'new_owner') return null
    changed = true
    const sameOwner = entry && managedForOwner(entry, roster.platformUserId) !== 'new_owner'
    const base = sameOwner && entry ? { ...entry, ownerUserId: roster.platformUserId } : { since: now, byUserId: userId, ownerUserId: roster.platformUserId }
    const kept = sameOwner ? entry?.autopilot : undefined
    const personality = history ? kept?.personality ?? 'BALANCED' : kept?.personality ?? resolvePersonalityChoice(opts?.personality) ?? undefined
    const learned = history ?? (sameOwner ? kept?.formerManagerHistory : undefined)
    return { ...current, [rosterId]: { ...base, autopilot: {
      style: nextStyle, since: kept?.since ?? now, byUserId: userId,
      ...(personality ? { personality } : {}),
      ...(learned ? { formerManagerHistory: learned } : {}),
      ...(kept?.trades ? { trades: kept.trades } : {}),
      ...(typeof kept?.counterOffers === 'boolean' ? { counterOffers: kept.counterOffers } : {}),
      ...(typeof kept?.waivers === 'boolean' ? { waivers: kept.waivers } : {}),
      ...(typeof kept?.lineups === 'boolean' ? { lineups: kept.lineups } : {}),
    } } }
  })
  if (seatChanged) return { ok: false, status: 409, error: 'The team changed while Chimmy was reading its history. Refresh and try again.' }
  if (overFree) {
    return { ok: false, status: 402, error: `Chimmy runs ${CHIMMY_FREE_TEAMS} team for free. AF Pro or AF Supreme lets it run up to ${CHIMMY_MANAGER_LIMIT}.` }
  }
  if (overLimit) {
    return { ok: false, status: 409, error: `Chimmy can run up to ${teamLimit} teams in a league. Take Chimmy off a team first.` }
  }
  if (changed) {
    await logAction({
      leagueId,
      userId,
      actionType: nextStyle === null ? AUTOPILOT_OFF_ACTION : AUTOPILOT_ON_ACTION,
      entityType: 'roster',
      entityId: rosterId,
      metadata: { rosterId, style: nextStyle },
    })
  }
  return { ok: true, managed: true, style: nextStyle }
}

export const AUTO_HANDOVER_SET_ACTION = 'inactive_auto_handover.set'
export const AUTO_HANDOVER_ACTION = 'inactive_manager_mode.auto_handover'

/**
 * Commissioner or co-commissioner: the opt-in "hand a team to AllFantasy after N days with no activity"
 * (./autoHandover.ts). Handing over to Chimmy autopilot needs the league owner's AF Commissioner plan;
 * lineup management and switching it off are free.
 */
export async function setAutoHandover(leagueId: string, userId: string, input: unknown): Promise<{ ok: true; rule: AutoHandoverRule | null } | { ok: false; status: number; error: string }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  const parsed = parseAutoHandover(input, userId)
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true, userId: true } })
  if (!league) return { ok: false, status: 404, error: 'League not found' }
  if (resolveWriteAuthority(league) !== 'NATIVE') return { ok: false, status: 409, error: 'AllFantasy can only run teams in leagues it runs.' }
  if (parsed.value?.to === 'autopilot' && !(await autopilotEntitled(league.userId))) {
    return { ok: false, status: 402, error: 'Handing teams to Chimmy autopilot is part of AF Pro and AF Supreme. Lineup management is free.' }
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const written = { ...settingsObject(row?.settings) }
    if (parsed.value) written[AUTO_HANDOVER_KEY] = parsed.value
    else delete written[AUTO_HANDOVER_KEY]
    await tx.league.update({ where: { id: leagueId }, data: { settings: written as Prisma.InputJsonValue } })
  })
  await logAction({ leagueId, userId, actionType: AUTO_HANDOVER_SET_ACTION, entityType: 'league', entityId: leagueId, metadata: { rule: parsed.value } }).catch(() => {})
  return { ok: true, rule: parsed.value }
}

export type AutoHandoverRunResult = { leagues: number; handedOver: number; failures: { leagueId: string; error: string }[] }

/** Hourly: in leagues that opted in, hand each team idle for the chosen number of days to AllFantasy. */
export async function runAutoHandovers(opts?: { now?: Date; limit?: number; deadline?: number; leagueIds?: string[] }): Promise<AutoHandoverRunResult> {
  const now = opts?.now ?? new Date()
  const deadline = opts?.deadline ?? Date.now() + 15_000
  const result: AutoHandoverRunResult = { leagues: 0, handedOver: 0, failures: [] }
  // `leagueIds` names the leagues to check (a single league, or a test); otherwise every league with a rule.
  const ids = opts?.leagueIds
    ? opts.leagueIds.map((id) => ({ id }))
    : await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM leagues WHERE settings ? ${AUTO_HANDOVER_KEY}
    ORDER BY id LIMIT ${Math.max(1, Math.min(opts?.limit ?? 200, 1000))}`
  for (const { id: leagueId } of ids) {
    if (Date.now() >= deadline) break
    try {
      const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true, userId: true, name: true } })
      const rule = readAutoHandover(league?.settings)
      if (!league || !rule || resolveWriteAuthority(league) !== 'NATIVE') continue
      result.leagues += 1
      const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, managerUserId: true, redraftRosterId: true } })
      /*
       * The manager's own last action — the SAME clock the commissioner's "inactive" reads
       * (lib/commissioner-hub/ownerLastAction.ts, 2026-11-20): their lineup saves, the claims they filed
       * EXCEPT autopilot's (filed under the owner's id, so counting them reset a returned owner's idle clock
       * to whenever Chimmy last claimed for them), redraft claims and the trades they proposed. A
       * commissioner's or a former owner's save does not count.
       */
      const own = await loadOwnerLastActions(
        rosters.map((r) => ({ id: r.id, leagueId, platformUserId: r.platformUserId ?? null, managerUserId: r.managerUserId ?? null, redraftRosterId: r.redraftRosterId ?? null })),
      )
      // Who is told, and who the managed entry names: the roster's owner key, as before.
      const owner = new Map(rosters.map((r) => [r.id, r.platformUserId ?? null]))
      const toHand = teamsToHandOver({
        rule,
        managed: readManagedLineups(league.settings),
        now,
        candidates: rosters.map((r) => ({ rosterId: r.id, lastOwnActionAt: own.get(r.id) ?? null })),
      })
      if (toHand.length === 0) continue
      const autopilot = rule.to === 'autopilot' && (await autopilotEntitled(league.userId))
      const handed: string[] = []
      const stamp = now.toISOString()
      await updateManaged(leagueId, (current) => {
        const next = { ...current }
        for (const rosterId of toHand) {
          if (next[rosterId]) continue
          next[rosterId] = {
            since: stamp,
            byUserId: rule.byUserId,
            ownerUserId: owner.get(rosterId) ?? null,
            ...(autopilot ? { autopilot: { style: DEFAULT_AUTOPILOT_STYLE, since: stamp, byUserId: rule.byUserId } } : {}),
          }
          handed.push(rosterId)
        }
        return handed.length ? next : null
      })
      for (const rosterId of handed) {
        result.handedOver += 1
        await logAction({
          leagueId,
          userId: rule.byUserId,
          actionType: AUTO_HANDOVER_ACTION,
          entityType: 'roster',
          entityId: rosterId,
          metadata: { rosterId, days: rule.days, autopilot },
        }).catch(() => {})
        const who = autopilot ? 'Chimmy autopilot' : 'AllFantasy lineup management'
        await dispatchNotification({
          userIds: [...new Set([rule.byUserId, league.userId].filter((v): v is string => Boolean(v)))],
          category: 'commissioner_alerts',
          type: 'inactive_auto_handover',
          title: `A team was handed over · ${league.name ?? 'your league'}`,
          body: `A team had no activity for ${rule.days} days, so ${who} is running it now, as you set up. It ends as soon as the owner saves a lineup.`,
          severity: 'low',
          leagueId,
          actionHref: `/league/${encodeURIComponent(leagueId)}`,
          actionLabel: 'Open league',
          dedupePrefix: `inactive-auto-handover:${leagueId}:${rosterId}:${stamp.slice(0, 10)}`,
          meta: { leagueId, rosterId },
        }).catch(() => {})
        const ownerId = owner.get(rosterId)
        if (ownerId && !/^(orphan-|ai-manager-)/.test(ownerId)) {
          await dispatchNotification({
            userIds: [ownerId],
            category: 'league_announcements',
            type: 'inactive_auto_handover_owner',
            title: `AllFantasy is running your team · ${league.name ?? 'your league'}`,
            body: `Your team had no activity for ${rule.days} days, so your commissioner's setting handed it to ${who}. Save a lineup any time to take it back.`,
            severity: 'medium',
            leagueId,
            actionHref: `/league/${encodeURIComponent(leagueId)}?tab=team`,
            actionLabel: 'Open my team',
            dedupePrefix: `inactive-auto-handover-owner:${leagueId}:${rosterId}:${stamp.slice(0, 10)}`,
            meta: { leagueId, rosterId },
          }).catch(() => {})
        }
      }
    } catch (e) {
      result.failures.push({ leagueId, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return result
}

export const DRAFT_AS_ME_ACTION = 'draft_as_me.set'

/**
 * Commissioner or co-commissioner: switch draft as me (lib/draft-room/draftAsMe.ts) on or off for the
 * league. It is on by default for a league on AF Commissioner; switching it ON needs that plan,
 * switching it off never does. Stored as `League.settings.draft_as_me`.
 */
export async function setDraftAsMe(leagueId: string, userId: string, on: unknown): Promise<{ ok: true; on: boolean } | { ok: false; status: number; error: string }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  if (typeof on !== 'boolean') return { ok: false, status: 400, error: 'Say whether to turn it on.' }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
  if (!league) return { ok: false, status: 404, error: 'League not found' }
  if (on) {
    let entitled = false
    try {
      entitled = Boolean((await new EntitlementResolver().resolveForUser(league.userId, DRAFT_AS_ME_FEATURE)).hasAccess)
    } catch {
      entitled = false
    }
    if (!entitled) return { ok: false, status: 402, error: 'Draft as me is part of the AF Commissioner plan.' }
  }
  let changed = false
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const settings = settingsObject(row?.settings)
    if ((settings[DRAFT_AS_ME_SETTING] !== false) === on) return
    changed = true
    await tx.league.update({ where: { id: leagueId }, data: { settings: { ...settings, [DRAFT_AS_ME_SETTING]: on } as Prisma.InputJsonValue } })
  })
  if (changed) await logAction({ leagueId, userId, actionType: DRAFT_AS_ME_ACTION, entityType: 'league', entityId: leagueId, metadata: { on } })
  return { ok: true, on }
}

/**
 * Whether the team owned by `ownerId` in this league is on Chimmy autopilot. Trade offers to it are
 * refused: nobody is there to weigh them, and an unattended team is exactly the one a lopsided offer
 * would target. Redraft rosters carry the owner's id; the managed map is keyed by `Roster.id`, so the
 * owner is the join (an abandoned team's owner is its `orphan-…` seat id).
 */
export async function isOwnerOnAutopilot(leagueId: string, ownerId: string): Promise<boolean> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const managed = readManagedLineups(league?.settings)
  const ids = autopilotRosterIds(managed)
  if (ids.length === 0) return false
  const hit = await prisma.roster.findFirst({ where: { leagueId, id: { in: ids }, platformUserId: ownerId }, select: { id: true } })
  // Autopilot switched on for a previous owner does not speak for this one: their trades go through.
  return Boolean(hit) && managedForOwner(managed[hit!.id]!, ownerId) !== 'new_owner'
}

/**
 * How the Chimmy team owned by `ownerId` handles trades, or null when Chimmy is not running that
 * owner's team (./inactiveManagerMode.ts `autopilotTradeMode`). A team Chimmy runs but does not PLAY —
 * the league's plan lapsed and it is not the free team — takes no offers: nobody would answer them.
 */
export async function autopilotTradeModeForOwner(leagueId: string, ownerId: string): Promise<AutopilotTradeMode | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { id: true, userId: true, settings: true } })
  const managed = readManagedLineups(league?.settings)
  const ids = autopilotRosterIds(managed)
  if (!league || ids.length === 0) return null
  const hit = await prisma.roster.findFirst({ where: { leagueId, id: { in: ids }, platformUserId: ownerId }, select: { id: true } })
  // Autopilot switched on for a previous owner does not speak for this one: their trades go through.
  if (!hit || managedForOwner(managed[hit.id]!, ownerId) === 'new_owner') return null
  const { readPlayableChimmyLineups } = await import('./chimmyPlayable')
  return autopilotTradeMode((await readPlayableChimmyLineups(league))[hit.id])
}

export const TRADES_MODE_ACTION = 'chimmy_autopilot.trades_mode'

/** Commissioner or co-commissioner: whether a Chimmy team takes trade offers. */
export async function setChimmyTradeMode(leagueId: string, userId: string, rosterId: unknown, mode: unknown): Promise<{ ok: true; trades: AutopilotTradeMode } | { ok: false; status: number; error: string }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  if (typeof rosterId !== 'string' || !rosterId) return { ok: false, status: 400, error: 'Name a team.' }
  if (!isAutopilotTradeMode(mode)) return { ok: false, status: 400, error: 'Choose how this team handles trades: off, answer or answer_and_send.' }
  let found = false
  let changed = false
  await updateManaged(leagueId, (current) => {
    const entry = current[rosterId]
    if (!entry?.autopilot) return null
    found = true
    if (autopilotTradeMode(entry) === mode) return null
    changed = true
    return { ...current, [rosterId]: { ...entry, autopilot: { ...entry.autopilot, trades: mode } } }
  })
  if (!found) return { ok: false, status: 409, error: 'Chimmy is not running that team.' }
  if (changed) await logAction({ leagueId, userId, actionType: TRADES_MODE_ACTION, entityType: 'roster', entityId: rosterId, metadata: { rosterId, trades: mode } })
  return { ok: true, trades: mode }
}

export const PERSONALITY_ACTION = 'chimmy_autopilot.personality'

/**
 * Commissioner or co-commissioner: choose who Chimmy is for a team it runs (./managerProfile.ts). The
 * choice is saved on the team and wins over the one it drafted with; it changes how Chimmy weighs
 * trades and how often it makes moves from the next hourly run, and nothing already done.
 */
export async function setChimmyPersonality(leagueId: string, userId: string, rosterId: unknown, personality: unknown): Promise<{ ok: true; personality: string } | { ok: false; status: number; error: string }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  if (typeof rosterId !== 'string' || !rosterId) return { ok: false, status: 400, error: 'Name a team.' }
  const chosen = resolvePersonalityChoice(personality)
  if (!chosen) return { ok: false, status: 400, error: 'Choose a manager style from the list, or Random.' }
  personality = chosen
  let found = false
  let changed = false
  await updateManaged(leagueId, (current) => {
    const entry = current[rosterId]
    if (!entry?.autopilot) return null
    found = true
    if (entry.autopilot.personality === chosen && !entry.autopilot.formerManagerHistory) return null
    changed = true
    const { formerManagerHistory: _history, ...autopilot } = entry.autopilot
    return { ...current, [rosterId]: { ...entry, autopilot: { ...autopilot, personality: chosen } } }
  })
  if (!found) return { ok: false, status: 409, error: 'Chimmy is not running that team.' }
  if (changed) await logAction({ leagueId, userId, actionType: PERSONALITY_ACTION, entityType: 'roster', entityId: rosterId, metadata: { rosterId, personality: chosen } })
  return { ok: true, personality: chosen }
}

export const ACTIONS_ACTION = 'chimmy_autopilot.actions'

/**
 * Commissioner or co-commissioner: what a Chimmy team may do besides trades (owner, 2026-11-29: "the ability to
 * toggle CI sending and receiving trades, making waiver moves, etc."). Trades keep their own three-way mode.
 */
export async function setChimmyActions(
  leagueId: string,
  userId: string,
  rosterId: unknown,
  actions: unknown,
): Promise<{ ok: true; waivers: boolean; lineups: boolean; counterOffers: boolean } | { ok: false; status: number; error: string }> {
  if (!(await isElevatedCommissioner(leagueId, userId))) return { ok: false, status: 403, error: 'Forbidden' }
  if (typeof rosterId !== 'string' || !rosterId) return { ok: false, status: 400, error: 'Name a team.' }
  const a = actions && typeof actions === 'object' ? (actions as Record<string, unknown>) : null
  const patch: { waivers?: boolean; lineups?: boolean; counterOffers?: boolean } = {}
  if (typeof a?.waivers === 'boolean') patch.waivers = a.waivers
  if (typeof a?.lineups === 'boolean') patch.lineups = a.lineups
  if (typeof a?.counterOffers === 'boolean') patch.counterOffers = a.counterOffers
  if (Object.keys(patch).length === 0) return { ok: false, status: 400, error: 'Choose a waiver, lineup, or trade counter setting.' }
  let found = false
  let changed = false
  let result = { waivers: true, lineups: true, counterOffers: true }
  await updateManaged(leagueId, (current) => {
    const entry = current[rosterId]
    if (!entry?.autopilot) return null
    found = true
    const next = { ...entry, autopilot: { ...entry.autopilot, ...patch } }
    result = { waivers: autopilotMakesWaiverMoves(next), lineups: managedSetsLineups(next), counterOffers: autopilotAllowsCounters(next) }
    if (result.waivers === autopilotMakesWaiverMoves(entry) && result.lineups === managedSetsLineups(entry) &&
      result.counterOffers === autopilotAllowsCounters(entry)) return null
    changed = true
    return { ...current, [rosterId]: next }
  })
  if (!found) return { ok: false, status: 409, error: 'Chimmy is not running that team.' }
  if (changed) await logAction({ leagueId, userId, actionType: ACTIONS_ACTION, entityType: 'roster', entityId: rosterId, metadata: { rosterId, ...patch } })
  return { ok: true, ...result }
}

export const NEW_OWNER_ENDED_ACTION = 'inactive_manager_mode.ended_new_owner'

/**
 * A team that changed hands since its mode was switched on is its new owner's now: end the mode and tell
 * the commissioner who switched it on (and the league owner). Entries from before owners were recorded
 * are stamped with the current owner, so a later change is caught. Returns the roster ids ended.
 */
export async function endManagedForNewOwners(leagueId: string, commissionerId: string | null, leagueName: string | null): Promise<string[]> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const managed = readManagedLineups(league?.settings)
  const ids = Object.keys(managed)
  if (ids.length === 0) return []
  const rosters = await prisma.roster.findMany({ where: { leagueId, id: { in: ids } }, select: { id: true, platformUserId: true } })
  const owner = new Map(rosters.map((r) => [r.id, r.platformUserId ?? null]))
  const changed = ids.filter((id) => owner.has(id) && managedForOwner(managed[id]!, owner.get(id)) === 'new_owner')
  const unstamped = ids.filter((id) => owner.has(id) && managedForOwner(managed[id]!, owner.get(id)) === 'unstamped')
  if (changed.length === 0 && unstamped.length === 0) return []
  const ended: Array<{ rosterId: string; entry: ManagedLineup }> = []
  await updateManaged(leagueId, (current) => {
    const next = { ...current }
    let touched = false
    for (const id of ids) {
      const entry = next[id]
      if (!entry || !owner.has(id)) continue
      const state = managedForOwner(entry, owner.get(id))
      if (state === 'new_owner') {
        ended.push({ rosterId: id, entry })
        delete next[id]
        touched = true
      } else if (state === 'unstamped') {
        next[id] = { ...entry, ownerUserId: owner.get(id) ?? null }
        touched = true
      }
    }
    return touched ? next : null
  })
  for (const { rosterId, entry } of ended) {
    const wasAutopilot = Boolean(entry.autopilot)
    await logAction({
      leagueId,
      userId: entry.byUserId,
      actionType: NEW_OWNER_ENDED_ACTION,
      entityType: 'roster',
      entityId: rosterId,
      metadata: { rosterId, reason: 'new_owner', previousOwnerId: entry.ownerUserId ?? null, newOwnerId: owner.get(rosterId) ?? null, autopilot: wasAutopilot },
    }).catch(() => {})
    const to = [...new Set([entry.byUserId, commissionerId].filter((v): v is string => Boolean(v)))]
    await dispatchNotification({
      userIds: to,
      category: 'commissioner_alerts',
      type: 'inactive_manager_new_owner',
      title: `A team has a new owner · ${leagueName ?? 'your league'}`,
      body: `${wasAutopilot ? 'Chimmy autopilot' : 'AllFantasy lineup management'} was switched on for a team that now has a new owner, so it has been turned off. The new owner runs the team from here, and trades offered to them go through as normal.`,
      severity: 'low',
      leagueId,
      actionHref: `/league/${leagueId}`,
      actionLabel: 'Open league',
      dedupePrefix: `inactive-manager-new-owner:${leagueId}:${rosterId}:${entry.since}`,
      meta: { leagueId, rosterId },
    }).catch(() => {})
  }
  return ended.map((e) => e.rosterId)
}

/**
 * The owner saved a lineup of their own: they are back, and AllFantasy stops. Called after an OWNER's
 * save only (`source: 'user_save'` by the roster's owner) — never after AllFantasy's own system save or a
 * commissioner override. Best-effort: a failure here must not fail the owner's save.
 */
export async function endInactiveManagerModeOnOwnerSave(leagueId: string, rosterId: string, ownerUserId: string): Promise<boolean> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  if (!readManagedLineups(league?.settings)[rosterId]) return false
  let ended: ManagedLineup | null = null
  await updateManaged(leagueId, (current) => {
    if (!current[rosterId]) return null
    ended = current[rosterId]!
    const next = { ...current }
    delete next[rosterId]
    return next
  })
  if (ended) {
    const entry = ended as ManagedLineup
    const endedAt = new Date()
    await logAction({
      leagueId,
      userId: ownerUserId,
      actionType: ENDED_ACTION,
      entityType: 'roster',
      entityId: rosterId,
      // `since` and `autopilot` let the welcome-back summary (./welcomeBack.ts) read what was done.
      metadata: { rosterId, reason: 'owner_saved_lineup', since: entry.since, autopilot: Boolean(entry.autopilot) },
    })
    await sendWelcomeBack(leagueId, rosterId, ownerUserId, entry, endedAt).catch((e) =>
      console.warn('[inactive-manager] welcome-back notice skipped', { leagueId, rosterId, error: String(e) }),
    )
  }
  return Boolean(ended)
}

/** One notice with what was done while the owner was away; the lineup screen shows the full summary. */
async function sendWelcomeBack(leagueId: string, rosterId: string, ownerUserId: string, entry: ManagedLineup, endedAt: Date): Promise<void> {
  const since = new Date(entry.since)
  if (Number.isNaN(since.getTime())) return
  const { buildWelcomeBack } = await import('./welcomeBackService')
  const summary = await buildWelcomeBack({ leagueId, rosterId, since, endedAt, autopilot: Boolean(entry.autopilot) })
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } })
  await dispatchNotification({
    userIds: [ownerUserId],
    category: 'autocoach',
    type: 'inactive_manager_welcome_back',
    title: `Welcome back · ${league?.name ?? 'your league'}`,
    body: summary.en.headline,
    severity: 'low',
    leagueId,
    actionHref: `/league/${leagueId}?tab=team`,
    actionLabel: 'See what changed',
    dedupePrefix: `welcome-back:${leagueId}:${rosterId}:${entry.since}`,
    meta: { leagueId, rosterId, lineupChanges: summary.lineupChanges, claims: summary.claims },
  })
}

export type InactiveLineupRunResult = {
  leagues: number
  teams: number
  set: number
  unchanged: number
  skipped: Record<string, number>
  failures: { leagueId: string; rosterId?: string; error: string }[]
}

const DEFAULT_LEAGUE_LIMIT = 20

/**
 * Which managed leagues this run takes. It was the first 20 by id, every hour: once more than 20 leagues had ever
 * handed a team to Chimmy (finished ones count), every later league never got a lineup set or a claim made. Each
 * hour now starts one window further along and wraps, so every league is reached.
 */
export function leaguesForThisRun<T>(all: T[], limit: number, now: number = Date.now()): T[] {
  if (all.length <= limit) return all
  const start = (Math.floor(now / 3_600_000) * limit) % all.length
  return [...all.slice(start), ...all.slice(0, start)].slice(0, limit)
}
/** A Survivor forced-bench player's projection for Chimmy's lineup: below any real one. */
const FORCED_BENCH_PROJECTION = -1_000_000

/**
 * Hourly: set each managed team's projected-best lineup among players whose games have not started.
 * Repeating through the week keeps it current as injuries and projections move; a run that finds the
 * lineup already best writes nothing.
 */
export async function runInactiveManagerLineups(opts?: { limit?: number; deadline?: number }): Promise<InactiveLineupRunResult> {
  const deadline = opts?.deadline ?? Date.now() + 25_000
  const result: InactiveLineupRunResult = { leagues: 0, teams: 0, set: 0, unchanged: 0, skipped: {}, failures: [] }
  const skip = (reason: string) => (result.skipped[reason] = (result.skipped[reason] ?? 0) + 1)
  const ids = leaguesForThisRun(
    await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM leagues
      WHERE settings ? ${AF_MANAGED_LINEUPS_KEY} AND settings -> ${AF_MANAGED_LINEUPS_KEY} <> '{}'::jsonb
      ORDER BY id`,
    Math.max(1, Math.min(opts?.limit ?? DEFAULT_LEAGUE_LIMIT, 100)),
  )

  for (const { id: leagueId } of ids) {
    if (Date.now() >= deadline) break
    result.leagues += 1
    try {
      const league = await prisma.league.findUnique({ where: { id: leagueId } })
      if (!league) continue
      // A team that has changed hands is its new owner's: end its mode before anything acts on it.
      const endedForNewOwner = new Set(await endManagedForNewOwners(leagueId, league.userId, league.name ?? null).catch((e) => {
        console.warn('[inactive-manager] new-owner sweep skipped', { leagueId, error: String(e) })
        return [] as string[]
      }))
      for (const _ of endedForNewOwner) skip('new_owner')
      const managedEntries = readManagedLineups(league.settings)
      const managed = Object.keys(managedEntries).filter((id) => {
        if (endedForNewOwner.has(id)) return false
        // The commissioner switched lineups off for this Chimmy team (step 4c): leave its lineup alone.
        if (!managedSetsLineups(managedEntries[id])) {
          skip('lineups_off')
          return false
        }
        return true
      })
      if (!managed.length) continue
      const status = String(league.status ?? league.lifecycleState ?? '').toLowerCase()
      const season = league.season
      const reason =
        resolveWriteAuthority(league) !== 'NATIVE'
          ? 'not_native'
          : league.bestBallMode || automaticLineup(league.leagueType, league.settings)
            ? 'automatic_lineups'
            : !['active', 'in_season'].includes(status)
              ? 'not_in_season'
              : league.lockAllMoves
                ? 'moves_locked'
                : null
      if (reason) {
        for (const _ of managed) skip(reason)
        continue
      }
      const activeSeason = season ? await prisma.redraftSeason.findUnique({
        where: { leagueId_season: { leagueId, season } },
        select: { status: true, currentWeek: true, totalWeeks: true },
      }) : null
      const week = activeSeason
        ? (activeSeason.status === 'active' && activeSeason.currentWeek >= 1 && activeSeason.currentWeek <= activeSeason.totalWeeks
            ? activeSeason.currentWeek
            : null)
        : leagueWeekFromSettings(league.settings)
      if (week == null || !season || !Number.isInteger(week)) {
        for (const _ of managed) skip('no_week')
        continue
      }
      const sport = String(league.sport ?? 'NFL')
      const template = await getRosterTemplateForLeague(sport as never, getFormatTypeForVariant(sport, (league.leagueVariant as string | null) ?? undefined), leagueId).catch(() => null)
      const slots = resolveLineupStarterSlots(league as never, template)

      for (const rosterId of managed) {
        if (Date.now() >= deadline) break
        result.teams += 1
        try {
          const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId } })
          if (!roster?.platformUserId || managedForOwner(managedEntries[rosterId]!, roster.platformUserId) === 'new_owner') {
            skip('no_roster')
            continue
          }
          const lock = await resolveFullLineupLockContext({
            leagueId,
            rosterId,
            sport,
            leagueVariant: league.leagueVariant as string | null,
            settings: league.settings,
            leagueWeek: week!,
            editingWeek: week!,
            season: season!,
            now: new Date(),
            playerData: roster.playerData,
            lockAllMoves: league.lockAllMoves,
            lifecycleState: league.lifecycleState,
          })
          if (lock.locked) {
            skip('lineup_locked')
            continue
          }
          const rows = (await getNormalizedPlayerData({ surface: 'roster', leagueId, userId: roster.platformUserId, limit: 200 })).map(serializeUnifiedPlayerForApi)
          const chimmy = managedEntries[rosterId]?.autopilot
          /*
           * An empty team Chimmy runs is priced under the league's own scoring and period, as My Team is. A
           * league those numbers do not cover (categories, or a failed read) keeps the plain projections: its
           * lineup is still set, instead of left as the last manager had it.
           */
          let forecasts = rows
          if (chimmy && isSeatPlaceholderUserId(roster.platformUserId)) {
            const { leagueRosterForecasts } = await import('@/lib/af-projections/leagueRosterForecasts')
            const scored = await leagueRosterForecasts(rows, league, rows.map((row) => row.id))
            if (scored.some((p) => p.projectedPoints != null)) forecasts = scored
          }
          const players: Record<string, LineupPlayerInfo> = {}
          const byeFacts: Record<string, { byeWeek: number | null }> = {}
          for (const p of forecasts) {
            // A player ruled out scores nothing, whatever an older projection says.
            players[p.id] = { position: p.position, projectedPoints: isRuledOut(p.injuryStatus) ? 0 : formerLineupProjection(chimmy?.formerManagerHistory, p.id, p.projectedPoints) }
            byeFacts[p.id] = { byeWeek: p.product?.byeWeek ?? p.nflRedraftGameContext?.byeWeek ?? null }
          }
          // The lineup screen's own bye test: a starter whose bye week is this week.
          const onBye = new Set(startersOnBye(Object.keys(byeFacts), (id) => byeFacts[id], week))
          const locked = new Set(lock.lockedPlayerIds)
          // Survivor only: a player a "forced bench" disadvantage sits this week is projected far below
          // anyone (lib/survivor/survivorForcedBench.ts), so Chimmy benches him whenever anyone can fill
          // the slot; if nobody can, the save refuses the lineup rather than start him.
          if (league.survivorMode === true) {
            const benched = await import('@/lib/survivor/survivorForcedBench').then((m) => m.loadForcedBench(leagueId, rosterId, week!)).catch(() => new Set<string>())
            for (const id of benched) players[id] = { position: players[id]?.position ?? null, projectedPoints: FORCED_BENCH_PROJECTION }
          }
          const plan = planBestLineup({ slots, playerData: roster.playerData, players, isLocked: (id) => locked.has(id), onBye: (id) => onBye.has(id) })
          if (plan.kind === 'skip') {
            if (plan.reason === 'already_best') result.unchanged += 1
            else skip(plan.reason)
            continue
          }
          const pd = settingsObject(roster.playerData)
          const saved = await persistRosterLineupWithEngine({
            leagueId,
            rosterId,
            actorUserId: roster.platformUserId,
            expectedOwnerUserId: roster.platformUserId,
            expectedLineupVersion: lineupVersionOf(roster.playerData),
            transactionCheck: (tx) => assertManagedRosterAction(tx, leagueId, rosterId, roster.platformUserId, 'lineup'),
            season: season!,
            week: week!,
            source: 'system',
            nextPlayerData: plan.nextPlayerData,
            ...(Array.isArray(pd.starters) ? { expectedStarters: pd.starters.map(String) } : {}),
            automationAudit: {
              id: `inactive-manager-lineup:${JSON.stringify([leagueId, rosterId, season, week, Date.now()])}`,
              action: 'inactive_manager.lineup_set',
              // A team on Chimmy autopilot is Chimmy's to run; the free lineup mode is AllFantasy's.
              message: `${managedEntries[rosterId]?.autopilot ? 'Chimmy' : 'AllFantasy'} set the best lineup while the manager is away: ${plan.changes.map((c) => `${c.slot} ${c.out ?? 'empty'} → ${c.in}`).join('; ')}.`,
              metadata: { season, week, changes: plan.changes },
            },
          })
          if (saved.ok) result.set += 1
          else skip(`save_refused:${saved.status ?? 'error'}`)
        } catch (e) {
          result.failures.push({ leagueId, rosterId, error: e instanceof Error ? e.message : String(e) })
        }
      }
    } catch (e) {
      result.failures.push({ leagueId, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return result
}

export const AUTOPILOT_CLAIM_ACTION = 'chimmy_autopilot.claim'

export type AutopilotWaiverRunResult = {
  leagues: number
  teams: number
  claims: number
  skipped: Record<string, number>
  failures: { leagueId: string; rosterId?: string; error: string }[]
}

/**
 * Hourly, beside the lineups: each team on Chimmy autopilot claims a free agent for a starting slot
 * nobody healthy on its roster can fill (./autopilotWaivers.ts), in its style. Claims go through the
 * waiver wire's own `createClaim` — every league rule, window and limit applies — and a team that
 * already has a claim pending on a player does not claim him again. A league whose owner no longer
 * holds AF Commissioner is skipped, not switched off: the commissioner decides that.
 */
/** A board league's per-game rates for the waiver planner, or null when the league is not on a board. */
async function loadBoardRates(leagueId: string): Promise<{ learn: (ids: string[]) => Promise<void>; rate: (id: string) => number | null } | null> {
  const { loadLeagueValueBoard } = await import('@/lib/sport-values/leagueValueBoard')
  const board = await loadLeagueValueBoard(leagueId).catch(() => null)
  if (board?.kind !== 'ok') return null
  const [{ indexBoard }, { boardRateFor }, { loadRosterIdentities }] = await Promise.all([
    import('@/lib/decision-os/trade/sportPointsValue'),
    import('./chimmyBoardValue'),
    import('./chimmyBoardPricing'),
  ])
  const index = indexBoard(board.ctx.board)
  // An NHL TheSportsDB id is read as the same player's Rolling Insights number (our own tables, no vendor call).
  const alias = new Map<string, string>()
  return {
    learn: async (ids) => {
      const tsdb = [...new Set(ids.filter((id) => id.startsWith('tsdb_') && !alias.has(id)))]
      if (tsdb.length === 0) return
      const found = await loadRosterIdentities(board.ctx.sport, tsdb).catch(() => new Map<string, { alias?: string | null }>())
      for (const [id, i] of found) if (i.alias) alias.set(id, i.alias)
    },
    rate: (id) => boardRateFor(board.ctx, index, [id, alias.get(id)]),
  }
}

export async function runAutopilotWaivers(opts?: { limit?: number; deadline?: number }): Promise<AutopilotWaiverRunResult> {
  const deadline = opts?.deadline ?? Date.now() + 25_000
  const result: AutopilotWaiverRunResult = { leagues: 0, teams: 0, claims: 0, skipped: {}, failures: [] }
  const skip = (reason: string, n = 1) => (result.skipped[reason] = (result.skipped[reason] ?? 0) + n)
  const ids = leaguesForThisRun(
    await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM leagues
      WHERE settings ? ${AF_MANAGED_LINEUPS_KEY} AND settings -> ${AF_MANAGED_LINEUPS_KEY} <> '{}'::jsonb
      ORDER BY id`,
    Math.max(1, Math.min(opts?.limit ?? DEFAULT_LEAGUE_LIMIT, 100)),
  )

  const { planAutopilotWaivers, planUpgradePickup, autopilotFaabBid, UPGRADE_SLOT } = await import('./autopilotWaivers')
  const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire/settings-service')
  const { createClaim, getClaimsByRoster } = await import('@/lib/waiver-wire/claim-service')
  const { buildLineupListsFromPlayerData } = await import('@/lib/league/lineup-swap')
  const { assertLifecycleActionAllowed } = await import('@/server/services/leagueLifecycleService')
  const { assertRosterTransactionsAllowed } = await import('@/lib/roster-legality/rosterTransactionGates')

  for (const { id: leagueId } of ids) {
    if (Date.now() >= deadline) break
    try {
      const league = await prisma.league.findUnique({ where: { id: leagueId } })
      if (!league) continue
      const managed = readManagedLineups(league.settings)
      // A team that has changed hands is its new owner's: Chimmy claims nothing for it.
      const endedForNewOwner = autopilotRosterIds(managed).length
        ? new Set(await endManagedForNewOwners(leagueId, league.userId, league.name ?? null).catch((e) => {
        console.warn('[inactive-manager] new-owner sweep skipped', { leagueId, error: String(e) })
        return [] as string[]
      }))
        : new Set<string>()
      const onAutopilot = autopilotRosterIds(managed).filter((id) => !endedForNewOwner.has(id))
      // The commissioner switched waiver moves off for this Chimmy team (step 4c).
      const running = onAutopilot.filter((id) => autopilotMakesWaiverMoves(managed[id]))
      if (running.length < onAutopilot.length) skip('waivers_off', onAutopilot.length - running.length)
      if (running.length === 0) continue
      // Without the plan only the free team runs; a league that lost its plan keeps its first team.
      const entitled = await autopilotEntitled(league.userId)
      const free = new Set(freeChimmyRosterIds(managed))
      const autopilot = entitled ? running : running.filter((id) => free.has(id))
      if (autopilot.length < running.length) skip('not_entitled', running.length - autopilot.length)
      if (autopilot.length === 0) continue
      result.leagues += 1
      const status = String(league.status ?? league.lifecycleState ?? '').toLowerCase()
      const reason =
        resolveWriteAuthority(league) !== 'NATIVE'
          ? 'not_native'
          : !['active', 'in_season'].includes(status)
            ? 'not_in_season'
            : league.lockAllMoves
              ? 'moves_locked'
              : null
      if (reason) {
        skip(reason, autopilot.length)
        continue
      }
      const sport = String(league.sport ?? 'NFL')
      const template = await getRosterTemplateForLeague(sport as never, getFormatTypeForVariant(sport, (league.leagueVariant as string | null) ?? undefined), leagueId).catch(() => null)
      const slots = resolveLineupStarterSlots(league as never, template)
      const benchCapacity = template ? template.slots.reduce((sum, s) => sum + (s.benchCount ?? 0), 0) || null : null
      const pool = (await getNormalizedPlayerData({ surface: 'waivers', leagueId, limit: 300 })).map(serializeUnifiedPlayerForApi)
      /*
       * NBA, college basketball, NHL (every board sport): a player's number is his rate per game on the
       * league's value board — the board the trade grade prices on — pulled toward the best free agent when
       * his sample is thin, and 0 when he has no games to price. One unit for the whole wire and roster.
       */
      const board = await loadBoardRates(leagueId)
      await board?.learn(pool.map((p) => p.id))
      const rate = (p: { id: string; projectedPoints: number | null }) => (board ? board.rate(p.id) ?? 0 : p.projectedPoints)
      const freeAgents = pool.map((p) => ({ id: p.id, position: p.position, projectedPoints: rate(p), injuryStatus: p.injuryStatus, yearsExp: p.product?.yearsExp ?? null }))
      const playerNames = new Map(pool.map((p) => [p.id, p.name]))
      const waiverSettings = await getEffectiveLeagueWaiverSettings(leagueId)

      for (const rosterId of autopilot) {
        if (Date.now() >= deadline) break
        result.teams += 1
        try {
          const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId } })
          if (!roster?.platformUserId || managedForOwner(managed[rosterId]!, roster.platformUserId) === 'new_owner') {
            skip('no_roster')
            continue
          }
          // The claims route's own gates, minus the "can this user see the league" check an abandoned
          // team's `orphan-…` seat cannot pass: league phase, locks, pauses and roster legality.
          const lifecycle = await assertLifecycleActionAllowed(leagueId, 'waiver_claim_submit', roster.platformUserId, { isElevatedCommissioner: false })
          if (!lifecycle.ok) {
            skip('waivers_not_open')
            continue
          }
          const legality = await assertRosterTransactionsAllowed({ leagueId, rosterIds: [rosterId], userId: roster.platformUserId, kind: 'waiver_claim' })
          if (!legality.ok) {
            skip(`roster_${legality.code.toLowerCase()}`)
            continue
          }
          const lists = buildLineupListsFromPlayerData(roster.playerData, slots.length)
          const rows = await getNormalizedPlayerData({ surface: 'roster', leagueId, userId: roster.platformUserId, limit: 200 })
          await board?.learn(rows.map(serializeUnifiedPlayerForApi).map((p) => p.id))
          const players: Record<string, { id: string; position: string | null; projectedPoints: number | null; injuryStatus: string | null; yearsExp: number | null }> = {}
          for (const p of rows.map(serializeUnifiedPlayerForApi)) {
            players[p.id] = { id: p.id, position: p.position, projectedPoints: rate(p), injuryStatus: p.injuryStatus, yearsExp: p.product?.yearsExp ?? null }
            playerNames.set(p.id, p.name)
          }
          const pending = ((await getClaimsByRoster(rosterId, 'pending')) as Array<{ addPlayerId: string }>).map((c) => String(c.addPlayerId))
          const style = managed[rosterId]!.autopilot!.style
          const plan = planAutopilotWaivers({ style, slots, starters: lists.starters, bench: lists.bench, players, freeAgents, benchCapacity, pendingAddIds: pending })
          /*
           * Nothing to fill: one optional upgrade pickup a week (./autopilotWaivers.ts `planUpgradePickup`).
           * The week is counted from the audit log; if that read fails, no upgrade is made.
           */
          if (plan.claims.length === 0 && plan.unfilled.length === 0) {
            const upgradesThisWeek = await prisma.leagueAuditLog
              .count({ where: { leagueId, entityId: rosterId, actionType: AUTOPILOT_CLAIM_ACTION, createdAt: { gt: new Date(Date.now() - 7 * 24 * 3600_000) }, metadata: { path: ['slot'], equals: UPGRADE_SLOT } } })
              .catch(() => 1)
            if (upgradesThisWeek === 0) {
              const profile = resolveManagerProfile({ rosterId, style, savedPersonality: managed[rosterId]!.autopilot!.personality })
              const upgrade = planUpgradePickup({ style, activity: profile.activity, bench: lists.bench, players, freeAgents, pendingAddIds: pending })
              if (upgrade) plan.claims.push(upgrade)
            }
          }
          if (plan.claims.length === 0) {
            skip(plan.unfilled.length ? 'no_fitting_free_agent' : 'no_holes')
            continue
          }
          // FAAB left for this run's claims: each bid comes out of it, so two claims cannot overspend.
          let faabLeft = roster.faabRemaining ?? null
          for (const c of plan.claims) {
            const bid = autopilotFaabBid({
              style,
              faab: waiverSettings.normalizedWaiverType === 'faab',
              budget: waiverSettings.faabBudget,
              remaining: faabLeft,
              minBid: waiverSettings.faabMinBid,
              allowZero: waiverSettings.allowZeroFaabBid,
              minimumOnly: c.slot === UPGRADE_SLOT,
              formerMedianBid: managed[rosterId]!.autopilot!.formerManagerHistory?.medianBid,
            })
            if (bid === 'unaffordable') {
              skip('faab_unaffordable')
              continue
            }
            try {
              await createClaim(leagueId, rosterId, {
                addPlayerId: c.addPlayerId,
                dropPlayerId: c.dropPlayerId,
                faabBid: bid,
                /*
                 * Nobody's account: an empty seat has none (`orphan-…` is refused by the column's own link to
                 * the accounts table, so these claims never saved), and a manager who is away did not make it.
                 */
                userId: null,
                metadata: { source: 'chimmy_autopilot', style, slot: c.slot },
              }, (tx) => assertManagedRosterAction(tx, leagueId, rosterId, roster.platformUserId, 'waiver'))
              result.claims += 1
              if (bid != null && faabLeft != null) faabLeft -= bid
              const addPlayerName = playerNames.get(c.addPlayerId) ?? null
              const dropPlayerName = c.dropPlayerId ? playerNames.get(c.dropPlayerId) ?? null : null
              await logAction({
                leagueId,
                userId: managed[rosterId]!.autopilot!.byUserId,
                actionType: AUTOPILOT_CLAIM_ACTION,
                entityType: 'roster',
                entityId: rosterId,
                metadata: { rosterId, style, slot: c.slot, addPlayerId: c.addPlayerId, dropPlayerId: c.dropPlayerId, addPlayerName, dropPlayerName },
              })
              // The commissioner who handed the team to Chimmy hears about each move it makes. Never the
              // bid: bids are sealed, and the commissioner usually manages a team in this league too.
              await dispatchNotification({
                userIds: [managed[rosterId]!.autopilot!.byUserId],
                category: 'commissioner_alerts',
                type: 'chimmy_autopilot_claim',
                title: `Chimmy made a waiver claim · ${league.name ?? 'your league'}`,
                body: `${addPlayerName ?? 'A player'} for ${c.slot}${dropPlayerName ? `, dropping ${dropPlayerName}` : ''}.`,
                severity: 'low',
                leagueId,
                actionHref: `/league/${leagueId}`,
                dedupePrefix: `chimmy-autopilot-claim:${leagueId}:${rosterId}:${c.addPlayerId}`,
                meta: { leagueId, rosterId, addPlayerId: c.addPlayerId },
              }).catch(() => {})
            } catch {
              // A league rule said no (waivers closed, roster full, a hold on the player): normal, not a fault.
              skip('claim_refused')
            }
          }
        } catch (e) {
          result.failures.push({ leagueId, rosterId, error: e instanceof Error ? e.message : String(e) })
        }
      }
    } catch (e) {
      result.failures.push({ leagueId, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return result
}
