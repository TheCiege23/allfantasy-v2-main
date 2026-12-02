import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { healthTone } from '@/lib/league-media/redraftDeck'
import { buildLeagueHealthSummary } from '@/lib/league-health/leagueHealthSummary'

/**
 * League-health alerts (owner, 2026-12-02): the meter reaches out instead of waiting to be opened. Once a day, from
 * the commissioner-workspace cron (no cron entry of its own: the registry is at its 60-schedule budget), each
 * AllFantasy league in season is read through THE league-health read, and its commissioners get a notification
 * (`commissioner_alerts`, so it goes by push or email as each person set that category) when:
 *
 *   - the score drops a band (Healthy → Worth watching → Needs attention), or
 *   - a manager newly crosses into inactive (no move in 14 days).
 *
 * Only changes alert. The state the last run saw is kept in `League.settings.health_alerts`, so a league that stays
 * at "Worth watching" or a manager who stays quiet is said once, not every morning. The FIRST run for a league only
 * records that state: switching this on must not send every commissioner a backlog of old news in one morning.
 * A manager who becomes active again is forgotten, so going quiet a second time alerts again.
 *
 * The read also saves the league's weekly health point, so the trend line fills in even for a commissioner who
 * rarely opens the Commissioner Hub.
 */

export const HEALTH_ALERTS_KEY = 'health_alerts'

export type HealthBand = 'good' | 'warn' | 'bad'
const BAND_RANK: Record<HealthBand, number> = { good: 0, warn: 1, bad: 2 }
const BAND_LABEL: Record<HealthBand, string> = { good: 'Healthy', warn: 'Worth watching', bad: 'Needs attention' }

export type HealthAlertState = { band: HealthBand | null; quiet: string[]; at: string }

type Manager = { rosterId: string; name: string; status: string }

export type HealthAlertDecision = {
  next: HealthAlertState
  /** Set when the score fell into a worse band since the last run. */
  dropped: { from: HealthBand; to: HealthBand; score: number } | null
  /** Managers who were not inactive last run and are now. */
  newlyQuiet: Manager[]
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function readHealthAlertState(settings: unknown): HealthAlertState | null {
  const raw = record(record(settings)[HEALTH_ALERTS_KEY])
  if (typeof raw.at !== 'string') return null
  const band = raw.band === 'good' || raw.band === 'warn' || raw.band === 'bad' ? raw.band : null
  const quiet = Array.isArray(raw.quiet) ? raw.quiet.filter((v): v is string => typeof v === 'string') : []
  return { band, quiet, at: raw.at }
}

/**
 * What changed since the last run, and the state to keep. Pure. `previous === null` is the first run: record only.
 */
export function decideHealthAlerts(input: {
  previous: HealthAlertState | null
  score: number | null
  managers: ReadonlyArray<Manager>
  now: Date
}): HealthAlertDecision {
  const band: HealthBand | null = input.score == null ? null : (healthTone(input.score) as HealthBand)
  const quietNow = input.managers.filter((m) => m.status === 'inactive')
  const next: HealthAlertState = { band, quiet: quietNow.map((m) => m.rosterId), at: input.now.toISOString() }
  if (!input.previous) return { next, dropped: null, newlyQuiet: [] }

  const prevBand = input.previous.band
  const dropped =
    band && prevBand && BAND_RANK[band] > BAND_RANK[prevBand] && input.score != null
      ? { from: prevBand, to: band, score: Math.round(input.score) }
      : null
  const wasQuiet = new Set(input.previous.quiet)
  return { next, dropped, newlyQuiet: quietNow.filter((m) => !wasQuiet.has(m.rosterId)) }
}

/** The notification a decision becomes, or null when nothing changed. */
export function healthAlertMessage(
  leagueName: string,
  decision: HealthAlertDecision,
  topReasons: string[],
): { title: string; body: string } | null {
  const parts: string[] = []
  let title = ''
  if (decision.dropped) {
    title = `${leagueName}'s health dropped to ${decision.dropped.score}`
    parts.push(`It is now ${BAND_LABEL[decision.dropped.to]} (was ${BAND_LABEL[decision.dropped.from]}).`)
    if (topReasons.length) parts.push(topReasons.slice(0, 2).join(' '))
  }
  if (decision.newlyQuiet.length) {
    const names = decision.newlyQuiet.map((m) => m.name)
    const who = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
    const line = `${who} ${names.length === 1 ? 'has' : 'have'} not made a move in 14 days.`
    if (!title) title = `${names.length === 1 ? 'A manager has' : `${names.length} managers have`} gone quiet in ${leagueName}`
    parts.push(line)
  }
  if (!title) return null
  parts.push('Open the Commissioner Hub to nudge them or see why.')
  return { title, body: parts.join(' ') }
}

/** Did the band or the set of quiet teams move? (`at` is when it last did.) */
export function stateChanged(previous: HealthAlertState | null, next: HealthAlertState): boolean {
  if (!previous) return true
  if (previous.band !== next.band) return true
  const a = [...previous.quiet].sort().join(',')
  const b = [...next.quiet].sort().join(',')
  return a !== b
}

async function commissionerIds(leagueId: string, ownerId: string | null): Promise<string[]> {
  const teams = await prisma.leagueTeam
    .findMany({
      where: { leagueId, claimedByUserId: { not: null }, OR: [{ isCommissioner: true }, { isCoCommissioner: true }] },
      select: { claimedByUserId: true },
    })
    .catch(() => [] as Array<{ claimedByUserId: string | null }>)
  const ids = new Set<string>()
  if (ownerId) ids.add(ownerId)
  for (const t of teams) if (t.claimedByUserId) ids.add(t.claimedByUserId)
  return [...ids]
}

async function saveState(leagueId: string, state: HealthAlertState): Promise<void> {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!row) return
    await tx.league.update({
      where: { id: leagueId },
      data: { settings: { ...record(row.settings), [HEALTH_ALERTS_KEY]: state } as Prisma.InputJsonValue },
    })
  })
}

export type HealthAlertRun = { discovered: number; checked: number; alerted: number; skipped: number; failed: number }

/**
 * The daily run. AllFantasy leagues only (an imported league's moves happen on the host, and its sync freshness is
 * the meter's own business), bounded to `limit`, oldest-checked first so a large set rotates through over days.
 */
export async function runLeagueHealthAlerts(opts: { leagueId?: string; limit?: number; now?: Date } = {}): Promise<HealthAlertRun> {
  const now = opts.now ?? new Date()
  const limit = Math.max(1, Math.min(500, opts.limit ?? 200))
  const leagues = await prisma.league.findMany({
    where: { ...(opts.leagueId ? { id: opts.leagueId } : {}), platform: { in: [...NATIVE_PLATFORMS] } },
    select: { id: true, name: true, userId: true, platform: true, settings: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })
  const out: HealthAlertRun = { discovered: leagues.length, checked: 0, alerted: 0, skipped: 0, failed: 0 }
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')

  for (const league of leagues) {
    try {
      if (resolveWriteAuthority(league) !== 'NATIVE' || !league.userId) {
        out.skipped++
        continue
      }
      const summary = await buildLeagueHealthSummary(league.id, league.userId)
      // Between seasons there is no score and nobody is judged quiet: nothing to watch, and no state to move.
      if (!summary || summary.phase === 'not_in_season') {
        out.skipped++
        continue
      }
      out.checked++
      const score = summary.score.available ? summary.score.score : null
      const previous = readHealthAlertState(league.settings)
      const decision = decideHealthAlerts({ previous, score, managers: summary.managers, now })
      const why = summary.score.available ? (summary.score as { why?: Record<string, Array<{ text: string; tone: string }>> }).why : undefined
      const reasons = Object.values(why ?? {})
        .flat()
        .filter((f) => f.tone === 'bad')
        .map((f) => f.text)
      const message = healthAlertMessage(league.name?.trim() || 'Your league', decision, reasons)
      // State first: a send that fails must not make tomorrow's run re-announce the same change. Written only when
      // something moved: a daily write would bump `League.updatedAt`, which Find a League sorts its listings by.
      if (stateChanged(previous, decision.next)) await saveState(league.id, decision.next)
      if (message) {
        const recipients = await commissionerIds(league.id, league.userId)
        if (recipients.length) {
          await dispatchNotification({
            userIds: recipients,
            category: 'commissioner_alerts',
            type: 'league_health_alert',
            title: message.title,
            body: message.body,
            actionHref: `/league/${league.id}?view=commissioner`,
            actionLabel: 'Open Commissioner Hub',
            leagueId: league.id,
            severity: decision.dropped?.to === 'bad' ? 'high' : 'medium',
          })
          out.alerted++
        }
      }
    } catch (e) {
      out.failed++
      console.warn('[league-health-alerts]', league.id, e instanceof Error ? e.message : e)
    }
  }
  return out
}
