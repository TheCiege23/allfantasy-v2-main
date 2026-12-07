'use client'

import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, CircleAlert, Inbox, Shirt, UsersRound } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { openTeamHref } from '@/lib/orphan-marketplace/publicOpenTeam'
import { useMessages } from '@/components/i18n/useMessages'
import { copyText } from '@/lib/clipboard/copyText'
import { openTeamMessages } from '@/lib/orphan-marketplace/openTeamMessages'
import './open-team-flow.css'

type PostingData = { name: string | null; sport: string; teams: { rosterId: string; name: string; listingId: string | null }[]; commissioner: boolean }
type TeamRequest = { id: string; rosterId: string; requesterName: string; message: string | null }

export function OpenTeamManagerListings({ leagueId }: { leagueId: string }) {
  const m = useMessages(openTeamMessages)
  const [data, setData] = useState<PostingData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [action, setAction] = useState<{ id: string; label: string } | null>(null)
  const [status, setStatus] = useState('')
  const [requests, setRequests] = useState<TeamRequest[] | null>(null)
  const [requestError, setRequestError] = useState(false)
  const [reviewExpanded, setReviewExpanded] = useState(true)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const endpoint = `/api/leagues/${encodeURIComponent(leagueId)}/orphaned-teams/advertise`
  const requestEndpoint = `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/orphan-adoptions`
  const hasReviewContent = Boolean(requests?.length || requestError)
  const showReview = hasReviewContent && reviewExpanded

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { signal, cache: 'no-store' })
      if (!response.ok) throw new Error(response.status === 403 ? m.postingRestricted : m.loadError)
      setData(await response.json())
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : m.loadError)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [endpoint, m.loadError, m.postingRestricted])

  const loadRequests = useCallback(async (signal?: AbortSignal) => {
    setRequestError(false)
    try {
      const response = await fetch(requestEndpoint + '?status=pending', { signal, cache: 'no-store' })
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (!signal?.aborted) setRequests(result.requests)
    } catch {
      if (!signal?.aborted) setRequestError(true)
    }
  }, [requestEndpoint])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const commissioner = data?.commissioner
  useEffect(() => {
    if (!commissioner) return
    const controller = new AbortController()
    void loadRequests(controller.signal)
    return () => controller.abort()
  }, [commissioner, loadRequests])

  async function list(rosterId: string, listed: boolean) {
    setAction({ id: rosterId, label: listed ? m.posting : m.removing })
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
      if (commissioner) await loadRequests()
    } catch (err) {
      setError(err instanceof Error ? err.message : m.listingError)
    } finally {
      setAction(null)
    }
  }

  async function shareTeam(teamName: string, listingId: string) {
    setError('')
    setStatus('')
    const url = new URL(openTeamHref(listingId), window.location.origin).href
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: teamName, url })
        return
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return
      }
    }
    if (await copyText(url)) setStatus(m.linkCopied)
    else setError(m.shareError)
  }

  async function decide(request: TeamRequest, teamName: string, decision: 'approve' | 'reject') {
    setAction({ id: request.id, label: decision === 'approve' ? m.approving : m.declining })
    setError('')
    setStatus('')
    try {
      const response = await fetch(requestEndpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: request.id, decision }),
      })
      if (!response.ok) {
        if (response.status === 409) await Promise.all([load(), loadRequests()])
        throw new Error(m.requestUpdateError)
      }
      reviewButton.current?.focus()
      setRequests(previous => previous?.filter(item =>
        decision === 'approve' ? item.rosterId !== request.rosterId : item.id !== request.id) ?? null)
      setStatus(decision === 'approve' ? m.approved(request.requesterName, teamName) : m.declined(request.requesterName))
      await Promise.all([load(), loadRequests()])
    } catch (err) {
      setError(err instanceof Error ? err.message : m.requestUpdateError)
    } finally {
      setAction(null)
    }
  }

  return (
    <section className="open-team-flow mx-auto max-w-4xl space-y-6" aria-labelledby="manage-open-teams-title">
      <Link href="/find-league?view=open-teams" className="open-team-link -ml-3">
        <ArrowLeft aria-hidden="true" size={17} />{m.back}
      </Link>
      <header className="open-team-hero flex items-start gap-4">
        <span className="open-team-hero-icon"><UsersRound aria-hidden="true" size={24} /></span>
        <div className="min-w-0">
          <h1 id="manage-open-teams-title" className="break-words text-2xl font-bold tracking-tight sm:text-4xl">{m.manageListings}</h1>
          {data ? <p className="mt-1 break-words text-sm text-[var(--muted)]">{[data.name, data.sport].filter(Boolean).join(' · ')}</p> : null}
        </div>
      </header>

      {loading ? <p role="status" className="text-sm text-[var(--muted)]">{m.loading}</p> : null}
      {error ? <div role="alert" className="open-team-feedback" data-tone="error"><CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={19} />{error}</div> : null}
      {status ? <div role="status" className="open-team-feedback" data-tone="success"><CheckCircle2 aria-hidden="true" className="mt-0.5 shrink-0" size={19} />{status}</div> : null}

      {commissioner ? (
        <section className="open-team-card" aria-labelledby="open-team-review-title">
          <h2 id="open-team-review-title">
            <button
              type="button"
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl p-4 text-left"
              ref={reviewButton}
              aria-expanded={showReview}
              aria-controls="open-team-requests"
              aria-disabled={!hasReviewContent || undefined}
              onClick={() => hasReviewContent && setReviewExpanded(!showReview)}
            >
              <span className="open-team-row-icon"><Inbox aria-hidden="true" size={20} /></span>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold">{m.review}</span>
                <span className="block break-words text-sm font-normal text-[var(--muted)]">
                  {requestError ? m.requestLoadError : requests?.length ? m.pendingCount(requests.length) : requests ? m.reviewEmpty : m.loadingRequests}
                </span>
              </span>
              {hasReviewContent ? <ChevronDown aria-hidden="true" size={19} className={showReview ? 'shrink-0 rotate-180' : 'shrink-0'} /> : null}
            </button>
          </h2>
          <div id="open-team-requests" hidden={!showReview}>
            {requestError ? <div className="border-t border-[var(--border)] px-4 py-2">
              <button type="button" className="open-team-link" onClick={() => void loadRequests()}>{m.retry}</button>
            </div> : requests?.length ? (
              <ul>
                {requests.map(request => {
                  const teamName = data.teams.find(team => team.rosterId === request.rosterId)?.name ?? m.openTeam
                  return (
                    <li key={request.id} className="flex flex-col gap-3 border-t border-[var(--border)] p-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="break-words font-semibold">{request.requesterName}</p>
                        <p className="break-words text-sm text-[var(--muted)]">{teamName}</p>
                        {request.message ? <p className="mt-2 break-words text-sm">{request.message}</p> : null}
                      </div>
                      <div className="open-team-actions shrink-0">
                        <button type="button" className="open-team-button" disabled={action !== null} onClick={() => void decide(request, teamName, 'approve')}>
                          {action?.id === request.id && action.label === m.approving ? action.label : m.approve}
                        </button>
                        <button type="button" className="open-team-link" disabled={action !== null} onClick={() => void decide(request, teamName, 'reject')}>
                          {action?.id === request.id && action.label === m.declining ? action.label : m.decline}
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}

      {data ? (
        <section aria-labelledby="open-team-vacancies-title" className="space-y-3">
          <div>
            <h2 id="open-team-vacancies-title" className="text-xl font-semibold">{m.openTeams}</h2>
            {data.teams.length ? <p className="mt-1 text-sm text-[var(--muted)]">{m.postingHelp}</p> : null}
          </div>
          {data.teams.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {data.teams.map(team => {
                const listingId = team.listingId
                return (
                  <li key={team.rosterId} className="open-team-card flex flex-col gap-4 p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <span className="open-team-row-icon"><Shirt aria-hidden="true" size={20} /></span>
                      <div className="min-w-0">
                        <h3 className="break-words font-semibold">{team.name}</h3>
                        <p className="flex items-center gap-1.5 break-words text-sm text-[var(--muted)]">
                          {listingId ? <CheckCircle2 aria-hidden="true" className="shrink-0" size={14} /> : null}
                          {listingId ? m.listed : m.unlisted}
                        </p>
                      </div>
                    </div>
                    <div className="open-team-actions mt-auto">
                      {listingId ? (
                        <>
                          <Link className="open-team-button" href={openTeamHref(listingId)}>{m.viewListing}<ArrowRight aria-hidden="true" size={16} /></Link>
                          <button type="button" className="open-team-link" onClick={() => void shareTeam(team.name, listingId)}>{m.shareListing}</button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        className={listingId ? 'open-team-link' : 'open-team-button'}
                        disabled={action !== null}
                        onClick={() => void list(team.rosterId, !listingId)}
                      >
                        {action?.id === team.rosterId ? action.label : listingId ? m.removeListing : m.postTeam}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : <p className="open-team-card p-4 text-sm text-[var(--muted)]">{m.empty}</p>}
        </section>
      ) : null}

      {commissioner ? <Link href={`/league/${encodeURIComponent(leagueId)}/orphan-teams?tools=1`} className="open-team-link">{m.moreTools}</Link> : null}
    </section>
  )
}
