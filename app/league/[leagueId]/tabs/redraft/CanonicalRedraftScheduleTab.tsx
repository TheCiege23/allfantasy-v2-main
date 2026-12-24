'use client'

import { useEffect, useState } from 'react'
import {
  fetchRedraftSchedule,
  fetchRedraftSeason,
  type RedraftRequestError,
  type RedraftScheduleClient,
} from '@/lib/redraft/client'
import { importedPlatformLabel } from '@/lib/dashboard/platform-label'
import { ScheduleView } from './ScheduleView'
import { WeekControlPanel } from './WeekControlPanel'
import { ScheduleRegeneratePanel } from './ScheduleRegeneratePanel'
import { LeagueSurfaceState } from '@/components/league/LeagueSurfaceState'
import '../redraft-tailwind-tabs.css'

/**
 * Canonical NFL/NCAAF redraft Schedule destination.
 *
 * This is intentionally a small data-loading adapter around the existing
 * ScheduleView. It keeps the full-season schedule implementation shared with
 * the legacy Season Hub while making it reachable through the core league tab.
 *
 * A league whose format sets its own weeks (zombie, tournament) shows its stored weeks here read-only
 * (lib/schedule-runtime/ownWeekSchedule.ts). When there is nothing to show, the server says why and that is what
 * the manager reads; "try again" is kept for a load that actually failed.
 */
export function CanonicalRedraftScheduleTab({
  leagueId,
  isCommissioner = false,
  platform = null,
  tradeDeadlineWeek = null,
}: {
  leagueId: string
  isCommissioner?: boolean
  /** League.platform: names where an imported league's schedule is when we hold no season for it. */
  platform?: string | null
  /** League.tradeDeadlineWeek — marked on the season calendar; unset means no marker. */
  tradeDeadlineWeek?: number | null
}) {
  const [schedule, setSchedule] = useState<RedraftScheduleClient | null>(null)
  const [seasonId, setSeasonId] = useState<string | null>(null)
  /** RedraftSeason.totalWeeks: the only source for the calendar's playoff weeks. */
  const [totalWeeks, setTotalWeeks] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [noSeason, setNoSeason] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Why there is no schedule, when reloading cannot change the answer. */
  const [refusal, setRefusal] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true)
      setNoSeason(false)
      setError(null)
      setRefusal(null)
      try {
        const season = await fetchRedraftSeason(leagueId)
        if (cancelled) return
        if (!season?.id) {
          setSchedule(null)
          setSeasonId(null)
          setNoSeason(true)
          return
        }
        setSeasonId(season.id)
        setTotalWeeks(typeof season.totalWeeks === 'number' ? season.totalWeeks : null)
        const nextSchedule = await fetchRedraftSchedule(leagueId, season.id, { readOnly: true })
        if (!cancelled) setSchedule(nextSchedule)
      } catch (cause) {
        if (cancelled) return
        setSchedule(null)
        const { status, code } = cause as Partial<RedraftRequestError>
        if (status === 404) setNoSeason(true)
        else if (status === 403) setRefusal("Only this league's members can see its schedule.")
        else if (status === 409 && code) setRefusal((cause as Error).message)
        else setError(cause instanceof Error ? cause.message : 'Unable to load the league schedule.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [leagueId, reloadToken])

  if (loading) {
    return (
      <div className="rdt rdt-bridge p-4">
        <LeagueSurfaceState
          kind="loading"
          title="Loading schedule"
          description="Getting this league's weeks."
          testId="redraft-schedule-loading"
        />
      </div>
    )
  }

  if (error) {
    return (
      <div className="rdt rdt-bridge p-4">
        <LeagueSurfaceState
          kind="error"
          title="Schedule unavailable"
          description="We could not load this league's schedule. Refresh the page and try again."
          actionLabel="Retry schedule"
          onAction={() => window.location.reload()}
          testId="redraft-schedule-error"
        />
      </div>
    )
  }

  const hostPlatform = importedPlatformLabel(platform)
  const reason = refusal ?? (noSeason && hostPlatform ? `We do not have this league's schedule. You can see it on ${hostPlatform}.` : null)
  if (reason) {
    return (
      <div className="rdt rdt-bridge p-4">
        <LeagueSurfaceState kind="empty" title="No schedule to show" description={reason} testId="redraft-schedule-refused" />
      </div>
    )
  }

  if (noSeason) {
    return (
      <div className="rdt rdt-bridge p-4">
        <LeagueSurfaceState
          kind="empty"
          title="Schedule starts after the draft"
          description="The full-season schedule appears after the draft is finalized. Draft setup remains available from the Draft tab."
          testId="redraft-schedule-preseason"
        />
      </div>
    )
  }

  // The format's own engine makes and moves these weeks, so the commissioner's schedule controls do not apply.
  const canManage = isCommissioner && !schedule?.readOnly

  return (
    <div className="rdt min-w-0 p-1 sm:p-4" data-testid="canonical-redraft-schedule-tab">
      {canManage && seasonId && schedule ? (
        <WeekControlPanel
          seasonId={seasonId}
          schedule={schedule}
          onChanged={() => setReloadToken((n) => n + 1)}
        />
      ) : null}
      {canManage && seasonId ? (
        <ScheduleRegeneratePanel seasonId={seasonId} onChanged={() => setReloadToken((n) => n + 1)} />
      ) : null}
      <ScheduleView schedule={schedule} totalWeeks={totalWeeks} tradeDeadlineWeek={tradeDeadlineWeek} />
    </div>
  )
}
