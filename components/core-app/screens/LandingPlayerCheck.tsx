'use client'

import { getIntlLocale } from '@/lib/i18n/constants'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { LandingPlayerCheckCopy } from '@/lib/i18n/landing-copy'
import type { GuestPlayerStatus } from '@/lib/landing/guestPlayerStatus'
import { rankGuestSuggestions, type GuestSuggestion } from '@/lib/landing/rankGuestSuggestions'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { sendFrontDoorEvent } from '@/lib/analytics/sendFrontDoorEvent'

/**
 * The hero's guest player check: "Who’s playing tonight?" answered before any signup.
 *
 * Type a name → suggestions from the public `/api/players/search` → pick one → the latest word on
 * him from `/api/players/status`. The answer is free; "which of MY leagues is he in, and who do I
 * start instead" is what an account adds, so the result ends with that one button.
 *
 * Works without JavaScript as a plain link to the signup (the form's `action`), so a crawler or a
 * no-JS reader still reaches the next step.
 */
type Suggestion = GuestSuggestion

const DEBOUNCE_MS = 250
/**
 * Ask for more rows than we show. The API sorts by NAME, so with only 6 a covered player can sort below
 * five college players and never arrive at all; `rankGuestSuggestions` then picks the 6 worth showing.
 */
const SEARCH_POOL = 25

type SearchOutcome = { kind: 'rows'; rows: Suggestion[] } | { kind: 'limited' } | { kind: 'failed' }

/** One search, with its failure said rather than turned into an empty list ("no player by that name"). */
async function searchPlayers(term: string, coveredSports: readonly string[], sport: string): Promise<SearchOutcome> {
  const params = new URLSearchParams({ q: term, limit: String(SEARCH_POOL) })
  if (sport) params.set('sport', sport)

  try {
    const res = await fetch(`/api/players/search?${params}`)
    if (res.status === 429) return { kind: 'limited' }
    if (!res.ok) return { kind: 'failed' }
    const rows = (await res.json()) as Suggestion[]
    return { kind: 'rows', rows: Array.isArray(rows) ? rankGuestSuggestions(rows, term, coveredSports) : [] }
  } catch {
    return { kind: 'failed' }
  }
}

export function LandingPlayerCheck({
  copy,
  sports,
  signupHref,
  signedInHref,
  signedIn,
  lang,
  coveredSports,
}: {
  copy: LandingPlayerCheckCopy
  sports?: readonly { code: string; label: string }[]
  signupHref: string
  signedInHref: string
  signedIn: boolean
  lang: string
  /** Sports with an injury source (`injuryCoverageFor`, server-only); their players are listed first. */
  coveredSports: readonly string[]
}) {
  const [q, setQ] = useState('')
  const [sport, setSport] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  /*
   * The text `suggestions` were found FOR. Check used to take `suggestions[0]` whatever it belonged to,
   * so Enter inside the 250ms wait, or before the search came back, checked the PREVIOUS text's top
   * player and wrote his name over what was typed — a confident wrong answer. Now Check uses the list
   * only when it matches the box, and otherwise searches the box first.
   */
  const [suggestionsFor, setSuggestionsFor] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  /*
   * What the list says when it has no players to show: 'searching' while a search for the box is out,
   * 'empty' when it came back with nobody. Without these the list simply did not appear, so a slow search
   * and a name with no match looked the same — like nothing happened (UX audit, 2026-12-04).
   */
  const [listState, setListState] = useState<'idle' | 'searching' | 'empty'>('idle')
  const formRef = useRef<HTMLFormElement>(null)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<GuestPlayerStatus | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const searchSeq = useRef(0)
  const statusSeq = useRef(0)
  /*
   * Picking a player writes his name into the box. Without this, that write re-ran the search and
   * reopened the list ON TOP of his answer — caught on a phone screenshot, where the list covered it.
   */
  const pickedName = useRef<string | null>(null)

  useEffect(() => {
    const term = q.trim()
    if (pickedName.current !== null && q === pickedName.current) return
    pickedName.current = null
    if (term.length < 2) {
      setSuggestions([])
      setSuggestionsFor(null)
      setListState('idle')
      return
    }
    // Only a new query or focus may reopen the popup. A late response
    // must respect Escape, blur and outside taps during the debounce.
    setOpen(true)
    const seq = ++searchSeq.current
    const t = window.setTimeout(async () => {
      if (seq !== searchSeq.current) return
      setListState('searching')
      const found = await searchPlayers(term, coveredSports, sport)
      if (seq !== searchSeq.current) return
      if (found.kind === 'limited') {
        setListState('idle')
        return setMessage(copy.tooMany)
      }
      // A failed suggestion fetch stays quiet here (they are still typing); Check searches again and says so.
      if (found.kind === 'failed') return setListState('idle')
      setSuggestions(found.rows)
      setSuggestionsFor(term)
      setListState(found.rows.length === 0 ? 'empty' : 'idle')
      setActive(-1)
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [q, copy.tooMany, coveredSports, sport])

  function dismissSuggestions() {
    setOpen(false)
    setActive(-1)
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (formRef.current && e.target instanceof Node && formRef.current.contains(e.target)) return
      dismissSuggestions()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function resetLookup() {
    searchSeq.current += 1
    statusSeq.current += 1
    pickedName.current = null
    setSuggestions([])
    setSuggestionsFor(null)
    setListState('idle')
    setActive(-1)
    setOpen(false)
    setLoading(false)
    setResult(null)
    setMessage(null)
  }

  function selectSport(nextSport: string) {
    if (nextSport === sport) return
    resetLookup()
    setSport(nextSport)
  }

  /** Counts a stranger's finished search: its sport and how it ended, never the words or the player. */
  function searched(result: 'answered' | 'no_match' | 'failed', inSport = sport) {
    if (signedIn) return
    sendFrontDoorEvent({ event: ACQUISITION.PLAYER_SEARCHED, meta: { page: 'landing', result, ...(inSport ? { sport: inSport } : {}) } })
  }

  async function check(player: Suggestion | undefined) {
    const seq = ++statusSeq.current
    setOpen(false)
    setListState('idle')
    setMessage(null)
    if (!player) {
      setResult(null)
      setMessage(q.trim().length >= 2 ? copy.noMatch : null)
      if (q.trim().length >= 2) searched('no_match')
      return
    }
    // Any search still in flight must not land after the pick and reopen the list either.
    searchSeq.current += 1
    pickedName.current = player.name
    setQ(player.name)
    setResult(null)
    setLoading(true)
    try {
      // The answer names a time ("tonight at 7:30 PM"), so it is asked for in the visitor's own zone and language.
      const asked = new URLSearchParams({ id: player.id, lang, tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '' })
      const res = await fetch(`/api/players/status?${asked}`)
      if (seq !== statusSeq.current) return
      if (!res.ok) searched('failed', player.sport)
      if (res.status === 429) {
        setMessage(copy.tooMany)
      } else if (!res.ok) {
        setMessage(copy.error)
      } else {
        const data = (await res.json()) as GuestPlayerStatus
        if (seq === statusSeq.current) {
          setResult(data)
          searched('answered', player.sport)
        }
      }
    } catch {
      if (seq === statusSeq.current) {
        setMessage(copy.error)
        searched('failed', player.sport)
      }
    } finally {
      if (seq === statusSeq.current) setLoading(false)
    }
  }

  async function submit() {
    const term = q.trim()
    // The list on screen is for what is in the box: the highlighted row, else the top one.
    if (suggestionsFor !== null && suggestionsFor === term) {
      return check(suggestions[active >= 0 ? active : 0])
    }
    if (term.length < 2) return check(undefined)
    // The list is for older text, or has not arrived: search what is typed NOW, then answer for that.
    const seq = ++searchSeq.current
    setOpen(false)
    setMessage(null)
    setLoading(true)
    const found = await searchPlayers(term, coveredSports, sport)
    if (seq !== searchSeq.current) return
    setLoading(false)
    if (found.kind !== 'rows') searched('failed')
    if (found.kind === 'limited') {
      setResult(null)
      return setMessage(copy.tooMany)
    }
    if (found.kind === 'failed') {
      setResult(null)
      return setMessage(copy.error)
    }
    setSuggestions(found.rows)
    setSuggestionsFor(term)
    setActive(-1)
    return check(found.rows[0])
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    void submit()
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') return dismissSuggestions()
    if (!open || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(suggestions.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    }
  }

  const listId = 'af-lp-check-list'
  const inputId = 'af-lp-check-input'
  // Rows first; with none, the list still opens to say it is looking, or that nobody matched.
  const statusRow = suggestions.length === 0 && listState !== 'idle' ? listState : null
  const listOpen = open && (suggestions.length > 0 || statusRow !== null)
  const status = result?.status
  const tone = status?.kind === 'questionable' ? 'warn' : status?.kind === 'none' || status?.kind === 'unknown' ? 'good' : 'bad'
  // No answer to tag: the sport has no injury feed, or the report has namesakes we cannot tell apart.
  const untagged = status?.kind === 'unknown' || status?.kind === 'unclear'
  const label =
    status?.kind === 'out' ? copy.out : status?.kind === 'ir' ? copy.ir : status?.kind === 'questionable' ? copy.questionable : copy.none
  const reported =
    status?.reportedAt != null
      ? copy.reported.replace(
          '{time}',
          new Intl.DateTimeFormat(getIntlLocale(lang), { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(status.reportedAt)),
        )
      : null

  return (
    <div className="af-lp-check">
      {/* A visible label: the placeholder used to be the only name the box had, and it goes once you type. */}
      <label htmlFor={inputId} className="af-lp-check-label" data-testid="landing-player-check-label">
        {copy.placeholder}
        {signedIn ? null : ` ${copy.noAccount}`}
      </label>
      {sports?.length ? (
        <ul className="af-lp-sports-chips" aria-label={copy.filterLabel}>
          {[{ code: '', label: copy.allSports }, ...sports].map(({ code, label }) => (
            <li key={code} data-sport={code || undefined}>
              <button type="button" aria-pressed={sport === code} onClick={() => selectSport(code)}>
                {label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {/* No-JS fallback: a GET form drops any query string in `action`, so the ad tag rides as fields. */}
      <form ref={formRef} className="af-lp-check-form" onSubmit={onSubmit} action="/signup" method="get" role="search">
        <input type="hidden" name="from" value="alerts" />
        {/* `callbackUrl`, the name AuthV4 reads — `next` was ignored and sent new accounts to /core. */}
        <input type="hidden" name="callbackUrl" value="/core/players" />
        <input
          id={inputId}
          className="af-lp-check-input"
          value={q}
          onChange={(e) => {
            resetLookup()
            setQ(e.target.value)
          }}
          onKeyDown={onKeyDown}
          onBlur={dismissSuggestions}
          onFocus={() => (suggestions.length > 0 || listState !== 'idle') && setOpen(true)}
          autoComplete="off"
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-activedescendant={listOpen && active >= 0 ? `${listId}-${active}` : undefined}
          data-testid="landing-player-check-input"
        />
        <button type="submit" className="af-btn af-btn--ghost af-lp-check-btn" disabled={loading} data-testid="landing-player-check-submit">
          {loading ? copy.searching : copy.button}
        </button>
        {listOpen ? (
          <ul id={listId} role="listbox" className="af-lp-check-list" aria-busy={statusRow === 'searching' ? true : undefined}>
            {statusRow ? (
              <li
                role="option"
                aria-disabled="true"
                aria-selected={false}
                className="af-lp-check-option af-lp-check-option--status"
                data-testid={statusRow === 'searching' ? 'landing-player-check-searching' : 'landing-player-check-empty'}
              >
                {statusRow === 'searching' ? copy.searching : copy.noMatch}
              </li>
            ) : null}
            {suggestions.map((s, i) => (
              <li
                key={s.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="af-lp-check-option"
                data-active={i === active ? 'true' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  void check(s)
                }}
              >
                <strong>{s.name}</strong>
                <span>{[s.position, s.team, s.sport].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </form>

      {message ? (
        <p className="af-lp-check-message" role="status">
          {message}
        </p>
      ) : null}

      {result && status ? (
        <div className="af-lp-check-result" role="status" data-testid="landing-player-check-result">
          <div className="af-lp-check-row">
            <span className="af-lp-check-who">
              <strong>{result.player.name}</strong>
              <span>{[result.player.position, result.player.team, result.player.sport].filter(Boolean).join(' · ')}</span>
            </span>
            {result.answer || untagged ? null : (
              <span className="af-lp-card-tag" data-tone={tone}>
                {label}
              </span>
            )}
          </div>
          {result.answer ? (
            <>
              <p className="af-lp-check-verdict" data-tone={result.answer.tone} data-testid="landing-player-check-verdict">
                {result.answer.verdict}
              </p>
              {result.answer.lines.map((line) => (
                <p key={line} className="af-lp-check-detail">
                  {line}
                </p>
              ))}
            </>
          ) : (
          <p className="af-lp-check-detail">
            {status.kind === 'unknown'
              ? copy.unknown.replace('{sport}', result.player.sport)
              : status.kind === 'unclear'
                ? copy.unclear.replace('{name}', result.player.name)
                : status.kind === 'none'
                  ? copy.noneBody
                  : [status.designation && status.designation.toUpperCase() !== label ? status.designation : null, status.detail, reported]
                      .filter(Boolean)
                      .join(' · ')}
          </p>
          )}
          <div className="af-lp-check-gate">
            <strong>{copy.gate}</strong>
            <Link
              href={signedIn ? signedInHref : signupHref}
              className="af-btn af-lp-check-gate-btn"
              data-testid="landing-player-check-gate"
            >
              {signedIn ? copy.gateCtaSignedIn : copy.gateCta}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}
