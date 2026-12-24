import { NextRequest, NextResponse } from 'next/server'
import { requireCronAuth } from '@/app/api/cron/_auth'
import { withSyncJobRun, type SyncJobOutcome } from '@/lib/production-health/syncJobRunTelemetry'
import { ingestSGProviderData } from '@/lib/survivor-guillotine/providerIngestion'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 240
type Feed = Awaited<ReturnType<typeof ingestSGProviderData>>

// Snapshot upserts skip unchanged players. Count source observations separately
// from writes so a healthy repeat can be distinguished from an idle lease.
function feedOutcome(feed: Feed): SyncJobOutcome {
  if (!feed.ok) return { status: 'failed', errors: [('error' in feed && feed.error) || 'Provider ingestion failed'] }
  if (feed.skipped) return { status: 'no_work', metadata: { skipped: feed.skipped } }
  const snapshots = feed.snapshots ?? []
  const fetched = snapshots.reduce((n, s) => n + s.fetched, 0)
  const changed = snapshots.reduce((n, s) => n + s.changed, 0)
  const removed = snapshots.reduce((n, s) => n + s.removed, 0)
  const written = feed.written ?? changed
  const waiting = (feed.waitingForGames?.length ?? 0) + (feed.waitingForWeeks?.length ?? 0) +
    (feed.waitingForDates?.length ?? 0)
  const status = feed.waitingForRegularSeason || (waiting && !written && !snapshots.length) ? 'waiting' : 'success'
  return {
    status, rowsRead: feed.lines ?? fetched, rowsWritten: written,
    metadata: {
      feedSeason: feed.season, waiting, removed, waitingForWeeks: feed.waitingForWeeks ?? [],
      games: feed.games ?? 0, officialRecoveries: feed.officialRecoveries?.length ?? 0,
      // Inside the grace window these games are waiting, so the run is healthy; this is where they show.
      ...(feed.officialFailures?.length ? { officialFailures: feed.officialFailures } : {}),
      ...(feed.waitingForPlayers?.length ? { waitingForPlayers: feed.waitingForPlayers } : {}),
      weeks: snapshots.map(s => ({ week: s.week, fetched: s.fetched, changed: s.changed, removed: s.removed,
        complete: s.complete, correctionsReady: s.correctionsReady })),
    },
  }
}

function combinedOutcome(result: { ok: boolean; feeds: (Feed | { ok: false })[] }): SyncJobOutcome {
  if (!result.ok) return { status: 'failed', errors: ['One or more Survivor provider feeds failed'] }
  const outcomes = result.feeds.filter((f): f is Feed => f.ok).map(feedOutcome)
  // Counts belong to the individual feeds. Summing them here would double the totals.
  return { status: outcomes.some(o => o.status === 'success') ? 'success'
    : outcomes.some(o => o.status === 'waiting') ? 'waiting' : 'no_work' }
}
export async function GET(request: NextRequest) {
  if (!requireCronAuth(request, 'CRON_SECRET')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (process.env.SG_PROVIDER_INGEST_ENABLED !== 'true') return NextResponse.json({ ok: false, error: 'Live provider ingestion is not enabled' }, { status: 503 })
  const query = request.nextUrl.searchParams, sport = query.get('sport')
  const season = query.has('season') ? Number(query.get('season')) : undefined, week = query.has('week') ? Number(query.get('week')) : undefined
  const date = query.get('date') ?? undefined
  if ((sport !== null && !['NFL', 'NBA'].includes(sport)) || (sport === null && (season !== undefined || week !== undefined || date !== undefined)) ||
    (season !== undefined && (!Number.isInteger(season) || season < 2020 || season > 2100)) ||
    (week !== undefined && (!Number.isInteger(week) || week < 1 || week > 18)) ||
    (date !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))))) {
    return NextResponse.json({ ok: false, error: 'Use a valid sport, season, week, and game date' }, { status: 400 })
  }
  const run = (selected: 'NFL' | 'NBA') => withSyncJobRun(
    { jobName: `cron-survivor-guillotine-provider-${selected.toLowerCase()}`, sport: selected, trigger: 'cron' },
    () => ingestSGProviderData({ sport: selected, season, week, date }),
    feedOutcome,
  )
  if (sport) {
    const result = await run(sport as 'NFL' | 'NBA')
    return NextResponse.json(result, { status: result.ok ? 200 : 503 })
  }
  // One scheduler slot covers both independent feeds, with separate leases and telemetry.
  const combined = await withSyncJobRun(
    { jobName: 'cron-survivor-guillotine-provider', trigger: 'cron' },
    async () => {
      const results = await Promise.allSettled([run('NFL'), run('NBA')])
      return { ok: results.every(result => result.status === 'fulfilled' && result.value.ok), feeds: results.map((result, index) =>
        result.status === 'fulfilled' ? result.value : { ok: false as const, sport: index === 0 ? 'NFL' : 'NBA', error: 'Provider ingestion failed' }) }
    },
    combinedOutcome,
  )
  return NextResponse.json(combined, { status: combined.ok ? 200 : 503 })
}
export const POST = GET
