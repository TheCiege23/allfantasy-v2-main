'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { openTeamHref } from '@/lib/orphan-marketplace/publicOpenTeam'
import { useMessages } from '@/components/i18n/useMessages'
import { openTeamMessages } from '@/lib/orphan-marketplace/openTeamMessages'

type PostingData = { name: string | null; sport: string; teams: { rosterId: string; name: string; listingId: string | null }[]; commissioner: boolean }
type TeamRequest = { id: string; rosterId: string; requesterName: string; message: string | null }
const button = 'inline-flex min-h-11 items-center rounded-xl border border-[var(--border)] bg-[var(--panel)] px-4 py-2 text-sm font-semibold disabled:opacity-50'

export function OpenTeamManagerListings({ leagueId }: { leagueId: string }) {
  const m = useMessages(openTeamMessages)
  const [data, setData] = useState<PostingData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [requests, setRequests] = useState<TeamRequest[] | null>(null)
  const endpoint = `/api/leagues/${encodeURIComponent(leagueId)}/orphaned-teams/advertise`
  const requestEndpoint = `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/orphan-adoptions`

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { signal, cache: 'no-store' })
      if (!response.ok) throw new Error(response.status === 403 ? m.postingRestricted : m.loadError)
      const result = await response.json()
      setData(result)
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : m.loadError)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [endpoint, m.loadError, m.postingRestricted])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function list(rosterId: string, listed: boolean) {
    setBusy(rosterId)
    setError('')
    setStatus('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterIds: [rosterId], listed }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(response.status === 409 ? m.rosterChanged : m.listingError)
      setData(previous => previous ? { ...previous, teams: previous.teams.map(team => team.rosterId === rosterId
        ? { ...team, listingId: listed ? result.listings?.[0]?.id ?? null : null } : team) } : previous)
      setStatus(listed ? m.posted : m.removed)
    } catch (err) {
      setError(err instanceof Error ? err.message : m.listingError)
    } finally {
      setBusy(null)
    }
  }

  async function loadRequests() {
    const response = await fetch(requestEndpoint + '?status=pending', { cache: 'no-store' })
    if (!response.ok) throw new Error(m.requestLoadError)
    const result = await response.json()
    setRequests(result.requests)
  }

  async function decide(requestId: string, decision: 'approve' | 'reject') {
    setBusy(requestId)
    setError('')
    try {
      const response = await fetch(requestEndpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, decision }),
      })
      if (!response.ok) throw new Error(m.requestUpdateError)
      setRequests(previous => previous?.filter(request => request.id !== requestId) ?? null)
      setStatus(decision === 'approve' ? m.approved : m.declined)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : m.requestUpdateError)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="manage-open-teams-title">
      <header className="space-y-2">
        <h1 id="manage-open-teams-title" className="text-2xl font-bold">{m.openTeams}</h1>
        {data ? <p className="break-words text-sm text-[var(--muted)]">{data.name} · {data.sport}</p> : null}
      </header>
      {loading ? <p role="status">{m.loading}</p> : null}
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      {status ? <p role="status" className="text-sm">{status}</p> : null}

      {data?.teams.length ? (
        <>
          <p className="text-sm text-[var(--muted)]">{m.postingHelp}</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.teams.map(team => (
              <li key={team.rosterId} className="min-w-0 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-4">
                <h2 className="break-words font-semibold">{team.name}</h2>
                <div className="flex flex-wrap gap-2">
                  {team.listingId ? <Link className={button} href={openTeamHref(team.listingId)}>{m.view}</Link> : null}
                  <button type="button" className={button} disabled={busy !== null} onClick={() => void list(team.rosterId, !team.listingId)}>
                    {team.listingId ? m.removeListing : m.postTeam}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : data ? <p>{m.empty}</p> : null}

      {data?.commissioner ? (
        <details className="rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-4" onToggle={event => {
          if (event.currentTarget.open && requests === null) void loadRequests().catch(err => setError(err.message))
        }}>
          <summary className="min-h-11 cursor-pointer font-semibold">{m.review}</summary>
          {requests?.length ? <ul className="space-y-3">{requests.map(request => (
            <li key={request.id} className="space-y-3 border-t border-[var(--border)] py-3">
              <p className="break-words font-semibold">{request.requesterName} · {data.teams.find(team => team.rosterId === request.rosterId)?.name ?? m.openTeam}</p>
              {request.message ? <p className="break-words text-sm">{request.message}</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={busy !== null} onClick={() => void decide(request.id, 'approve')}>{m.approve}</button>
                <button type="button" className={button} disabled={busy !== null} onClick={() => void decide(request.id, 'reject')}>{m.decline}</button>
              </div>
            </li>
          ))}</ul> : requests ? <p>{m.reviewEmpty}</p> : null}
        </details>
      ) : null}
      <Link href="/find-league?view=open-teams" className={button}>{m.back}</Link>
      {data?.commissioner ? <Link href={`/league/${encodeURIComponent(leagueId)}/orphan-teams?tools=1`} className={button}>{m.moreTools}</Link> : null}
    </section>
  )
}
