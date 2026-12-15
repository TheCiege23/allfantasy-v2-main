'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { shareCardImage } from '@/components/decide/shareCard'
import { useMessages } from '@/components/i18n/useMessages'
import {
  buildLeagueRecordRows,
  defaultRivalryPair,
  formatHeadToHead,
  formatPoints,
  rivalryManagers,
  rivalrySummary,
  type LeagueH2HResponse,
  type LeagueRecordRow,
} from '@/lib/league-settings-hub/leagueRecords'
import { leagueRecordsMessages } from '@/lib/league-settings-hub/leagueRecordsMessages'

/**
 * Record Book › "League Records" and "Rivalries" (2026-12-14).
 *
 * Both read the league's head-to-head history from /api/league/h2h, which already answers for a
 * Sleeper league (the live chain) and for an imported one (the matchup facts the import saved). Until
 * now only the Sleeper league page's Legacy tab drew it, so an ESPN, Yahoo, MFL or Fantrax league had
 * the data and no screen, and /core had no league records at all.
 *
 * ⚠ THE FIRST BUILD OF THAT PAYLOAD READS EVERY WEEK OF EVERY SEASON (the route allows itself 60s).
 * Both cards are closed rows in the Record Book, so nothing is fetched until one is opened: opening
 * the Record Book to read the champions must not start a twelve-season sync. The two cards share one
 * request.
 */

type Loaded = { k: 'idle' } | { k: 'loading' } | { k: 'error' } | { k: 'ready'; res: LeagueH2HResponse }

const requests = new Map<string, Promise<LeagueH2HResponse>>()

function requestH2H(leagueId: string): Promise<LeagueH2HResponse> {
  const known = requests.get(leagueId)
  if (known) return known
  const request = fetch(`/api/league/h2h?leagueId=${encodeURIComponent(leagueId)}`, { credentials: 'same-origin', cache: 'no-store' }).then(async (res) => {
    const body = (await res.json().catch(() => null)) as LeagueH2HResponse | null
    if (!body || typeof body !== 'object' || typeof (body as { supported?: unknown }).supported !== 'boolean') throw new Error('h2h: unreadable answer')
    // "Supported, but the sync is unavailable right now" is a failure to retry, not an empty league.
    if (body.supported && !body.h2h) throw new Error('h2h: sync unavailable')
    return body
  })
  requests.set(leagueId, request)
  // A failure is not remembered: the next open, or Try again, asks afresh.
  request.catch(() => {
    if (requests.get(leagueId) === request) requests.delete(leagueId)
  })
  return request
}

/** Test seam: forget every remembered answer. */
export function resetLeagueH2HRequests(): void {
  requests.clear()
}

/**
 * The payload, loaded the first time the card around `hostRef` is open. `preload` (the dev preview,
 * tests) skips the request.
 */
function useLeagueH2H(leagueId: string, preload: LeagueH2HResponse | undefined) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [wanted, setWanted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Loaded>(preload ? { k: 'ready', res: preload } : { k: 'idle' })

  useEffect(() => {
    if (preload) return
    // The hub draws the card as a <details>; outside one (redraft's open layout) it is always on screen.
    const fold = hostRef.current?.closest('details')
    if (!fold || fold.open) {
      setWanted(true)
      return
    }
    const onToggle = () => {
      if (fold.open) setWanted(true)
    }
    fold.addEventListener('toggle', onToggle)
    return () => fold.removeEventListener('toggle', onToggle)
  }, [preload])

  useEffect(() => {
    if (preload) {
      setState({ k: 'ready', res: preload })
      return
    }
    if (!wanted) return
    let live = true
    setState({ k: 'loading' })
    requestH2H(leagueId).then(
      (res) => {
        if (live) setState({ k: 'ready', res })
      },
      () => {
        if (live) setState({ k: 'error' })
      },
    )
    return () => {
      live = false
    }
  }, [leagueId, preload, wanted, attempt])

  return { hostRef, state, retry: () => setAttempt((n) => n + 1) }
}

function Waiting({ label, hint }: { label: string; hint: string }) {
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true" aria-label={label}>
        <div className="af-lsh-skeleton" style={{ width: '70%' }} />
        <div className="af-lsh-skeleton" style={{ width: '58%' }} />
        <div className="af-lsh-skeleton" style={{ width: '46%' }} />
      </div>
      <p className="af-lsh-note">{hint}</p>
    </>
  )
}

function Failed({ message, retryLabel, onRetry }: { message: string; retryLabel: string; onRetry: () => void }) {
  return (
    <>
      <p className="af-lsh-note" data-tone="error" role="alert" style={{ marginTop: 0 }}>{message}</p>
      <div className="af-lsh-rivalry-actions">
        <button type="button" className="af-lsh-btn" onClick={onRetry}>{retryLabel}</button>
      </div>
    </>
  )
}

/** The payload when there is something to show, else null (unsupported league, or no games yet). */
function readyH2H(state: Loaded) {
  if (state.k !== 'ready' || !state.res.supported) return null
  const h2h = state.res.h2h
  return h2h && h2h.totalGames > 0 ? { h2h, viewerId: state.res.viewerSleeperUserId } : null
}

type Messages = typeof leagueRecordsMessages.en

function recordText(row: LeagueRecordRow, m: Messages): { detail: string; value: string } {
  switch (row.key) {
    case 'highestWeek':
    case 'lowestWeek':
      return { detail: m.weekOf(row.season, row.week), value: formatPoints(row.points) }
    case 'biggestBlowout':
    case 'closestGame':
      return { detail: m.overLoser(row.loser, m.weekOf(row.season, row.week)), value: m.marginValue(formatPoints(row.margin)) }
    case 'longestWinStreak':
    case 'longestLossStreak':
      return { detail: m.streakSpan(m.weekOf(row.fromSeason, row.fromWeek), m.weekOf(row.toSeason, row.toWeek), row.active), value: m.streakValue(row.length) }
    case 'mostSeasonPoints':
      return { detail: m.seasonWeeks(row.season, row.games), value: formatPoints(row.points) }
    case 'bestSeasonAvg':
      return { detail: m.seasonWeeks(row.season, row.games), value: formatPoints(row.avg) }
  }
}

/** Record Book › League Records: the all-time marks, from every saved game. */
export function LeagueRecords({ leagueId, preload }: { leagueId: string; preload?: LeagueH2HResponse }) {
  const m = useMessages(leagueRecordsMessages)
  const { hostRef, state, retry } = useLeagueH2H(leagueId, preload)
  const ready = useMemo(() => readyH2H(state), [state])
  const rows = useMemo(() => (ready ? buildLeagueRecordRows(ready.h2h) : []), [ready])

  return (
    <div className="af-lsh-card-body" ref={hostRef} data-testid="hub-league-records">
      {state.k === 'idle' || state.k === 'loading' ? (
        <Waiting label={m.loading} hint={m.loadingFirst} />
      ) : state.k === 'error' ? (
        <Failed message={m.failed} retryLabel={m.retry} onRetry={retry} />
      ) : !ready || rows.length === 0 ? (
        <p className="af-lsh-note" style={{ marginTop: 0 }}>{m.noGames}</p>
      ) : (
        <>
          <ul className="af-lsh-table af-lsh-recbook-list">
            {rows.map((row) => {
              const text = recordText(row, m)
              const mine = ready.viewerId != null && row.ownerId === ready.viewerId
              return (
                <li className="af-lsh-tr af-lsh-recbook" key={row.key} data-you={mine ? 'true' : undefined} data-record={row.key}>
                  <span className="af-lsh-recbook-what">
                    <small>{m.recordLabel(row.key)}</small>
                    <strong>{mine ? m.you(row.holder) : row.holder}</strong>
                    <small>{text.detail}</small>
                  </span>
                  <strong className="af-lsh-recbook-value">{text.value}</strong>
                </li>
              )
            })}
          </ul>
          <p className="af-lsh-note">
            {m.recordsSource(ready.h2h.totalGames, ready.h2h.seasons.length)}
            {ready.h2h.missing.length ? ` ${m.recordsMissing(ready.h2h.missing.length)}` : ''}
          </p>
        </>
      )}
    </div>
  )
}

function fileSafe(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'manager'
}

/** Record Book › Rivalries: any two managers, head to head, all-time. */
export function LeagueRivalries({ leagueId, preload }: { leagueId: string; preload?: LeagueH2HResponse }) {
  const m = useMessages(leagueRecordsMessages)
  const { hostRef, state, retry } = useLeagueH2H(leagueId, preload)
  const ready = useMemo(() => readyH2H(state), [state])
  const managers = useMemo(() => (ready ? rivalryManagers(ready.h2h) : []), [ready])
  const [picked, setPicked] = useState<{ aId: string; bId: string } | null>(null)
  const [share, setShare] = useState<'idle' | 'working' | 'shared' | 'downloaded' | 'failed'>('idle')

  const fallback = useMemo(() => (ready ? defaultRivalryPair(ready.h2h, ready.viewerId) : null), [ready])
  // A pick is kept only while both managers are still in the payload.
  const pair = picked && managers.some((x) => x.ownerId === picked.aId) && managers.some((x) => x.ownerId === picked.bId) ? picked : fallback
  const summary = ready && pair ? rivalrySummary(ready.h2h, pair.aId, pair.bId) : null

  const label = (ownerId: string, name: string) => (ready?.viewerId != null && ownerId === ready.viewerId ? m.you(name) : name)
  const choose = (next: { aId: string; bId: string }) => {
    setPicked(next)
    setShare('idle')
  }

  return (
    <div className="af-lsh-card-body" ref={hostRef} data-testid="hub-rivalries">
      {state.k === 'idle' || state.k === 'loading' ? (
        <Waiting label={m.loading} hint={m.loadingFirst} />
      ) : state.k === 'error' ? (
        <Failed message={m.failed} retryLabel={m.retry} onRetry={retry} />
      ) : !ready ? (
        <p className="af-lsh-note" style={{ marginTop: 0 }}>{m.noGames}</p>
      ) : !pair || !summary ? (
        <p className="af-lsh-note" style={{ marginTop: 0 }}>{m.needTwo}</p>
      ) : (
        <>
          <div className="af-lsh-rivalry-pick">
            {/* Each label wraps its picker, so neither needs an id (and this app does not call React's id hook directly). */}
            <label>
              {m.manager}
              <select
                value={pair.aId}
                // Picking the manager already on the other side swaps the two.
                onChange={(e) => choose({ aId: e.target.value, bId: e.target.value === pair.bId ? pair.aId : pair.bId })}
              >
                {managers.map((x) => <option key={x.ownerId} value={x.ownerId}>{label(x.ownerId, x.name)}</option>)}
              </select>
            </label>
            <label>
              {m.versus}
              <select value={pair.bId} onChange={(e) => choose({ aId: pair.aId, bId: e.target.value })}>
                {managers.filter((x) => x.ownerId !== pair.aId).map((x) => <option key={x.ownerId} value={x.ownerId}>{label(x.ownerId, x.name)}</option>)}
              </select>
            </label>
          </div>

          <p className="af-lsh-rivalry-answer" aria-live="polite" data-testid="hub-rivalry-answer">
            <strong>
              {summary.games === 0
                ? m.neverMet(summary.a.name, summary.b.name)
                : summary.wins > summary.losses
                  ? m.leads(summary.a.name, summary.b.name, formatHeadToHead(summary.wins, summary.losses, summary.ties))
                  : summary.wins < summary.losses
                    ? m.trails(summary.a.name, summary.b.name, formatHeadToHead(summary.wins, summary.losses, summary.ties))
                    : m.tied(summary.a.name, summary.b.name, formatHeadToHead(summary.wins, summary.losses, summary.ties))}
            </strong>
          </p>

          {summary.games > 0 ? (
            <>
              <ul className="af-lsh-table af-lsh-recbook-list">
                <li className="af-lsh-tr af-lsh-recbook" data-rivalry="games">
                  <span className="af-lsh-recbook-what"><strong>{m.rowGames}</strong></span>
                  <strong className="af-lsh-recbook-value">{summary.games}</strong>
                </li>
                <li className="af-lsh-tr af-lsh-recbook" data-rivalry="margin" data-stack="true">
                  <span className="af-lsh-recbook-what"><strong>{m.rowMargin}</strong></span>
                  <strong className="af-lsh-recbook-value" data-wrap="true">
                    {Math.abs(summary.avgMargin) < 0.05
                      ? m.marginEven
                      : m.marginFor(summary.avgMargin > 0 ? summary.a.name : summary.b.name, formatPoints(Math.abs(summary.avgMargin)))}
                  </strong>
                </li>
                {summary.closest ? (
                  <li className="af-lsh-tr af-lsh-recbook" data-rivalry="closest" data-stack="true">
                    <span className="af-lsh-recbook-what"><strong>{m.rowClosest}</strong></span>
                    <strong className="af-lsh-recbook-value" data-wrap="true">
                      {summary.closest.winner === 'tie'
                        ? m.closestTie(m.weekOf(summary.closest.season, summary.closest.week))
                        : m.closestWon(
                            m.weekOf(summary.closest.season, summary.closest.week),
                            summary.closest.winner === 'a' ? summary.a.name : summary.b.name,
                            formatPoints(summary.closest.margin),
                          )}
                    </strong>
                  </li>
                ) : null}
              </ul>
              <div className="af-lsh-rivalry-actions">
                <button
                  type="button"
                  className="af-lsh-btn"
                  data-variant="primary"
                  disabled={share === 'working'}
                  data-testid="hub-rivalry-share"
                  onClick={() => {
                    setShare('working')
                    void shareCardImage(
                      `/api/share/rivalry-card?leagueId=${encodeURIComponent(leagueId)}&a=${encodeURIComponent(summary.a.ownerId)}&b=${encodeURIComponent(summary.b.ownerId)}`,
                      `rivalry-${fileSafe(summary.a.name)}-vs-${fileSafe(summary.b.name)}.png`,
                      m.shareTitle(summary.a.name, summary.b.name),
                    ).then(setShare)
                  }}
                >
                  {share === 'working' ? m.sharing : m.share}
                </button>
                {share === 'shared' || share === 'downloaded' ? (
                  <span className="af-lsh-note" data-tone="ok" role="status" style={{ marginTop: 0 }}>{share === 'shared' ? m.shared : m.downloaded}</span>
                ) : share === 'failed' ? (
                  <span className="af-lsh-note" data-tone="error" role="alert" style={{ marginTop: 0 }}>{m.shareFailed}</span>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  )
}
