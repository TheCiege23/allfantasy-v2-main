'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { healthSparkline } from '@/lib/league-health/healthMeter'
import {
  HEALTH_RING_RADIUS,
  healthRingDash,
  healthStatusLabel,
  healthSubScoreBars,
  healthTone,
  type CommishHealthSource,
  type CommishHealthSummary,
  type CommishReturnPoll,
} from '@/lib/league-media/redraftDeck'
import { readHealthSummary } from './hubHealthFetch'

/**
 * League health on the Commissioner Hub (2026-12-02) — ONE meter for every league, AllFantasy or imported, every
 * format. Before this the hub's panel drew only for a native REDRAFT league (it was the Decide tab's redraft
 * panel, styled for the redraft workspace), so Guillotine, dynasty, best ball and keeper commissioners had none,
 * and imported leagues got a different, Sleeper-only flag list or nothing.
 *
 * Same reads, same score as the Decide tab's RedraftCommishHealth, so the two cannot disagree:
 *   /api/commissioner/leagues/:id/health-summary   score, sub-scores, managers to check, `source`
 *
 * This week's jobs moved to the hub's "Needs you" card (hub/WeeklyJobs, 2026-12-02), so there is one to-do list;
 * this card only measures the league.
 *
 * Every problem has somewhere to go: a manager with empty starters gets "Set their lineup" (the hub's own lineup
 * editor, `commissioner-tools:edit-lineups`) and every manager gets "Message" (League chat). On an imported league
 * the score says how old its sync is.
 */

type Props = {
  leagueId: string
  /** Imported league: no lineup editor here (its lineups are set on the host). */
  imported?: boolean
  /** Switch the league page to a tab (`league_chat`). */
  onOpenTab?: (tab: string) => void
  /** Open a settings editor by panel id (`commissioner-tools:edit-lineups`). */
  onOpenSettings?: (panel: string) => void
  /** Imported league: re-sync it from its host now, then re-score (POST /api/leagues/import/resync). */
  resync?: { provider: string; sourceId: string } | null
}

const PLATFORM_LABEL: Record<string, string> = {
  sleeper: 'Sleeper',
  espn: 'ESPN',
  yahoo: 'Yahoo',
  fantrax: 'Fantrax',
  mfl: 'MFL',
  myfantasyleague: 'MFL',
  fleaflicker: 'Fleaflicker',
}

/** "2 hours ago" / "3 days ago" — how old an imported league's numbers are. */
export function syncAge(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) return null
  const ms = now.getTime() - Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const mins = Math.max(0, Math.round(ms / 60_000))
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} minutes ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  return `${Math.round(hours / 24)} days ago`
}

/** The line under the meter that says what it was read from. */
export function healthSourceLine(source: CommishHealthSource | undefined, now: Date = new Date()): string | null {
  if (!source) return null
  if (source.kind === 'native') return 'Read from this league’s rosters, lineups and moves.'
  const host = PLATFORM_LABEL[source.platform.toLowerCase()] ?? (source.platform || 'the host')
  const age = syncAge(source.syncedAt, now)
  return age ? `Based on your last ${host} sync, ${age}.` : `Based on what we have synced from ${host}.`
}

export function LeagueHealthCard({ leagueId, imported = false, onOpenTab, onOpenSettings, resync = null }: Props) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [summary, setSummary] = useState<CommishHealthSummary | null | undefined>(undefined)
  /** Bumped after a re-sync so the meter reads again. */
  const [reloads, setReloads] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const refresh = async () => {
    if (!resync) return
    setRefreshing(true)
    setRefreshNote(null)
    try {
      const res = await fetch('/api/leagues/import/resync', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: resync.provider, sourceId: resync.sourceId }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setRefreshNote({ tone: 'error', text: body.error || 'The refresh did not finish. Try again in a minute.' })
        return
      }
      setRefreshNote({ tone: 'ok', text: 'Refreshed. The score is read from the new sync.' })
      setReloads((n) => n + 1)
    } catch {
      setRefreshNote({ tone: 'error', text: 'The refresh did not finish. Try again in a minute.' })
    } finally {
      setRefreshing(false)
    }
  }
  /** The bar whose "why" is open. */
  const [openBar, setOpenBar] = useState<string | null>(null)
  /** Rosters nudged from this card since it loaded (the server's own `nudge: 'sent'` covers earlier ones). */
  const [nudged, setNudged] = useState<Set<string>>(() => new Set())
  const [nudgeBusy, setNudgeBusy] = useState<string | null>(null)
  const [nudgeNote, setNudgeNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    let live = true
    void readHealthSummary(leagueId).then((v) => {
      if (live) setSummary(v)
    })
    return () => {
      live = false
    }
  }, [leagueId, reloads])

  const score = summary?.score ?? null
  const scored = score && score.available ? score : null
  const tone = scored ? healthTone(scored.score) : 'none'
  const bars = scored ? healthSubScoreBars(scored.sub) : []
  const sourceLine = [healthSourceLine(summary?.source), summary?.format === 'guillotine' ? 'Chopped teams are not counted.' : null]
    .filter(Boolean)
    .join(' ')
  const offseason = summary?.phase === 'not_in_season'
  const trend = scored ? healthSparkline([...(scored.history ?? []), scored.score], 240, 44) : null
  const change = scored?.change ?? null
  const nudgeState = (m: { rosterId: string; nudge?: 'available' | 'sent' | 'unavailable' }) =>
    nudged.has(m.rosterId) ? 'sent' : m.nudge
  const nudgeable = (summary?.managers ?? []).slice(0, 6).filter((m) => nudgeState(m) === 'available')

  const nudge = async (rosterIds: string[], key: string) => {
    setNudgeBusy(key)
    setNudgeNote(null)
    try {
      const res = await fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/health-summary`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterIds }),
      })
      const body = (await res.json().catch(() => ({}))) as { sent?: number; alreadyNudged?: number; error?: string }
      if (!res.ok) {
        setNudgeNote({ tone: 'error', text: body.error || t('That nudge did not send. Try again.') })
        return
      }
      setNudged((prev) => new Set([...prev, ...rosterIds]))
      const sent = body.sent ?? 0
      setNudgeNote({
        tone: 'ok',
        text: sent > 0 ? (sent === 1 ? t('Nudged 1 manager. They got a notification.') : `${t('Nudged')} ${sent} ${t('managers. They got a notification.')}`) : t('Already nudged today.'),
      })
    } catch {
      setNudgeNote({ tone: 'error', text: t('That nudge did not send. Try again.') })
    } finally {
      setNudgeBusy(null)
    }
  }

  return (
    <section className="af-lsh-card af-lsh-health" aria-labelledby="af-lsh-health-title" id="af-lsh-health" data-testid="hub-league-health" data-tone={tone}>
      <div className="af-lsh-card-head">
        <div>
          <h2 id="af-lsh-health-title">{t('League health')}</h2>
          <p>{t('How active and fair the league is, and who to check on.')}</p>
        </div>
      </div>
      <div className="af-lsh-card-body af-lsh-health-body">
        {summary === undefined ? (
          <div className="af-lsh-skeleton" style={{ height: 120 }} />
        ) : (
          <>
          <div className="af-lsh-health-score" data-testid="hub-health-score">
            <svg className="af-lsh-health-ring" width="120" height="120" viewBox="0 0 150 150" role="img" aria-label={scored ? `Health score ${Math.round(scored.score)} out of 100` : 'Health score not available'}>
              <circle className="af-lsh-health-track" cx="75" cy="75" r={HEALTH_RING_RADIUS} fill="none" strokeWidth="14" />
              {scored ? (
                <circle
                  className="af-lsh-health-value"
                  cx="75"
                  cy="75"
                  r={HEALTH_RING_RADIUS}
                  fill="none"
                  strokeWidth="14"
                  strokeLinecap="round"
                  strokeDasharray={healthRingDash(scored.score)}
                  transform="rotate(-90 75 75)"
                />
              ) : null}
              <text className="af-lsh-health-num" x="75" y="84" textAnchor="middle">{scored ? Math.round(scored.score) : '—'}</text>
              <text className="af-lsh-health-of" x="75" y="108" textAnchor="middle">/ 100</text>
            </svg>
            <div className="af-lsh-health-words">
              <strong data-testid="hub-health-status">{scored ? t(healthStatusLabel(scored.status)) : t('Not scored yet')}</strong>
              <span>
                {scored
                  ? [scored.activeManagers != null && scored.totalManagers ? `${scored.activeManagers} of ${scored.totalManagers} managers active.` : null, scored.summary || null]
                      .filter(Boolean)
                      .join(' ')
                  : score && !score.available
                    ? score.reason
                    : t('The health score could not be read right now.')}
              </span>
              {sourceLine ? <small data-testid="hub-health-source">{t(sourceLine)}</small> : null}
              {/* An imported league's numbers are only as fresh as its last sync (2026-12-02): bring it current here. */}
              {imported && resync ? (
                <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" disabled={refreshing} onClick={() => void refresh()} data-testid="hub-health-refresh">
                  {refreshing ? t('Refreshing…') : `${t('Refresh from')} ${PLATFORM_LABEL[resync.provider.toLowerCase()] ?? resync.provider}`}
                </button>
              ) : null}
              {refreshNote ? <small role={refreshNote.tone === 'error' ? 'alert' : 'status'} data-testid="hub-health-refresh-note">{t(refreshNote.text)}</small> : null}
            </div>
          </div>
            {scored && (trend || change) ? (
              <div className="af-lsh-health-trend" data-testid="hub-health-trend">
                {change && change.change !== 0 ? (
                  <span className="af-lsh-health-change" data-dir={change.change > 0 ? 'up' : 'down'} data-testid="hub-health-change">
                    {change.change > 0 ? '↑' : '↓'}
                    {Math.abs(change.change)} {change.days <= 9 ? t('since last week') : `${t('in')} ${change.days} ${t('days')}`}
                  </span>
                ) : change ? (
                  <span className="af-lsh-health-change" data-dir="flat" data-testid="hub-health-change">{t('No change since last week')}</span>
                ) : null}
                {trend ? (
                  <svg width="240" height="44" viewBox="0 0 240 44" role="img" aria-label={`${t('Health trend from')} ${trend.first} ${t('to')} ${trend.latest}`}>
                    <polyline className="af-lsh-health-trendline" points={trend.points} fill="none" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
                    <circle className="af-lsh-health-trenddot" cx={trend.last.x} cy={trend.last.y} r="4" />
                  </svg>
                ) : null}
              </div>
            ) : scored ? (
              <small className="af-lsh-health-firstweek" data-testid="hub-health-trend-soon">{t('The trend line starts next week.')}</small>
            ) : null}
          </>
        )}

        {bars.length ? (
          <ul className="af-lsh-health-bars" aria-label={t('Sub-scores')} data-testid="hub-health-bars">
            {bars.map((b) => {
              const facts = scored?.why?.[b.key] ?? []
              const open = openBar === b.key
              return (
                <li key={b.key} data-open={open || undefined}>
                  <button
                    type="button"
                    className="af-lsh-health-bar-btn"
                    aria-expanded={facts.length ? open : undefined}
                    disabled={!facts.length}
                    onClick={() => setOpenBar(open ? null : b.key)}
                    data-testid={`hub-health-why-${b.key}`}
                  >
                    <span className="af-lsh-health-bar-head">
                      <span>{t(b.label)}{facts.length ? <ChevronDown size={14} aria-hidden className="af-lsh-health-chev" /> : null}</span>
                      <b>{b.value}</b>
                    </span>
                    <span className="af-lsh-health-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={b.value} aria-label={b.label}>
                      <span style={{ width: `${b.value}%` }} />
                    </span>
                  </button>
                  {open && facts.length ? (
                    <ul className="af-lsh-health-facts" data-testid={`hub-health-facts-${b.key}`}>
                      {facts.map((f) => (
                        <li key={f.text} data-tone={f.tone}>{f.text}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>

      {summary?.alerts?.length ? (
        <div className="af-lsh-health-section" data-testid="hub-health-alerts">
          <h3>{t('Needs attention')}</h3>
          <div className="af-lsh-list">
            {summary.alerts.map((a) => (
              <div className="af-lsh-row af-lsh-health-check" key={a.id} data-status="todo" data-testid={`hub-health-alert-${a.id}`}>
                <span className="af-lsh-health-mark" aria-hidden>!</span>
                <span className="af-lsh-row-copy">
                  <span>{t(a.text)}</span>
                  <span>{t(a.detail)}</span>
                </span>
                {a.href ? (
                  <a className="af-lsh-btn" data-size="sm" href={a.href} aria-label={`${t('Open')}: ${a.text}`}>
                    <ArrowRight size={15} aria-hidden />
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="af-lsh-health-section" data-testid="hub-health-managers">
        <div className="af-lsh-health-section-head">
          <h3>{t('Managers to check on')}</h3>
          {!offseason && nudgeable.length >= 2 ? (
            <button
              type="button"
              className="af-lsh-btn"
              data-size="sm"
              disabled={nudgeBusy !== null}
              onClick={() => void nudge(nudgeable.map((m) => m.rosterId), 'all')}
              data-testid="hub-health-nudge-all"
            >
              {nudgeBusy === 'all' ? t('Nudging…') : `${t('Nudge all')} (${nudgeable.length})`}
            </button>
          ) : null}
        </div>
        {summary === undefined ? (
          <div className="af-lsh-skeleton" />
        ) : offseason ? (
          <>
            <p className="af-lsh-empty" data-testid="hub-health-offseason">
              {t('Between seasons nobody is flagged for a quiet roster. Get the league ready for next season instead.')}
            </p>
            {(summary.openTeams ?? 0) > 0 ? (
              <div className="af-lsh-list">
                <div className="af-lsh-row af-lsh-health-mgr" data-testid="hub-health-open-teams">
                  <span className="af-lsh-row-copy">
                    <span>{summary.openTeams === 1 ? t('1 team still needs a manager') : `${summary.openTeams} ${t('teams still need a manager')}`}</span>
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
              </div>
            ) : null}
            {imported ? null : <ReturnPollRow leagueId={leagueId} poll={summary?.returnPoll ?? null} onOpenTab={onOpenTab} />}
          </>
        ) : !summary || !summary.managersRead ? (
          <p className="af-lsh-empty">{t('Manager activity could not be read for this league yet.')}</p>
        ) : summary.managers.length === 0 ? (
          <p className="af-lsh-empty">{t('Nobody needs a check-in. Every claimed team has been active.')}</p>
        ) : (
          <div className="af-lsh-list">
            {summary.managers.slice(0, 6).map((m) => (
              <div className="af-lsh-row af-lsh-health-mgr" key={m.rosterId} data-status={m.status} data-testid="hub-health-manager">
                <span className="af-lsh-row-copy">
                  <span>{m.name}</span>
                  <span>{m.issues.join(' · ')}</span>
                </span>
                <span className="af-lsh-health-actions">
                  {!imported && (m.emptyStarters ?? 0) > 0 && onOpenSettings ? (
                    <button type="button" className="af-lsh-btn" data-size="sm" data-variant="primary" onClick={() => onOpenSettings('commissioner-tools:edit-lineups')} data-testid="hub-health-fix-lineup">
                      {t('Set their lineup')}
                    </button>
                  ) : null}
                  {nudgeState(m) === 'available' ? (
                    <button
                      type="button"
                      className="af-lsh-btn"
                      data-size="sm"
                      disabled={nudgeBusy !== null}
                      onClick={() => void nudge([m.rosterId], m.rosterId)}
                      data-testid="hub-health-nudge"
                    >
                      {nudgeBusy === m.rosterId ? t('Nudging…') : t('Nudge')}
                    </button>
                  ) : nudgeState(m) === 'sent' ? (
                    <span className="af-lsh-health-meta" data-testid="hub-health-nudged">{t('Nudged today')}</span>
                  ) : onOpenTab ? (
                    <button type="button" className="af-lsh-btn" data-size="sm" onClick={() => onOpenTab('league_chat')} data-testid="hub-health-message">
                      {t('Message')}
                    </button>
                  ) : null}
                </span>
              </div>
            ))}
            {nudgeNote ? (
              <p className="af-lsh-empty" role="status" data-testid="hub-health-nudge-note" style={{ color: nudgeNote.tone === 'error' ? '#fca5a5' : undefined }}>
                {nudgeNote.text}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * "Back next season?" (2026-12-02): between seasons the meter cannot score activity, and what a commissioner needs is
 * who is coming back. One tap posts a poll to league chat (lib/league-health/returnPoll); the tally shows here.
 * AllFantasy-run leagues only — an imported league's chat is on its host.
 */
function ReturnPollRow({ leagueId, poll: initial, onOpenTab }: { leagueId: string; poll: CommishReturnPoll | null; onOpenTab?: (tab: string) => void }) {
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
    <div className="af-lsh-list" data-testid="hub-health-return-poll">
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
              <button type="button" className="af-lsh-btn" data-size="sm" onClick={() => onOpenTab('league_chat')} data-testid="hub-health-return-open">
                {t('See the poll')}
              </button>
            ) : null
          ) : (
            <button type="button" className="af-lsh-btn" data-size="sm" data-variant="primary" disabled={busy} onClick={() => void ask()} data-testid="hub-health-return-ask">
              {busy ? t('Posting…') : poll ? t('Ask again') : t('Ask the league')}
            </button>
          )}
        </span>
      </div>
      {error ? <p className="af-lsh-note" data-tone="error" role="alert">{error}</p> : null}
    </div>
  )
}
