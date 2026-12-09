import { competitionStatus, competitionStatusSelect } from '@/lib/league/competitionStatus'
import 'server-only'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readManagerFollowUpPolicy, MANAGER_CONTACT_ACTION } from '@/lib/commissioner-hub/followUpPolicy'
import { object } from './parityWorkflow'
import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { readEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { loadOwnerLastActions } from '@/lib/commissioner-hub/ownerLastAction'
import { importedActivityLeagueWhere, managerKeysOf, teamResolver } from '@/lib/core-app/importedActivityAttribution'
import { ACTIVITY_STALE_AFTER_MS } from './activity'
import { ACTIVITY_CALENDAR_DAYS, ACTIVITY_DAY_MS, activityCalendar } from './activityCalendar'

type DateRow = { rosterId: string; actor: string | null; at: Date; redraft: boolean; currentOwnerRequired: boolean }

function nativeDays(leagueId: string, start: Date, ids: string[], redraftIds: string[]) {
  if (!ids.length) return Promise.resolve([])
  return prisma.$queryRaw<DateRow[]>`
    WITH actions AS (
      SELECT "rosterId", "actorUserId" AS actor, "createdAt" AS at, false AS redraft, true AS "currentOwnerRequired"
        FROM af_roster_move_history WHERE "leagueId" = ${leagueId} AND "rosterId" = ANY(${ids}::text[]) AND "createdAt" >= ${start} AND source = 'user_save'
      UNION ALL
      SELECT "rosterId", "actorUserId", "createdAt", true, true FROM redraft_roster_move_history
        WHERE "leagueId" = ${leagueId} AND "rosterId" = ANY(${redraftIds}::text[]) AND "createdAt" >= ${start} AND source = 'user'
      UNION ALL
      SELECT "rosterId", "userId", "createdAt", false, true FROM waiver_claims
        WHERE "leagueId" = ${leagueId} AND "rosterId" = ANY(${ids}::text[]) AND "createdAt" >= ${start} AND COALESCE(metadata->>'source', '') <> 'chimmy_autopilot'
      UNION ALL
      SELECT "proposerRosterId", "proposedByUserId", "createdAt", false, true FROM af_league_trades
        WHERE "leagueId" = ${leagueId} AND "proposerRosterId" = ANY(${ids}::text[]) AND "createdAt" >= ${start}
      UNION ALL
      SELECT "rosterId", NULL, "submittedAt", true, false FROM redraft_waiver_claims
        WHERE "leagueId" = ${leagueId} AND "rosterId" = ANY(${redraftIds}::text[]) AND "submittedAt" >= ${start}
      UNION ALL
      SELECT "proposerRosterId", NULL, "createdAt", true, false FROM redraft_trade_proposals
        WHERE "leagueId" = ${leagueId} AND "proposerRosterId" = ANY(${redraftIds}::text[]) AND "createdAt" >= ${start}
    )
    SELECT "rosterId", actor, MAX(at) AS at, redraft, "currentOwnerRequired"
    FROM actions GROUP BY "rosterId", actor, CAST(at AS date), redraft, "currentOwnerRequired"`
}

export async function readActivityCalendar(leagueId: string, now = new Date()) {
  const start = new Date(now.getTime() - ACTIVITY_CALENDAR_DAYS * ACTIVITY_DAY_MS)
  const [league, teams, eliminated] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: {
      id: true, platform: true, platformLeagueId: true, leagueType: true, leagueVariant: true, lifecycleState: true, status: true, settings: true,
      bestBallMode: true, guillotineMode: true, survivorMode: true, isDynasty: true, lockAllMoves: true,
      bbWaiversEnabled: true, bbFaEnabled: true, lastSyncedAt: true, ...competitionStatusSelect,
    } }),
    prisma.leagueTeam.findMany({ where: { leagueId, role: { not: 'viewer' } },
      select: { id: true, externalId: true, teamName: true, platformUserId: true, claimedByUserId: true, legacyRosterId: true, isOrphan: true } }),
    readEliminatedTeams(leagueId),
  ])
  if (!league) return null
  const native = isNativePlatform(league.platform)
  const inPlay = teams.filter((team) => !eliminated.teamIds?.has(team.id) && !eliminated.rosterIds.has(team.legacyRosterId ?? ''))
  const eligible = inPlay.filter((team) => !team.isOrphan && (native ? team.claimedByUserId : team.platformUserId))
  const byTeam = new Map(eligible.map((team) => [team.id, [] as Date[]]))
  const rules = commissionerActivityRules(league)
  const suppressed = competitionStatus(league).suppressed
  const eligibilityKnown = eliminated.eligibilityKnown !== false
  if (native) {
    const rosters = (await prisma.roster.findMany({ where: { leagueId }, select: {
      id: true, leagueId: true, platformUserId: true, managerUserId: true, redraftRosterId: true,
    } })).filter((roster) => !eliminated.rosterIds.has(roster.id))
    const bridge = new Map<string, { teamId: string; ownerId: string }>()
    for (const team of eligible) {
      const direct = rosters.filter((r) => [team.legacyRosterId, team.externalId].includes(r.id) || r.redraftRosterId === team.externalId)
      const sameSeat = rosters.filter((r) => team.platformUserId && r.platformUserId === team.platformUserId)
      const roster = direct.length === 1 ? direct[0] : sameSeat.length === 1 ? sameSeat[0] : null
      if (roster && team.claimedByUserId) bridge.set(roster.id, { teamId: team.id, ownerId: team.claimedByUserId })
    }
    const activeRosters = rosters.filter((r) => bridge.has(r.id))
    const redraft = new Map(activeRosters.flatMap((r) => r.redraftRosterId ? [[r.redraftRosterId, r.id] as const] : []))
    const [events, latest] = await Promise.all([nativeDays(leagueId, start, [...bridge.keys()], [...redraft.keys()]), loadOwnerLastActions(activeRosters, { strict: true })])
    for (const ev of events) {
      const team = bridge.get(ev.redraft ? redraft.get(ev.rosterId) ?? '' : ev.rosterId)
      if (team && (!ev.currentOwnerRequired || ev.actor === team.ownerId)) byTeam.get(team.teamId)?.push(ev.at)
    }
    for (const [id, at] of latest) if (at) byTeam.get(bridge.get(id)?.teamId ?? '')?.push(at)
  } else {
    const byExternal = new Map(eligible.map((team) => [team.externalId, team]))
    const attribution = teamResolver(eligible)
    const events = await prisma.decisionOsImportedActivity.findMany({ where: {
      ...importedActivityLeagueWhere(league),
      occurredAt: { gte: start, lte: now },
      activityType: { in: ['trade_completed', 'waiver_claim', 'roster_move', 'lineup_saved', 'trade', 'waiver', 'add', 'drop', 'free_agent'] },
    }, select: { rosterId: true, externalManagerId: true, occurredAt: true, normalized: true } })
    const membership = events.map((event) => ({ event, keys: managerKeysOf(event.normalized) }))
    await attribution.withProfileKeys(membership.flatMap(({ keys }) => keys))
    for (const { event, keys } of membership) {
      if (keys.length) {
        for (const key of keys) {
          const team = attribution.resolve(key)
          if (team) byTeam.get(team.id)?.push(event.occurredAt)
        }
        continue
      }
      const direct = event.rosterId ? byExternal.get(event.rosterId) : undefined
      const matching = event.externalManagerId ? eligible.filter((team) => team.platformUserId === event.externalManagerId) : []
      const team = direct ? matching.find(({ id }) => id === direct.id)
        : matching.length === 1 ? matching[0] : undefined
      if (team) byTeam.get(team.id)?.push(event.occurredAt)
    }
  }
  const current = native || (league.lastSyncedAt != null && now.getTime() - league.lastSyncedAt.getTime() <= ACTIVITY_STALE_AFTER_MS)
  const contacts = eligible.length ? await prisma.leagueAuditLog.findMany({
    where: { leagueId, actionType: MANAGER_CONTACT_ACTION, entityId: { in: eligible.map((team) => team.id) } },
    select: { entityId: true, afterState: true, createdAt: true, user: { select: { displayName: true, username: true } } },
    orderBy: { createdAt: 'desc' }, take: 250,
  }) : []
  return {
    policy: readManagerFollowUpPolicy(league.settings),
    inactivityDays: rules.inactivityDays,
    source: native ? 'Manager lineup saves, trade proposals, and waiver submissions' : 'Synced manager activity',
    coverageNote: eligibilityKnown ? null : 'Elimination status is unavailable. The Hub is holding inactivity alerts.',
    through: (native ? now : league.lastSyncedAt)?.toISOString() ?? null,
    syncOverdue: !current,
    field: eligibilityKnown && current && teams.length ? { inPlay: inPlay.length, eliminated: teams.length - inPlay.length } : null,
    rows: eligible.map((team) => {
      const activity = activityCalendar(byTeam.get(team.id) ?? [], now, !suppressed && rules.inactivityExpected && current && eligibilityKnown)
      const record = contacts.find((entry) => entry.entityId === team.id && object(entry.afterState).manager === (team.claimedByUserId ?? team.platformUserId))
      const needsReview = activity.inactivityExpected && activity.last != null && activity.daysSinceLast! > rules.inactivityDays
      const contactedSinceAction = record && activity.last ? record.createdAt.toISOString().slice(0, 10) >= activity.last : false
      return { id: team.id, name: team.teamName, ...activity,
        state: !current ? 'stale' as const : !activity.last ? 'unverified' as const : needsReview ? 'inactive' as const : 'recorded' as const,
        followUp: needsReview,
        outstanding: needsReview && !contactedSinceAction,
        contact: record ? { at: record.createdAt.toISOString(), by: record.user?.displayName || record.user?.username || 'Commissioner' } : null,
      }
    }),
  }
}
