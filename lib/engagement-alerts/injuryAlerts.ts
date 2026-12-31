import { isRosterManagedBy } from '@/lib/league/rosterManager'
import 'server-only'
import { finderPlayerHref, finderTeamHref } from '@/lib/core-app/finderGuide'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { importedRosterPlayerId, resolvePlayerNewsIdentity, resolvePlayerNewsRecipients, FINISHED_SEASON_STATUSES, type ResolvedPlayerIdentity } from '@/lib/notifications/playerNewsRecipients'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { alreadyToldPlayerNews, claimPlayerNews, planPlayerNews, markPlayerNewsTold, releasePlayerNews, takesAlertBeforeSending, type PlayerNewsSubject } from '@/lib/notifications/playerNewsGate'
import { hostedRosterSpotWhere } from '@/lib/notifications/hostedRosterAlerts'
import { claimedImportedRostersOnce } from '@/lib/notifications/importedRosterAccounts'
import { statusBucket, isMeaningfulStatusChange } from '@/lib/notifications/playerNewsStatus'
import { resolveLineupImpacts } from '@/lib/notifications/lineupImpact'
import { lineupImpactCopy, type LineupImpactKind } from '@/lib/notifications/lineupImpactCopy'

export const isUnavailableStatus = (status: string) => /^(out|ir|injured reserve|inactive|suspended|out for season|ruled out)$/i.test(status.trim())
export function importedPlayerIsStarting(data: unknown, playerId: string): boolean {
  const normalized = getNormalizedLineupSections(data).starters
  if (normalized.length) return normalized.some(p => String(p.id) === playerId)
  const list = (data as { starters?: unknown })?.starters
  return Array.isArray(list) && list.some(p => String(typeof p === 'object' && p ? p.id ?? p.playerId ?? p.player_id : p) === playerId)
}

async function startingLeagues(identity: ResolvedPlayerIdentity, userId: string, leagueIds: string[], claimed: ReadonlyMap<string, string> | null): Promise<string[]> {
  const ids = [identity.sleeperId, identity.cfbdId, identity.fantraxId].filter((id): id is string => !!id)
  // The same match that found the manager, or a hosted starter would be told as if he were on the bench.
  const hostedSpot = hostedRosterSpotWhere(identity)
  const [native, imported, profile] = await Promise.all([
    prisma.redraftRosterPlayer.findMany({ where: { sport: { equals: identity.sport, mode: 'insensitive' }, droppedAt: null,
      ...(hostedSpot ? { OR: [{ playerId: { in: ids } }, hostedSpot] } : { playerId: { in: ids } }),
      NOT: { slotType: { in: ['bench', 'BENCH', 'Bench', 'ir', 'IR', 'taxi', 'TAXI', 'devy', 'DEVY', 'pro_bench', 'pro_ir', 'college', 'free_agent'] } },
      roster: { ownerId: userId, leagueId: { in: leagueIds }, season: { status: { notIn: [...FINISHED_SEASON_STATUSES] } } } },
      select: { roster: { select: { leagueId: true } } } }),
    prisma.roster.findMany({ where: { leagueId: { in: leagueIds } }, select: { leagueId: true, platformUserId: true, managerUserId: true, redraftRosterId: true, playerData: true,
      redraftRoster: { select: { ownerId: true } }, league: { select: { platform: true, teams: { select: { platformUserId: true, claimedByUserId: true } } } } } }),
    prisma.userProfile.findUnique({ where: { userId }, select: { sleeperUserId: true } }),
  ])
  const leagues = new Set(native.map(r => r.roster.leagueId))
  for (const roster of imported) {
    const owns = isRosterManagedBy(roster, userId) || roster.redraftRoster?.ownerId === userId ||
      !!profile?.sleeperUserId && roster.platformUserId === profile.sleeperUserId ||
      // The same match that found him, or a starter on a team he claimed by its team number is told as a bench player.
      !!roster.redraftRosterId && claimed?.get(roster.redraftRosterId) === userId ||
      roster.league.teams.some(t => t.platformUserId === roster.platformUserId && t.claimedByUserId === userId)
    if (!owns) continue
    const id = importedRosterPlayerId(roster.league.platform.toLowerCase(), identity)
    if (id && importedPlayerIsStarting(roster.playerData, id)) leagues.add(roster.leagueId)
  }
  return [...leagues]
}

/** "🚨 Bijan Robinson is OUT — still in your starting lineup", or a count when several starters are out. */
export function lineupAlertTitle(changes: Array<{ playerName: string; status: string }>): string {
  const label = (status: string) => /ir|injured reserve/i.test(status) ? 'on IR' : /suspend/i.test(status) ? 'SUSPENDED' : /inactive/i.test(status) ? 'INACTIVE' : 'OUT'
  if (changes.length === 1) return `🚨 ${changes[0]!.playerName} is ${label(changes[0]!.status)} — still in your starting lineup`
  return `🚨 ${changes.length} of your starters are out — fix your lineup`
}

/**
 * How long one run may spend working out lineups before it sends what it has. The cron is cut off at 270 seconds.
 * On 2026-12-28 one run had 10,493 managers to check and took 14 minutes before its first send, while the cron
 * started more runs beside it that repeated the same work.
 */
const CHECK_BUDGET_MS = 90_000

/** Run after a successful injury sync, including unchanged rows so failed sends can retry. */
export async function notifySyncedInjuries(sport: string, now = new Date()): Promise<{ delivered: number; errors: number }> {
  const rows = await prisma.sportsInjury.findMany({
    where: { sport, expiresAt: { gt: now }, fetchedAt: { gte: new Date(now.getTime() - 10 * 60_000) } },
    orderBy: { fetchedAt: 'desc' },
    // Not `raw`: about 12 KB a row from ESPN, and this runs every two minutes.
    select: { playerName: true, team: true, status: true, date: true, source: true, externalId: true },
  })
  // A refreshed snapshot is not a new injury. Prefer the newest provider event
  // per player and never bootstrap old reports into a notification flood.
  rows.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
  const seen = new Set<string>()
  const seenPlayers = new Set<string>()
  const batches = new Map<string, {
    userId: string; team: string; leagueIds: string[]; lineup: boolean; starter: boolean;
    impact: { title: string; body: string; kind: LineupImpactKind; fixHref: string | null } | null;
    changes: Array<{ playerName: string; status: string; key: string; receiptKey: string; subject: PlayerNewsSubject; href: string }>;
  }>()
  const observations: Array<{ stateKey: string; status: string }> = []
  let delivered = 0
  let errors = 0
  const startedAt = Date.now()
  const claimedImportedRosters = claimedImportedRostersOnce()
  let managers = 0
  let alreadyTold = 0
  // Out of time: the change being worked on stays unrecorded, so the next run comes back to it and skips whoever was told.
  let cutShort = false
  const outOfTime = () => (cutShort ||= Date.now() - startedAt >= CHECK_BUDGET_MS)
  for (const row of rows) {
    if (outOfTime()) break
    if (!row.status) continue
    try {
      const resolved = await resolvePlayerNewsIdentity({ sport, playerName: row.playerName, team: row.team })
      if (resolved.status !== 'resolved') continue
      const identity = resolved.identity
      if (seenPlayers.has(identity.identityId)) continue
      seenPlayers.add(identity.identityId)
      const status = row.status.trim().toLowerCase()
      const occurredAt = row.date?.getTime()
      // Undated feeds need an observed status transition, not first-snapshot fanout.
      const stateKey = `injury-observation:v1:${sport}:${identity.identityId}:${row.source}`
      const healthyStatus = /^(active|healthy|available)$/i.test(status)
      const previous = await prisma.sportsDataCache.findUnique({ where: { cacheKey: stateKey } })
      const previousStatus = (previous?.data as { status?: string } | null)?.status
      /*
       * Owner's rule (2026-10-22): only a change that matters. The same status again, a practice
       * report, or anything about a player already on IR other than his return is recorded and not sent.
       */
      if (!isMeaningfulStatusChange(previousStatus ? statusBucket(previousStatus) : null, statusBucket(status))) {
        if (previousStatus !== status) {
          await prisma.sportsDataCache.upsert({ where: { cacheKey: stateKey }, update: { data: { status } },
            create: { cacheKey: stateKey, data: { status }, expiresAt: new Date(now.getTime() + 30 * 86400_000) } })
        }
        continue
      }
      if (!occurredAt || healthyStatus) {
        const priorInjury = /^(out|ir|injured reserve|inactive|suspended|out for season|ruled out|questionable|doubtful|probable|day.to.day|injured)$/i.test(previousStatus ?? '')
        // A dated healthy snapshot can contain an ordinary game recap. Only a
        // previously observed injury-to-healthy transition is a recovery alert.
        if (!previousStatus || previousStatus === status || (healthyStatus && !priorInjury)) {
          await prisma.sportsDataCache.upsert({ where: { cacheKey: stateKey }, update: { data: { status } },
            create: { cacheKey: stateKey, data: { status }, expiresAt: new Date(now.getTime() + 30 * 86400_000) } })
          continue
        }
      }
      if (occurredAt && (occurredAt < now.getTime() - 2 * 3600_000 || occurredAt > now.getTime() + 5 * 60_000)) continue
      const date = row.date?.toISOString().slice(0, 10) ?? now.toISOString().slice(0, 10)
      const key = createHash('sha256').update(`${sport}:${identity.identityId}:${status}:${date}`).digest('hex')
      if (seen.has(key)) continue
      seen.add(key)
      // Unreadable: everyone else is still told, and the change stays open for the next run (`degraded`).
      const claimed = await claimedImportedRosters().catch(() => null)
      const audience = await resolvePlayerNewsRecipients(identity, claimed)
      if (audience.degraded) errors++
      const team = identity.currentTeam?.trim() || row.team?.trim()
      if (!team) continue
      const subject: PlayerNewsSubject = { playerKey: identity.identityId, bucket: statusBucket(status) }
      const prior = previousStatus ? statusBucket(previousStatus) : null
      /*
       * Asked first, for everyone at once. The lineup work below can take seconds a manager, and one failed
       * send leaves the change unrecorded, so every run for the next two hours comes back through here.
       */
      const told = await alreadyToldPlayerNews([...audience.byUser.keys()], subject)
      managers += audience.byUser.size
      alreadyTold += told.size
      for (const [userId, leagueIds] of audience.byUser) {
        if (told.has(userId)) continue
        if (outOfTime()) break
        const starters = await startingLeagues(identity, userId, leagueIds, claimed)
        const starter = starters.length > 0
        /*
         * Owner's rule (2026-10-25): push and email ONLY when the change affects a starting lineup — a
         * starter ruled out (with the options), questionable (with the backup) or cleared, or a bench
         * player back healthy who out-projects a starter (with the swap). Everything else is the
         * in-app bell only. See lib/notifications/lineupImpactCopy.ts.
         */
        const impacts = await resolveLineupImpacts({ userId, leagueIds, startingLeagueIds: starters, sport, sleeperId: importedRosterPlayerId('sleeper', identity),
          playerName: row.playerName, team, bucket: statusBucket(status), prior, now }).catch(() => [])
        const impactCopy = lineupImpactCopy(row.playerName, impacts)
        const lineup = impactCopy != null
        const impactLeagues = impacts.filter(i => i.kind !== 'none').map(i => i.leagueId)
        const scopedLeagues = [...(lineup && impactLeagues.length ? impactLeagues : starter ? starters : leagueIds)].sort()
        const receiptKey = 'injury-team-member:v1:' + key + ':' + (lineup ? 'lineup' : 'update') + ':' + userId
        const receipt = await prisma.sportsDataCache.findUnique({ where: { cacheKey: receiptKey } })
        if ((receipt?.data as { delivered?: boolean } | null)?.delivered) continue
        // The player-news gate: Player news "Off", and one alert per player and status a day across senders.
        const plan = await planPlayerNews([userId], subject, () => (lineup ? 'starter' : 'rostered'))
        if (plan.suppressed.length) continue
        // A lineup alert is one message per player; bell-only updates stay grouped by team.
        // Keep league override scopes separate so muted leagues cannot leak player updates.
        const batchKey = JSON.stringify([userId, sport, team.toUpperCase(), lineup, starter, scopedLeagues, lineup ? identity.identityId : null])
        const batch = batches.get(batchKey) ?? { userId, team, leagueIds: scopedLeagues, lineup, starter, impact: impactCopy, changes: [] }
        batch.changes.push({ playerName: row.playerName, status, key, receiptKey, subject,
          href: finderPlayerHref({ sport, sleeperId: identity.sleeperId, name: row.playerName }) })
        batches.set(batchKey, batch)
      }
      if (!audience.degraded && !cutShort) observations.push({ stateKey, status })
    } catch (e) { errors++; console.error('[injury-alerts]', sport, row.externalId, e) }
  }
  const sendingAt = Date.now()
  // The 15-minute news check runs beside this one and reaches the same managers: take each alert before sending it.
  const teamManagers = new Set([...batches.values()].map(b => b.userId))
  for (const batch of batches.values()) {
    const claims = takesAlertBeforeSending(sport, batch.userId, teamManagers)
    let sent = false
    const giveBack = async () => { if (claims && !sent) for (const change of batch.changes) await releasePlayerNews(batch.userId, change.subject, now) }
    try {
      if (claims) {
        const mine: typeof batch.changes = []
        for (const change of batch.changes) if (await claimPlayerNews(batch.userId, change.subject, 'injury_sync', now)) mine.push(change)
        batch.changes = mine
        if (!mine.length) continue
      }
      const changes = batch.changes.sort((a, b) => a.key.localeCompare(b.key))
      const digest = createHash('sha256').update(JSON.stringify([sport, batch.team.toUpperCase(), batch.leagueIds, changes.map(c => c.key)])).digest('hex')
      const sourceKey = 'injury-team:' + digest + ':' + (batch.lineup ? 'lineup' : 'update')
      const impact = batch.impact
      const result = await dispatchNotification({
        userIds: [batch.userId], leagueIds: batch.leagueIds,
        category: impact?.kind === 'starter_out' ? 'lineup_alerts' : 'injury_alerts',
        type: impact ? (impact.kind === 'starter_out' ? 'injured_starter' : impact.kind) : 'injury_update',
        title: impact ? impact.title : batch.team + ': injury update',
        body: impact ? impact.body : changes.map(c => c.playerName + ': ' + c.status).join('\n'),
        /*
         * Owner's rule (2026-11-13): an injury alert opens the Player Finder on THAT player — every league
         * and platform you have him in, starting or benched, with each league's lineup one tap away. A
         * several-player team update opens the finder on the team. The lineup fix link rides in meta.
         */
        actionHref: changes.length === 1 ? changes[0]!.href : finderTeamHref(batch.team, sport),
        actionLabel: changes.length === 1 ? 'See his leagues' : 'See these players',
        severity: changes.some(c => isUnavailableStatus(c.status)) ? 'high' : 'medium',
        dedupePrefix: sourceKey,
        // A lineup alert is push + email now; anything else is the bell only. Neither is in the daily digest.
        skipChannels: impact ? { sms: true } : { sms: true, email: true },
        meta: { sport, team: batch.team, playerCount: changes.length, ...(impact?.fixHref ? { lineupFixHref: impact.fixHref } : {}), eventKey: digest, pushTag: sourceKey,
          ...(impact ? { lineupImpact: impact.kind } : {}),
          playerNews: { playerName: changes.map(c => c.playerName).join(', '), team: batch.team, status: changes.map(c => c.status).join(', '), starter: batch.starter, delivery: impact ? 'instant' : 'bell', digest: false } },
      })
      delivered += result.delivered
      errors += result.failed
      sent = !result.failed
      if (!result.failed) {
        for (const change of changes) await markPlayerNewsTold([batch.userId], change.subject, now)
        for (const change of changes) {
          await prisma.sportsDataCache.upsert({
            where: { cacheKey: change.receiptKey }, update: { data: { delivered: true } },
            create: { cacheKey: change.receiptKey, data: { delivered: true }, expiresAt: new Date(now.getTime() + 7 * 86400_000) },
          })
        }
      } else await giveBack()
    } catch (e) { errors++; await giveBack(); console.error('[injury-team-alerts]', sport, batch.team, e) }
  }
  if (!errors) {
    for (const observation of observations) {
      await prisma.sportsDataCache.upsert({
        where: { cacheKey: observation.stateKey }, update: { data: { status: observation.status } },
        create: { cacheKey: observation.stateKey, data: { status: observation.status }, expiresAt: new Date(now.getTime() + 30 * 86400_000) },
      })
    }
  }
  // Counts and times only. The sync itself is timed by its caller; this says how much of it was alerting.
  if (managers) {
    console.log(`[injury-alerts-timing] ${JSON.stringify({ sport, managers, alreadyTold, messages: batches.size, delivered, errors, cutShort, checkMs: sendingAt - startedAt, sendMs: Date.now() - sendingAt })}`)
  }
  return { delivered, errors }
}
