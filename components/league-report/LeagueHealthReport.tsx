'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import {
  leagueReportMessages,
  levelLabel,
  missingCopy,
  verdictLine,
  type LeagueReportMessages,
} from '@/lib/i18n/league-report-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { trackLandingCtaClick } from '@/lib/landing-analytics'
import { normalizeSleeperLeagueId } from '@/lib/league-report/leagueId'
import { rememberSavePress, savePath } from '@/lib/league-report/saveLink'
import { normalizeSleeperUsername } from '@/lib/sleeper-check/username'
// Type-only: erased at build, so the server-only module never reaches the browser.
import type { LeagueListResult, LeagueReport, ReportLeague } from '@/lib/league-report/report'
import { LevelMark, ReportFindings } from './ReportFindings'
import { ReportShell } from './ReportShell'

type LeagueList = Extract<LeagueListResult, { status: 'ok' }>
type Lang = 'en' | 'es'
type Failure = { message: string; title?: string; retry: boolean }
type Load<T> = { key: string; state: 'loading' } | { key: string; state: 'failed'; failure: Failure } | { key: string; state: 'ok'; value: T }

/**
 * `/league-health`: a Sleeper username, then a league, then its report. No account.
 *
 * The URL holds where they are (`?u=…&league=…`), so Back goes from a report to the list, a refresh
 * keeps the report, and a link opens the same one. Each step is read once and kept.
 */
export function LeagueHealthReport({ lang, signedIn }: { lang: Lang; signedIn: boolean }) {
  const m = messagesFor(leagueReportMessages, lang)
  const params = useSearchParams()
  const username = normalizeSleeperUsername(params?.get('u')) ?? ''
  const leagueId = username ? normalizeSleeperLeagueId(params?.get('league')) : null
  const cameFromHome = params?.get('from') === 'home'

  const [list, setList] = useState<Load<LeagueList> | null>(null)
  const [report, setReport] = useState<Load<LeagueReport> | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** What was typed into a form, here or on the homepage, as opposed to opened from a link. */
  const typed = useRef<{ username: string; renderedAt?: number; website?: string } | null>(null)
  const reports = useRef(new Map<string, LeagueReport>())
  const openedOnlyLeague = useRef<string | null>(null)

  const go = (next: { u?: string; league?: string }, how: 'push' | 'replace' = 'push') => {
    const query = new URLSearchParams()
    if (next.u) query.set('u', next.u)
    if (next.league) query.set('league', next.league)
    if (lang === 'es') query.set('lang', 'es')
    const url = query.size > 0 ? `/league-health?${query}` : '/league-health'
    window.history[how === 'push' ? 'pushState' : 'replaceState'](null, '', url)
    if (how === 'push') window.scrollTo?.(0, 0)
  }

  useEffect(() => {
    if (!cameFromHome || !username) return
    typed.current = { username }
    go({ u: username, league: leagueId ?? undefined }, 'replace')
    // Once, for the form they arrived from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!username) {
      setList(null)
      return
    }
    const key = username.toLowerCase()
    const request = new AbortController()
    setList({ key, state: 'loading' })
    const form = typed.current?.username === username ? typed.current : null
    void post<LeagueList>('/api/league-health/leagues', request.signal, {
      username,
      ...(form ? { typed: true, website: form.website ?? '' } : {}),
      ...(form?.renderedAt ? { form_rendered_at: form.renderedAt } : {}),
    }).then((res) => {
      if (request.signal.aborted) return
      typed.current = null
      if (!res.ok) {
        setList({ key, state: 'failed', failure: listFailure(res.error, username, m) })
        return
      }
      setList({ key, state: 'ok', value: res.body })
      // One league is not a choice. Replacing the address keeps Back out of a loop.
      const only = res.body.leagues.length === 1 ? res.body.leagues[0]!.leagueId : null
      if (only && !leagueId && openedOnlyLeague.current !== key) {
        openedOnlyLeague.current = key
        go({ u: username, league: only }, 'replace')
      }
    })
    return () => request.abort()
    // `leagueId` is read, not watched: picking a league must not read the list again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, attempt, m])

  useEffect(() => {
    if (!leagueId) {
      setReport(null)
      return
    }
    const seen = reports.current.get(leagueId)
    if (seen) {
      setReport({ key: leagueId, state: 'ok', value: seen })
      return
    }
    const request = new AbortController()
    setReport({ key: leagueId, state: 'loading' })
    void post<{ report: LeagueReport }>('/api/league-health/report', request.signal, { leagueId }).then((res) => {
      if (request.signal.aborted) return
      if (!res.ok) {
        setReport({ key: leagueId, state: 'failed', failure: reportFailure(res.error, res.leagueName, m) })
        return
      }
      reports.current.set(leagueId, res.body.report)
      setReport({ key: leagueId, state: 'ok', value: res.body.report })
    })
    return () => request.abort()
  }, [leagueId, attempt, m])

  const retry = () => setAttempt((n) => n + 1)
  const submit = (raw: string, form: { renderedAt: number; website: string }) => {
    const clean = normalizeSleeperUsername(raw)
    if (!clean) return false
    typed.current = { username: clean, ...form }
    openedOnlyLeague.current = null
    if (clean === username) retry()
    else go({ u: clean })
    return true
  }

  const leagues = list?.state === 'ok' ? list.value : null
  const picked = leagues?.leagues.find((l) => l.leagueId === leagueId) ?? null

  let body: ReactNode
  if (leagueId) {
    // An effect sets `report` one render after the address changes; until then this league is loading.
    const load = report?.key === leagueId ? report : null
    const back =
      leagues && leagues.leagues.length > 1 ? (
        <BackButton onClick={() => go({ u: username })}>{m.backToLeagues}</BackButton>
      ) : (
        <BackButton onClick={() => go({})}>{m.tryAnother}</BackButton>
      )
    if (load?.state === 'ok') {
      body = <Report report={load.value} league={picked} username={leagues?.username ?? username} back={back} m={m} lang={lang} signedIn={signedIn} />
    } else if (load?.state === 'failed') {
      body = <FailedStep failure={load.failure} back={back} retry={retry} m={m} />
    } else {
      body = <LoadingReport name={picked?.name ?? null} back={back} m={m} />
    }
  } else if (leagues && leagues.leagues.length > 0) {
    body = <PickLeague list={leagues} m={m} onPick={(id) => go({ u: username, league: id })} onReset={() => go({})} />
  } else {
    body = (
      <UsernameStep
        // A new address (Back, a link) fills the box with that username.
        key={username}
        initial={username}
        loading={Boolean(username) && list?.state !== 'failed' && !leagues}
        failure={
          list?.state === 'failed'
            ? list.failure
            : leagues
              ? { title: m.noLeaguesTitle, message: m.noLeagues(leagues.username, leagues.season), retry: false }
              : null
        }
        onSubmit={submit}
        m={m}
      />
    )
  }

  return (
    <ReportShell lang={lang} signedIn={signedIn} m={m}>
      {body}
    </ReportShell>
  )
}

// ── Steps ──────────────────────────────────────────────────────────────────

function UsernameStep({
  initial,
  loading,
  failure,
  onSubmit,
  m,
}: {
  initial: string
  loading: boolean
  failure: Failure | null
  onSubmit: (raw: string, form: { renderedAt: number; website: string }) => boolean
  m: LeagueReportMessages
}) {
  const [value, setValue] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  const [website, setWebsite] = useState('')
  const renderedAt = useRef(Date.now())
  const shown = invalid ? { message: m.badUsername } : failure

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setInvalid(!onSubmit(value, { renderedAt: renderedAt.current, website }))
  }

  return (
    <section className="af-lr-start">
      <p className="af-lr-kicker">{m.kicker}</p>
      <h1 className="af-lr-title">{m.title}</h1>
      <p className="af-lr-lead">{m.lead}</p>
      <form className="af-lr-form" onSubmit={submit} noValidate>
        <label className="af-lr-form-label" htmlFor="league-report-username">
          {m.usernameLabel}
        </label>
        <input
          id="league-report-username"
          name="u"
          className="af-lr-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={m.usernamePlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={41}
          enterKeyHint="go"
          aria-invalid={shown ? true : undefined}
          aria-describedby={shown ? 'league-report-problem' : undefined}
        />
        {/* Hidden from people, tempting to bots. */}
        <input className="af-lr-hidden" tabIndex={-1} autoComplete="off" aria-hidden name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
        <button type="submit" className="af-btn af-lr-primary" disabled={loading}>
          {loading ? m.submitting : m.submit}
        </button>
      </form>
      {shown ? (
        <div className="af-lr-problem" id="league-report-problem" role="alert">
          {'title' in shown && shown.title ? <strong>{shown.title}</strong> : null}
          <p>{shown.message}</p>
        </div>
      ) : null}
      <p className="af-lr-note" role="status">
        {loading ? m.loadingLeagues(initial) : m.scope}
      </p>
    </section>
  )
}

function PickLeague({
  list,
  onPick,
  onReset,
  m,
}: {
  list: LeagueList
  onPick: (leagueId: string) => void
  onReset: () => void
  m: LeagueReportMessages
}) {
  const run = list.leagues.filter((l) => l.runs === true)
  const rest = list.leagues.filter((l) => l.runs !== true)
  const formatName = { dynasty: m.dynasty, keeper: m.keeper, redraft: m.redraft }
  const row = (l: ReportLeague) => (
    <li key={l.leagueId}>
      <button type="button" className="af-lr-league" onClick={() => onPick(l.leagueId)}>
        <span>
          <strong>{l.name}</strong>
          <small>{[l.teams ? m.teams(l.teams) : null, l.format ? formatName[l.format] : null, l.season].filter(Boolean).join(' · ')}</small>
        </span>
        <span aria-hidden className="af-lr-chevron">
          ›
        </span>
      </button>
    </li>
  )

  return (
    <section>
      <BackButton onClick={onReset}>{m.tryAnother}</BackButton>
      <StepTitle>{m.pickTitle}</StepTitle>
      <p className="af-lr-lead">{m.pickLead(list.username)}</p>
      {run.length > 0 ? (
        <>
          <h2 className="af-lr-group">{m.youRun}</h2>
          <ul className="af-lr-leagues">{run.map(row)}</ul>
        </>
      ) : null}
      {rest.length > 0 ? (
        <>
          <h2 className="af-lr-group">{run.length > 0 ? m.otherLeagues : m.allLeagues}</h2>
          <ul className="af-lr-leagues">{rest.map(row)}</ul>
        </>
      ) : null}
      {list.leaguesNotShown > 0 ? <p className="af-lr-note">{m.moreLeagues(list.leaguesNotShown)}</p> : null}
    </section>
  )
}

function LoadingReport({ name, back, m }: { name: string | null; back: ReactNode; m: LeagueReportMessages }) {
  return (
    <section aria-busy="true">
      {back}
      <StepTitle>{m.loadingReport(name ?? m.yourLeague)}</StepTitle>
      <p className="af-lr-lead" role="status">
        {m.loadingReportNote}
      </p>
      <ul className="af-lr-findings" aria-hidden>
        {[0, 1, 2].map((i) => (
          <li key={i} className="af-lr-finding af-lr-skeleton" />
        ))}
      </ul>
    </section>
  )
}

function FailedStep({ failure, back, retry, m }: { failure: Failure; back: ReactNode; retry: () => void; m: LeagueReportMessages }) {
  return (
    <section>
      {back}
      <StepTitle>{failure.title ?? m.reportFor}</StepTitle>
      <div className="af-lr-problem" role="alert">
        <p>{failure.message}</p>
      </div>
      {failure.retry ? (
        <button type="button" className="af-btn af-lr-primary" onClick={retry}>
          {m.retry}
        </button>
      ) : null}
    </section>
  )
}

function Report({
  report,
  league,
  username,
  back,
  m,
  lang,
  signedIn,
}: {
  report: LeagueReport
  league: ReportLeague | null
  username: string
  back: ReactNode
  m: LeagueReportMessages
  lang: Lang
  signedIn: boolean
}) {
  const save = (then: 'league' | 'alerts') => {
    const path = savePath({ username, leagueId: report.leagueId, then, runs: league?.runs === true }, lang)
    return signedIn ? path : signupUrlWithIntent(path)
  }
  const onSave = (then: 'league' | 'alerts', label: string) => () => {
    rememberSavePress(report.leagueId)
    trackLandingCtaClick({
      cta_label: label,
      cta_destination: '/league-health/save',
      cta_type: then === 'alerts' ? 'secondary' : 'primary',
      source: 'league-health-report',
    })
  }

  // Best ball sets its own lineups, so there is nothing to be alerted about.
  const setsLineups = !report.missing.some((item) => item.reason === 'best_ball')

  return (
    <article className="af-lr-report" data-testid="league-report">
      <div className="af-lr-report-main">
        {back}
        <p className="af-lr-kicker">{m.reportFor}</p>
        <StepTitle>{report.leagueName}</StepTitle>
        <p className="af-lr-meta">
          {m.teams(report.teams)} · {m.readSeason(report.season, report.weeks.from, report.weeks.to)}
        </p>
        {report.fromLastSeason ? <p className="af-lr-note">{m.lastSeasonNote(report.season)}</p> : null}

        <div className="af-lr-verdict" data-level={report.level} data-testid="league-report-verdict">
          <LevelMark level={report.level} />
          <p>
            <strong>{levelLabel(m, report.level)}</strong>
            <span>{verdictLine(m, report.level)}</span>
          </p>
        </div>

        {report.findings.length > 0 ? (
          <>
            <h2 className="af-lr-group">{m.findingsTitle}</h2>
            <ReportFindings findings={report.findings} m={m} lang={lang} />
          </>
        ) : null}

        {report.missing.length > 0 ? (
          <>
            <h2 className="af-lr-group">{m.notChecked}</h2>
            <ul className="af-lr-missing">
              {report.missing.map((item) => {
                const copy = missingCopy(item, lang)
                return (
                  <li key={item.key}>
                    <strong>{copy.check}.</strong> {copy.reason}
                  </li>
                )
              })}
            </ul>
          </>
        ) : null}
        <p className="af-lr-note">{m.basis}</p>
      </div>

      <aside className="af-lr-save" aria-labelledby="league-report-save">
        <h2 id="league-report-save">{m.saveTitle}</h2>
        <p>{signedIn ? m.saveBodySignedIn(username) : m.saveBody(username)}</p>
        <a className="af-btn af-lr-primary" href={save('league')} onClick={onSave('league', 'Save this report')} data-testid="league-report-save">
          {signedIn ? m.saveCtaSignedIn : m.saveCta}
        </a>
        {setsLineups ? (
          <a className="af-btn af-btn--ghost af-lr-secondary" href={save('alerts')} onClick={onSave('alerts', 'Turn on lineup alerts')} data-testid="league-report-alerts">
            {m.alertsCta}
          </a>
        ) : null}
      </aside>
    </article>
  )
}

// ── Parts ──────────────────────────────────────────────────────────────────

/** Each step's heading takes the focus when it appears, so a screen reader hears where it is now. */
function StepTitle({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return (
    <h1 className="af-lr-title af-lr-title--step" ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}

function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="af-lr-back" onClick={onClick}>
      <span aria-hidden>←</span> {children}
    </button>
  )
}

// ── Requests ───────────────────────────────────────────────────────────────

type Posted<T> = { ok: true; body: T } | { ok: false; error: string; leagueName?: string }

async function post<T>(url: string, signal: AbortSignal, body: Record<string, unknown>): Promise<Posted<T>> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; leagueName?: string } | null
    if (res.ok && data?.ok) return { ok: true, body: data as T }
    return { ok: false, error: data?.error ?? 'FAILED', leagueName: data?.leagueName }
  } catch {
    return { ok: false, error: 'OFFLINE' }
  }
}

/** Failures either step can have, in the reader's words. */
function sharedFailure(error: string, m: LeagueReportMessages): Failure {
  if (error === 'COOLDOWN') return { message: m.limited, retry: true }
  if (error === 'SLEEPER_UNAVAILABLE' || error === 'BUSY') return { message: m.unavailable, retry: true }
  if (error === 'OFFLINE') return { message: m.offline, retry: true }
  return { message: m.failed, retry: true }
}

function listFailure(error: string, username: string, m: LeagueReportMessages): Failure {
  if (error === 'NOT_FOUND') return { message: m.notFound(username), retry: false }
  if (error === 'INVALID_USERNAME') return { message: m.badUsername, retry: false }
  return sharedFailure(error, m)
}

function reportFailure(error: string, leagueName: string | undefined, m: LeagueReportMessages): Failure {
  const name = leagueName ?? m.yourLeague
  if (error === 'NOT_FOUND' || error === 'INVALID_LEAGUE') return { message: m.reportGone, retry: false }
  if (error === 'NO_SEASON') return { title: m.noSeasonTitle, message: m.noSeason(name), retry: false }
  if (error === 'NOT_NFL') return { message: m.notNfl(name), retry: false }
  return sharedFailure(error, m)
}
