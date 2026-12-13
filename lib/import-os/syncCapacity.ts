/**
 * Sync capacity: how many leagues we keep fresh, per platform, and whether each tier is on time
 * (work order 2026-12-12 §4.6). Read by /admin/sync-capacity, and checked after every run of
 * /api/cron/fantasy-os-exec-sync, which emails the owner when on-time syncs drop below 95%.
 *
 * Tiers, each with the target the sync lanes already promise (nothing new is promised here):
 *
 *   full     every league, refreshed by the 30-minute full lane within FULL_LANE_REFRESH_TARGET_HOURS
 *   recent   leagues someone opened in the last 30 minutes, kept by the 5-minute active lane; on time
 *            within three of its ticks (a missed tick or two is not an incident)
 *
 * The game-day lane (20 minutes around kickoffs) is not measured yet: it needs the slate, and this
 * check runs on every heartbeat. docs/scale/SYNC_WORKER_QUEUE_PLAN.md lists it as the next tier.
 *
 * "A league" here is one external league and season (a `LeagueSyncState` run key), however many
 * AllFantasy users imported it — the unit the sync actually pays for.
 */
import { prisma } from '@/lib/prisma'
import { FULL_LANE_REFRESH_TARGET_HOURS } from '@/lib/import-os/collector/enumerate'
import { ACTIVE_LANE_SUFFIX, ACTIVE_SYNC_CADENCE_MINUTES } from '@/lib/import-os/collector/activeSyncLane'

export const ON_TIME_ALERT_SHARE = 0.95
export const FULL_TIER_TARGET_MINUTES = FULL_LANE_REFRESH_TARGET_HOURS * 60
export const RECENT_TIER_TARGET_MINUTES = ACTIVE_SYNC_CADENCE_MINUTES * 3
export const RECENT_VIEW_MINUTES = 30
/** Past this many unique leagues, move to the queue-backed worker (docs/scale/SYNC_WORKER_QUEUE_PLAN.md). */
export const QUEUE_MIGRATION_LEAGUES = 10_000
/** A tier with fewer leagues than this never alerts: two late leagues out of three is noise, not an outage. */
export const MIN_ALERT_SAMPLE = 20

export type SyncStateRow = {
  provider: string
  /** `<provider>:<externalLeagueId>:<season>`, without the active-lane suffix. */
  leagueKey: string
  lane: 'full' | 'active'
  lastSuccessfulSyncAt: Date | null
}

export type TierStat = {
  targetMinutes: number
  leagues: number
  onTime: number
  /** null when the tier has no leagues: "nothing to measure" is not 100%. */
  onTimeShare: number | null
  avgAgeMinutes: number | null
  neverSynced: number
}

export type SyncCapacity = {
  at: string
  uniqueLeagues: number
  full: TierStat
  recent: TierStat
  providers: Array<{ provider: string; leagues: number; full: TierStat }>
  alertBelowShare: number
  belowTarget: boolean
  queueMigrationLeagues: number
}

function tier(targetMinutes: number, ages: Array<number | null>): TierStat {
  const known = ages.filter((a): a is number => a != null)
  const onTime = known.filter((a) => a <= targetMinutes).length
  return {
    targetMinutes,
    leagues: ages.length,
    onTime,
    onTimeShare: ages.length ? onTime / ages.length : null,
    avgAgeMinutes: known.length ? Math.round(known.reduce((s, a) => s + a, 0) / known.length) : null,
    neverSynced: ages.length - known.length,
  }
}

/** The whole computation, without the database, so it can be tested on its own. */
export function summarizeSyncCapacity(rows: SyncStateRow[], recentlyViewedKeys: ReadonlySet<string>, now: Date): SyncCapacity {
  const ageOf = (d: Date | null) => (d ? Math.max(0, (now.getTime() - d.getTime()) / 60_000) : null)
  const full = rows.filter((r) => r.lane === 'full')
  const activeByKey = new Map(rows.filter((r) => r.lane === 'active').map((r) => [r.leagueKey, r]))

  const fullAges = full.map((r) => ageOf(r.lastSuccessfulSyncAt))
  // A recently opened league is fresh when EITHER lane refreshed it recently.
  const recentAges = full
    .filter((r) => recentlyViewedKeys.has(r.leagueKey))
    .map((r) => {
      const ages = [ageOf(r.lastSuccessfulSyncAt), ageOf(activeByKey.get(r.leagueKey)?.lastSuccessfulSyncAt ?? null)].filter(
        (a): a is number => a != null,
      )
      return ages.length ? Math.min(...ages) : null
    })

  const byProvider = new Map<string, Array<number | null>>()
  full.forEach((r, i) => {
    const list = byProvider.get(r.provider) ?? []
    list.push(fullAges[i])
    byProvider.set(r.provider, list)
  })

  const fullTier = tier(FULL_TIER_TARGET_MINUTES, fullAges)
  const recentTier = tier(RECENT_TIER_TARGET_MINUTES, recentAges)
  const below = (t: TierStat) => t.leagues >= MIN_ALERT_SAMPLE && t.onTimeShare != null && t.onTimeShare < ON_TIME_ALERT_SHARE
  return {
    at: now.toISOString(),
    uniqueLeagues: full.length,
    full: fullTier,
    recent: recentTier,
    providers: [...byProvider.entries()]
      .map(([provider, ages]) => ({ provider, leagues: ages.length, full: tier(FULL_TIER_TARGET_MINUTES, ages) }))
      .sort((a, b) => b.leagues - a.leagues || a.provider.localeCompare(b.provider)),
    alertBelowShare: ON_TIME_ALERT_SHARE,
    belowTarget: below(fullTier) || below(recentTier),
    queueMigrationLeagues: QUEUE_MIGRATION_LEAGUES,
  }
}

export async function loadSyncCapacity(now = new Date()): Promise<SyncCapacity> {
  const suffix = `:${ACTIVE_LANE_SUFFIX}`
  const [states, viewed] = await Promise.all([
    prisma.leagueSyncState.findMany({ select: { provider: true, runKey: true, lastSuccessfulSyncAt: true } }),
    prisma.league.findMany({
      where: { lastViewedAt: { gt: new Date(now.getTime() - RECENT_VIEW_MINUTES * 60_000) } },
      select: { platform: true, platformLeagueId: true, season: true },
    }),
  ])
  const rows: SyncStateRow[] = states.map((s) => {
    const active = s.runKey.endsWith(suffix)
    return {
      provider: s.provider.toLowerCase(),
      leagueKey: active ? s.runKey.slice(0, -suffix.length) : s.runKey,
      lane: active ? 'active' : 'full',
      lastSuccessfulSyncAt: s.lastSuccessfulSyncAt,
    }
  })
  const recentlyViewed = new Set(viewed.map((l) => `${String(l.platform).toLowerCase()}:${l.platformLeagueId}:${l.season}`))
  return summarizeSyncCapacity(rows, recentlyViewed, now)
}

/** AllFantasy `League` rows per platform — one per importing user, so it is not the sync's unit. */
export async function loadLeagueRowsByPlatform(): Promise<Array<{ platform: string; rows: number }>> {
  const grouped = await prisma.league.groupBy({ by: ['platform'], _count: { _all: true } })
  return grouped
    .map((g) => ({ platform: String(g.platform), rows: g._count._all }))
    .sort((a, b) => b.rows - a.rows)
}

const pct = (n: number | null) => (n == null ? 'n/a' : `${(n * 100).toFixed(1)}%`)

export function syncCapacityAlertText(c: SyncCapacity): { subject: string; html: string } {
  const line = (name: string, t: TierStat) =>
    `<li><b>${name}</b> (target ${t.targetMinutes} min): ${t.onTime} of ${t.leagues} on time (${pct(t.onTimeShare)}), average age ${t.avgAgeMinutes ?? 'n/a'} min, never synced ${t.neverSynced}</li>`
  return {
    subject: `League sync below ${Math.round(ON_TIME_ALERT_SHARE * 100)}% on time`,
    html:
      `<p>On-time league syncs dropped below ${Math.round(ON_TIME_ALERT_SHARE * 100)}%.</p>` +
      `<ul>${line('Every league', c.full)}${line('Opened in the last 30 minutes', c.recent)}</ul>` +
      `<p>${c.uniqueLeagues} unique leagues. Measured ${c.at}.</p>`,
  }
}

export type CapacityAlertDeps = {
  load?: (now: Date) => Promise<SyncCapacity>
  /** Shared across replicas: true when this process may send now. */
  claim?: () => Promise<boolean>
  send?: (subject: string, html: string) => Promise<unknown>
}

/** At most one email per this window while syncs stay late, across every worker replica. */
export const ALERT_THROTTLE_SECONDS = 6 * 60 * 60

/**
 * Called at the end of each full-lane heartbeat. Never throws into the caller and never sends more
 * than one email per ALERT_THROTTLE_SECONDS, however many replicas run the heartbeat.
 */
export async function checkSyncCapacityAndAlert(now = new Date(), deps: CapacityAlertDeps = {}): Promise<{
  onTimeShare: number | null
  recentOnTimeShare: number | null
  uniqueLeagues: number
  alerted: boolean
}> {
  const load = deps.load ?? loadSyncCapacity
  const capacity = await load(now)
  let alerted = false
  if (capacity.belowTarget) {
    const claim =
      deps.claim ??
      (async () => {
        const { consumeSharedRateLimit } = await import('@/lib/security/sharedRateLimit')
        return (await consumeSharedRateLimit('sync-capacity-alert', 1, ALERT_THROTTLE_SECONDS)).success
      })
    if (await claim()) {
      const send =
        deps.send ??
        (async (subject: string, html: string) => {
          const [{ sendNotificationEmail }, { OWNER_EMAIL }] = await Promise.all([
            import('@/lib/resend-client'),
            import('@/lib/notifications/notifyOwnerOfNewSignup'),
          ])
          return sendNotificationEmail({ to: OWNER_EMAIL, subject, bodyHtml: html, actionHref: '/admin/sync-capacity', actionLabel: 'Open sync capacity' })
        })
      const { subject, html } = syncCapacityAlertText(capacity)
      await send(subject, html)
      alerted = true
    }
  }
  return {
    onTimeShare: capacity.full.onTimeShare,
    recentOnTimeShare: capacity.recent.onTimeShare,
    uniqueLeagues: capacity.uniqueLeagues,
    alerted,
  }
}
