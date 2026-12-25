import 'server-only'

import type { UserLeague } from '@/app/dashboard/types'
import { prisma } from '@/lib/prisma'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { getCommissionerHubHealthForUser } from '@/lib/commissioner-hub/commissionerHubHealth'
import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'
import { resolveHubHealthScore } from '@/lib/core-app/commissioner/healthScore'
import { importedActivityCounts } from '@/lib/core-app/commissioner/activity'
import { readMemberActivityInputs } from '@/lib/core-app/commissioner/memberActivityReads'
import { importedScoreGate } from '@/lib/league-health/importedScoreGate'
import { MANAGER_INACTIVE_AFTER_DAYS } from '@/lib/decision-os/behavioral/manager-intelligence'
import { checklistFormat, nativeSeasonStages, type SeasonStage } from '@/lib/commissioner/weeklyChecklistService'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { guillotineHealthAlerts, loadGuillotineHealthSignals } from '@/lib/guillotine/guillotineHealthSignals'
import { readOrphanTeamCounts } from '@/lib/commissioner-workspace/rosterReads'
import { managersToCheck, type CommishHealthSource, type CommishHealthSummary } from '@/lib/league-media/redraftDeck'
import type { Prisma } from '@prisma/client'
import {
  HEALTH_NUDGES_KEY,
  HEALTH_WARNS_KEY,
  WARN_MAX_CHARS,
  healthBarFacts,
  healthChange,
  comparableHealthHistory,
  readNudges,
  readWarns,
  recentlyNudged,
  recentlyWarned,
  withHealthPoint,
} from '@/lib/league-health/healthMeter'

/** Why an imported league has no score outside its season. */
export const IMPORTED_OUT_OF_SEASON =
  'This league is not playing right now, so there is no activity to score. The score comes back when its season starts.'

/**
 * THE league-health read (2026-12-02): one function behind every place a commissioner sees a league's health —
 * the Settings hub's meter, the Decide tab's redraft panel (both via /api/commissioner/leagues/:id/health-summary)
 * and the League Intelligence page. Before this, the Intelligence page built its own snapshot and withheld the
 * score whenever `lastSyncedAt` was empty, which is EVERY AllFantasy league, so the same league was scored on the
 * hub and blank there.
 *
 *   score     getCommissionerHubHealthForUser → resolveHubHealthScore (withheld, with its reason, when the
 *             snapshot is low-confidence or not from the database: an imported league whose sync is stale)
 *   managers  getLeagueManagerHealth → managersToCheck, minus empty seats and the viewer's own team
 *
 * Format rules, so the meter means the same thing in every format:
 *   - BEST BALL (and a best-ball Guillotine): the optimizer sets lineups, so no empty-starter flags.
 *   - GUILLOTINE: chopped teams are out of the league, not inactive; the reads already leave them out and the
 *     meter says so (`format`).
 *   - NOT IN SEASON (an AllFantasy league before its first draft or between seasons, dynasty's long offseason
 *     above all): no lineups, no moves expected, so the activity reading is meaningless and every manager would
 *     read as inactive. The score is withheld with that reason, quiet managers are not flagged, and what to get
 *     ready is shown instead: teams still without a manager (`openTeams`).
 *   - IMPORTED (2026-12-25): managers move on the host, so who is active is read from the synced moves, exactly as
 *     /core's hub reads it. Before this the league page left that out: a league with 8 of 12 managers gone quiet
 *     scored 74 here and 42 there. No score when the host says the season is not on (every league came out at the
 *     same 65), or when the last sync is too old to judge anyone by.
 */
export async function buildLeagueHealthSummary(leagueId: string, viewerUserId: string): Promise<CommishHealthSummary | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true, name: true, platform: true, settings: true, sport: true, season: true, status: true, lifecycleState: true, lastSyncedAt: true,
      leagueType: true, leagueVariant: true, isDynasty: true, bestBallMode: true, guillotineMode: true,
    },
  })
  if (!league) return null

  const native = resolveWriteAuthority(league) === 'NATIVE'
  const source: CommishHealthSource = native
    ? { kind: 'native' }
    : { kind: 'imported', platform: String(league.platform ?? ''), syncedAt: league.lastSyncedAt ? league.lastSyncedAt.toISOString() : null }
  const format = native ? checklistFormat(league) : null
  const lineupsSetThemselves = native && lineupSetsItself(league)
  // Imported leagues carry no season table of ours; their phase is the host's, and the snapshot's sync rule covers them.
  const stage: SeasonStage = native
    ? await nativeSeasonStages([leagueId]).then((m) => m.get(leagueId) ?? 'in_season').catch(() => 'in_season' as const)
    : 'in_season'
  const phase = stage === 'in_season' ? 'in_season' : 'not_in_season'

  if (phase === 'not_in_season') {
    const open = await readOrphanTeamCounts(leagueId)
    return {
      source,
      format,
      phase,
      openTeams: open.orphanCount,
      // A league before its first draft has no "next season" to wait for: it has not had one yet (2026-12-05).
      firstSeason: stage === 'before_first_season',
      score: {
        available: false,
        reason:
          stage === 'before_first_season'
            ? 'The league has not played yet, so there is no activity to score. The score starts in week 1.'
            : 'The league is between seasons, so there is no activity to score. The score comes back in week 1.',
      },
      managers: [],
      managersRead: false,
    }
  }

  // A Guilly league's own problems (2026-12-02): a tie to decide, a stuck chop, unpaid FAAB, chopped teams still holding players.
  const guillotine = native && (league.leagueType === 'guillotine' || league.guillotineMode === true)
  const now = new Date()
  const gate = native ? 'ok' : importedScoreGate(league, now)
  const staleDays = league.lastSyncedAt ? Math.floor((now.getTime() - league.lastSyncedAt.getTime()) / 86_400_000) : 0
  const teamsRead = prisma.leagueTeam
    .findMany({
      where: { leagueId },
      select: { id: true, externalId: true, teamName: true, ownerName: true, platformUserId: true, claimedByUserId: true, isOrphan: true },
    })
    .catch(() => [])
  const importedActivity = native || gate !== 'ok'
    ? undefined
    : Promise.all([teamsRead, readMemberActivityInputs(leagueId, false)])
        .then(([rows, reads]) => importedActivityCounts(reads, rows, now, MANAGER_INACTIVE_AFTER_DAYS))
        .catch(() => null)
  const [snapshots, managerHealth, teams, guillotineSignals] = await Promise.all([
    gate !== 'ok' ? [] : getCommissionerHubHealthForUser(viewerUserId, [
      {
        id: league.id,
        name: league.name,
        isCommissioner: true,
        platform: league.platform,
        sport: league.sport,
        season: league.season,
        status: league.status,
        lastSyncedAt: league.lastSyncedAt,
      } as unknown as UserLeague,
    ], { importedActivity }).catch(() => []),
    getLeagueManagerHealth(leagueId).catch(() => null),
    teamsRead,
    guillotine ? loadGuillotineHealthSignals(leagueId) : Promise.resolve(null),
  ])
  const alerts = guillotineSignals ? guillotineHealthAlerts(leagueId, guillotineSignals) : []

  const snapshot = snapshots.find((s) => s.leagueId === leagueId) ?? null
  const resolved = gate === 'out_of_season'
    ? { available: false as const, reason: IMPORTED_OUT_OF_SEASON }
    : resolveHubHealthScore({ snapshot, unread: gate === 'unread', activityStale: gate === 'stale', staleDays })
  const history = comparableHealthHistory(league.settings, !native)
  // Save this week's point (at most one every 6 days), under the league row lock like every settings writer.
  if (resolved.available) await saveHealthPoint(leagueId, resolved.data.score, now, !native).catch(() => undefined)

  // An unclaimed team is an empty seat, not a quiet manager; the viewer is never told to message themselves.
  const excludeNames = teams
    .filter((t) => !t.claimedByUserId || t.claimedByUserId === viewerUserId)
    .flatMap((t) => [t.teamName ?? '', t.ownerName ?? ''])

  return {
    source,
    format,
    phase,
    score:
      resolved.available && snapshot
        ? {
            available: true,
            score: resolved.data.score,
            status: resolved.data.status,
            summary: resolved.data.summary,
            confidencePct: resolved.data.confidencePct,
            activeManagers: snapshot.participation?.activeManagers ?? null,
            totalManagers: snapshot.participation?.totalManagers ?? null,
            sub: {
              activity: snapshot.engagementScore,
              participation: snapshot.participation?.score ?? null,
              fairness: snapshot.fairnessScore,
              sustainability: snapshot.sustainabilityScore,
            },
            history: history.map((h) => h.score),
            change: healthChange(history, resolved.data.score, now),
            why: healthBarFacts(snapshot, { lineupsSetThemselves }),
          }
        : { available: false, reason: resolved.available ? 'Not enough data to score this league yet.' : resolved.reason },
    managers: await withNudgeState(
      leagueId,
      native,
      league.settings,
      viewerUserId,
      managerHealth ? managersToCheck(managerHealth.rows, excludeNames, now, { lineupsSetThemselves }) : [],
      now,
    ),
    managersRead: Boolean(managerHealth && managerHealth.rows.length > 0),
    ...(alerts.length ? { alerts } : {}),
  }
}

/* ── Weekly history ───────────────────────────────────────────────────────────────────────────── */

/** Read-modify-write of League.settings under the row lock; `mutate` returning null writes nothing. Shared with ./returnPoll. */
export async function updateSettingsLocked(leagueId: string, mutate: (settings: unknown) => Record<string, unknown> | null): Promise<boolean> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!row) return false
    const next = mutate(row.settings)
    if (!next) return false
    await tx.league.update({ where: { id: leagueId }, data: { settings: next as Prisma.InputJsonValue } })
    return true
  })
}

/** Append this week's score when the last stored point is at least 6 days old; otherwise write nothing. */
export async function saveHealthPoint(leagueId: string, score: number, now: Date, imported = false): Promise<boolean> {
  return updateSettingsLocked(leagueId, (settings) => withHealthPoint(settings, score, now, imported))
}

/* ── Nudges ─────────────────────────────────────────────────────────────────────────────────────── */

/** Roster id → the AllFantasy account that plays it (its manager, or the native roster's own user). */
async function rosterAccounts(leagueId: string, rosterIds: string[]): Promise<Map<string, string>> {
  if (rosterIds.length === 0) return new Map()
  const rosters = await prisma.roster.findMany({
    where: { leagueId, id: { in: rosterIds } },
    select: { id: true, managerUserId: true, platformUserId: true },
  })
  const candidates = rosters
    .map((r: { id: string; managerUserId: string | null; platformUserId: string | null }) => ({ id: r.id, userId: r.managerUserId || r.platformUserId || '' }))
    .filter((r: { userId: string }) => r.userId)
  const real = await prisma.appUser.findMany({ where: { id: { in: candidates.map((c: { userId: string }) => c.userId) } }, select: { id: true } })
  const known = new Set(real.map((u: { id: string }) => u.id))
  return new Map(candidates.filter((c: { userId: string }) => known.has(c.userId)).map((c: { id: string; userId: string }) => [c.id, c.userId]))
}

async function withNudgeState<T extends { rosterId: string }>(
  leagueId: string,
  native: boolean,
  settings: unknown,
  viewerUserId: string,
  cards: T[],
  now: Date,
): Promise<Array<T & { nudge?: 'available' | 'sent' | 'unavailable'; warned?: boolean }>> {
  // Imported leagues' managers play on the host; "Message" is the action there.
  if (!native || cards.length === 0) return cards
  const accounts = await rosterAccounts(leagueId, cards.map((c) => c.rosterId)).catch(() => new Map<string, string>())
  const nudges = readNudges(settings)
  const warns = readWarns(settings)
  return cards.map((c) => {
    const userId = accounts.get(c.rosterId)
    if (!userId || userId === viewerUserId) return { ...c, nudge: 'unavailable' as const }
    return {
      ...c,
      nudge: recentlyNudged(nudges, userId, now) ? ('sent' as const) : ('available' as const),
      warned: recentlyWarned(warns, userId, now),
    }
  })
}

export type NudgeResult = { sent: number; alreadyNudged: number; unreachable: number }

/**
 * "Nudge" from the league-health meter: a notification to each named team's manager that their commissioner is
 * checking in, with what they are missing (empty starters, or a quiet roster). AllFantasy leagues only, at most
 * once a day per manager whoever presses it, and never to the commissioner themself. The send is recorded under
 * the league row lock BEFORE any notification goes out, so two presses cannot both send.
 */
export async function nudgeManagers(leagueId: string, viewerUserId: string, rosterIds: string[], now = new Date()): Promise<NudgeResult | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, name: true, platform: true, settings: true, leagueType: true, leagueVariant: true, isDynasty: true, bestBallMode: true, guillotineMode: true },
  })
  if (!league || resolveWriteAuthority(league) !== 'NATIVE') return null
  const ids = [...new Set(rosterIds.filter((id) => typeof id === 'string' && id))].slice(0, 30)
  const accounts = await rosterAccounts(leagueId, ids)
  const unreachable = ids.filter((id) => !accounts.get(id) || accounts.get(id) === viewerUserId).length

  let toSend: Array<{ rosterId: string; userId: string }> = []
  let already = 0
  await updateSettingsLocked(leagueId, (settings) => {
    const nudges = readNudges(settings)
    toSend = []
    already = 0
    for (const id of ids) {
      const userId = accounts.get(id)
      if (!userId || userId === viewerUserId) continue
      if (recentlyNudged(nudges, userId, now)) already++
      else toSend.push({ rosterId: id, userId })
    }
    if (toSend.length === 0) return null
    const next = { ...nudges }
    for (const t of toSend) next[t.userId] = now.toISOString()
    const base = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
    return { ...base, [HEALTH_NUDGES_KEY]: next }
  })

  if (toSend.length) {
    const health = await getLeagueManagerHealth(leagueId).catch(() => null)
    const lineupsSetThemselves = lineupSetsItself(league)
    const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
    const name = league.name?.trim() || 'your league'
    await Promise.all(
      toSend.map(async ({ rosterId, userId }) => {
        const row = health?.rows.find((r) => r.rosterId === rosterId)
        const empty =
          !lineupsSetThemselves && row && row.lineupsSet != null && row.expectedStarters != null ? Math.max(0, row.expectedStarters - row.lineupsSet) : 0
        try {
          await dispatchNotification({
            userIds: [userId],
            category: 'league_announcements',
            type: 'league_health_nudge',
            title: `Your commissioner in ${name} is checking in`,
            body:
              empty > 0
                ? `You have ${empty} empty starter${empty === 1 ? '' : 's'}. Set your lineup so your team scores this week.`
                : 'It has been a while since your last move. Check your roster, or say hi in league chat.',
            actionHref: `/league/${leagueId}`,
            actionLabel: empty > 0 ? 'Set lineup' : 'Open league',
            leagueId,
            severity: 'low',
          })
        } catch (e) {
          // The nudge is recorded; a failed send is logged, never retried into a second notification.
          console.warn('[league-health] nudge failed', e instanceof Error ? e.message : e)
        }
      }),
    )
  }
  return { sent: toSend.length, alreadyNudged: already, unreachable }
}

export type WarnResult = { sent: boolean; alreadyWarned: boolean }

/**
 * "Warn" from the league-health meter (2026-12-05): the commissioner's own words, sent to one team's manager as a
 * notification. The rung after a nudge, so it is kept apart from nudges and limited to once a week per manager:
 * after a warning the meter offers "Find a replacement". AllFantasy leagues only, never to the commissioner
 * themself, and recorded under the league row lock before the notification goes out, as nudges are.
 */
export async function warnManager(
  leagueId: string,
  viewerUserId: string,
  rosterId: string,
  message: string,
  now = new Date(),
): Promise<WarnResult | { error: string } | null> {
  const text = message.replace(/\s+/g, ' ').trim()
  if (!text) return { error: 'Write a message first.' }
  if (text.length > WARN_MAX_CHARS) return { error: `Keep the message under ${WARN_MAX_CHARS} characters.` }
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { id: true, name: true, platform: true, settings: true } })
  if (!league || resolveWriteAuthority(league) !== 'NATIVE') return null
  const accounts = await rosterAccounts(leagueId, [rosterId])
  const userId = accounts.get(rosterId)
  if (!userId || userId === viewerUserId) return { error: 'That team has no AllFantasy account to send to.' }

  let send = false
  await updateSettingsLocked(leagueId, (settings) => {
    const warns = readWarns(settings)
    send = !recentlyWarned(warns, userId, now)
    if (!send) return null
    const base = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
    return { ...base, [HEALTH_WARNS_KEY]: { ...warns, [userId]: now.toISOString() } }
  })
  if (!send) return { sent: false, alreadyWarned: true }

  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  try {
    await dispatchNotification({
      userIds: [userId],
      category: 'league_announcements',
      type: 'league_health_warn',
      title: `A message from your commissioner in ${league.name?.trim() || 'your league'}`,
      body: text,
      actionHref: `/league/${leagueId}`,
      actionLabel: 'Open league',
      leagueId,
      severity: 'medium',
    })
  } catch (e) {
    // Recorded either way; a failed send is logged, never retried into a second warning.
    console.warn('[league-health] warn failed', e instanceof Error ? e.message : e)
  }
  return { sent: true, alreadyWarned: false }
}
