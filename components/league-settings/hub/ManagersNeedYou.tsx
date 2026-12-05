'use client'

import { useContext, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { managerMessage, managerStep, managerStepLabel } from '@/lib/league-health/managerSteps'
import type { CommishHealthSummary, CommishReturnPoll } from '@/lib/league-media/redraftDeck'
import { readHealthSummary } from './hubHealthFetch'
import { HubWeekContext } from './hubWeekContext'

/**
 * "N managers need you" (2026-12-04, Phase 3 of docs/simplify/PLAN.md, the owner's approved mockup): the first thing
 * on the Commissioner Hub. Each manager the health read flags gets one next step (nudge, warn, find a replacement)
 * and a message to copy into league chat as it stands. The score, its trend and the bars sit behind the League health
 * door below (hub/LeagueHealthCard); this list used to be the bottom of that card.
 *
 * Only the first card's "Copy message" is the bright button: one main action on the screen. Between seasons nobody is
 * flagged, and what to get ready shows instead: teams without a manager, and "Who is back next season?".
 */

type Props = {
  leagueId: string
  imported?: boolean
  /** Switch the league page to a tab (`league_chat`). */
  onOpenTab?: (tab: string) => void
  /** Open a settings editor by panel id (`commissioner-tools:edit-lineups`, `members`). */
  onOpenSettings?: (panel: string) => void
}

export function ManagersNeedYou({ leagueId, imported = false, onOpenTab, onOpenSettings }: Props) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const report = useContext(HubWeekContext)
  const [summary, setSummary] = useState<CommishHealthSummary | null | undefined>(undefined)
  const [nudged, setNudged] = useState<Set<string>>(() => new Set())
  const [nudgeBusy, setNudgeBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void readHealthSummary(leagueId).then((v) => {
      if (live) setSummary(v)
    })
    return () => {
      live = false
    }
  }, [leagueId])

  const offseason = summary?.phase === 'not_in_season'
  const managers = offseason || !summary ? [] : summary.managers.slice(0, 6)
  const alerts = summary?.alerts ?? []
  useEffect(() => {
    if (summary === undefined) return
    report?.({ managers: managers.length, alerts: alerts.length, offseason })
    // `managers` and `alerts` are derived from `summary`; their lengths are what the headline reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, managers.length, alerts.length, offseason, report])

  const alertRows = alerts.length ? (
    <div className="af-lsh-list" data-testid="hub-health-alerts">
      {alerts.map((al) => (
        <div className="af-lsh-row af-lsh-health-check" key={al.id} data-status="todo" data-testid={`hub-health-alert-${al.id}`}>
          <span className="af-lsh-health-mark" aria-hidden>!</span>
          <span className="af-lsh-row-copy">
            <span>{t(al.text)}</span>
            <span>{t(al.detail)}</span>
          </span>
          {al.href ? (
            <a className="af-lsh-btn" href={al.href}>
              {t('Fix it')}
            </a>
          ) : null}
        </div>
      ))}
    </div>
  ) : null

  const nudgeState = (m: { rosterId: string; nudge?: 'available' | 'sent' | 'unavailable' }) => (nudged.has(m.rosterId) ? 'sent' : m.nudge)

  const nudge = async (rosterId: string) => {
    setNudgeBusy(rosterId)
    setNote(null)
    try {
      const res = await fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/health-summary`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterIds: [rosterId] }),
      })
      const body = (await res.json().catch(() => ({}))) as { sent?: number; error?: string }
      if (!res.ok) {
        setNote({ tone: 'error', text: body.error || t('That nudge did not send. Try again.') })
        return
      }
      setNudged((prev) => new Set([...prev, rosterId]))
      setNote({ tone: 'ok', text: (body.sent ?? 0) > 0 ? t('Nudged 1 manager. They got a notification.') : t('Already nudged today.') })
    } catch {
      setNote({ tone: 'error', text: t('That nudge did not send. Try again.') })
    } finally {
      setNudgeBusy(null)
    }
  }

  const copy = async (rosterId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(rosterId)
      setNote(null)
    } catch {
      setNote({ tone: 'error', text: t('Copy did not work here. Press and hold the message to copy it.') })
    }
  }

  if (summary === undefined) return <div className="af-lsh-skeleton" style={{ height: 96, margin: '0 18px 12px' }} data-testid="hub-week-loading" />

  if (offseason) {
    return (
      <div className="af-lsh-list" data-testid="hub-week-offseason">
        {alertRows}
        {(summary?.openTeams ?? 0) > 0 ? (
          <div className="af-lsh-row af-lsh-health-mgr" data-testid="hub-health-open-teams">
            <span className="af-lsh-row-copy">
              <span>{summary?.openTeams === 1 ? t('1 team still needs a manager') : `${summary?.openTeams} ${t('teams still need a manager')}`}</span>
              <span>{t('Fill them before next season so nobody drafts against an empty team.')}</span>
            </span>
            {onOpenSettings ? (
              <span className="af-lsh-health-actions">
                <button type="button" className="af-lsh-btn" data-size="sm" data-variant="primary" onClick={() => onOpenSettings('members')} data-testid="hub-health-fill-teams">
                  {t('Manage members')}
                </button>
              </span>
            ) : null}
          </div>
        ) : null}
        {imported ? null : <ReturnPollRow leagueId={leagueId} poll={summary?.returnPoll ?? null} onOpenTab={onOpenTab} primary={(summary?.openTeams ?? 0) === 0} />}
      </div>
    )
  }

  if (!summary || !summary.managersRead) {
    return (
      <>
        {alertRows}
        <p className="af-lsh-empty" data-testid="hub-week-unread">{t('Manager activity could not be read for this league yet.')}</p>
      </>
    )
  }
  if (managers.length === 0) return alertRows

  return (
    <div className="af-lsh-mgrs" data-testid="hub-week-managers">
      {alertRows}
      {managers.map((m, i) => {
        const step = managerStep(m)
        const message = managerMessage(m, language)
        const state = nudgeState(m)
        return (
          <article className="af-lsh-mgr" key={m.rosterId} data-step={step} data-testid="hub-week-manager" aria-label={m.name}>
            <div className="af-lsh-mgr-who">
              <span className="af-lsh-mgr-av" aria-hidden>{m.initials}</span>
              <span className="af-lsh-mgr-name">
                <strong>{m.name}</strong>
                <span>{m.issues.map((x) => t(x)).join(' · ')}</span>
              </span>
              <span className="af-lsh-mgr-step" data-step={step} data-testid="hub-week-step">{managerStepLabel(step, language)}</span>
            </div>
            <p className="af-lsh-mgr-msg" data-testid="hub-week-message">{message}</p>
            <div className="af-lsh-mgr-actions">
              <button
                type="button"
                className="af-lsh-btn"
                data-variant={i === 0 ? 'primary' : undefined}
                onClick={() => void copy(m.rosterId, message)}
                data-testid="hub-week-copy"
              >
                {copied === m.rosterId ? t('Copied') : t('Copy message')}
              </button>
              {!imported && m.emptyStarters > 0 && onOpenSettings ? (
                <button type="button" className="af-lsh-btn" onClick={() => onOpenSettings('commissioner-tools:edit-lineups')} data-testid="hub-health-fix-lineup">
                  {t('Set their lineup')}
                </button>
              ) : null}
              {state === 'available' ? (
                <button type="button" className="af-lsh-btn" disabled={nudgeBusy !== null} onClick={() => void nudge(m.rosterId)} data-testid="hub-health-nudge">
                  {nudgeBusy === m.rosterId ? t('Nudging…') : t('Send a nudge')}
                </button>
              ) : state === 'sent' ? (
                <span className="af-lsh-health-meta" data-testid="hub-health-nudged">{t('Nudged today')}</span>
              ) : onOpenTab ? (
                <button type="button" className="af-lsh-btn" onClick={() => onOpenTab('league_chat')} data-testid="hub-health-message">
                  {t('Open league chat')}
                </button>
              ) : null}
            </div>
          </article>
        )
      })}
      {note ? (
        <p className="af-lsh-note" data-tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'} data-testid="hub-health-nudge-note">
          {note.text}
        </p>
      ) : null}
    </div>
  )
}

/**
 * "Back next season?" (2026-12-02): between seasons the meter cannot score activity, and what a commissioner needs is
 * who is coming back. One tap posts a poll to league chat (lib/league-health/returnPoll); the tally shows here.
 * AllFantasy-run leagues only — an imported league's chat is on its host.
 */
export function ReturnPollRow({
  leagueId,
  poll: initial,
  onOpenTab,
  primary = true,
}: {
  leagueId: string
  poll: CommishReturnPoll | null
  onOpenTab?: (tab: string) => void
  /** The bright button, unless another row above it already has the main action. */
  primary?: boolean
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [poll, setPoll] = useState<CommishReturnPoll | null>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ask = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/health-summary`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnPoll: 'start' }),
      })
      const body = (await res.json().catch(() => ({}))) as { poll?: CommishReturnPoll | null; error?: string }
      if (!res.ok) {
        setError(body.error || t('The poll did not post. Try again.'))
        return
      }
      setPoll(body.poll ?? null)
    } catch {
      setError(t('The poll did not post. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="hub-health-return-poll">
      <div className="af-lsh-row af-lsh-health-mgr">
        <span className="af-lsh-row-copy">
          <span>{t('Who is back next season?')}</span>
          {poll ? (
            <span data-testid="hub-health-return-tally">
              {`${poll.back} ${t('back')} · ${poll.maybe} ${t('not sure')} · ${poll.out} ${t('out')}`}
              {poll.waiting > 0 ? ` · ${poll.waiting} ${t(poll.waiting === 1 ? 'has not answered' : 'have not answered')}` : ''}
              {poll.open ? '' : ` · ${t('poll closed')}`}
            </span>
          ) : (
            <span>{t('Ask in league chat. Every manager answers with one tap, and the count shows here.')}</span>
          )}
        </span>
        <span className="af-lsh-health-actions">
          {poll && poll.open ? (
            onOpenTab ? (
              <button type="button" className="af-lsh-btn" onClick={() => onOpenTab('league_chat')} data-testid="hub-health-return-open">
                {t('See the poll')}
              </button>
            ) : null
          ) : (
            <button type="button" className="af-lsh-btn" data-variant={primary ? 'primary' : undefined} disabled={busy} onClick={() => void ask()} data-testid="hub-health-return-ask">
              {busy ? t('Posting…') : poll ? t('Ask again') : t('Ask the league')}
            </button>
          )}
        </span>
      </div>
      {error ? <p className="af-lsh-note" data-tone="error" role="alert">{error}</p> : null}
    </div>
  )
}
