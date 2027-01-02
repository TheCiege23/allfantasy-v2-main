'use client'

import { Studio } from '@/components/chimmy/assist/Studio'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { hubCopy } from '@/lib/core-app/commissionerHubCopy'
import { WARN_MAX_CHARS, healthSparkline } from '@/lib/league-health/healthMeter'
import {
  HEALTH_RING_RADIUS,
  healthRingDash,
  healthStatusLabel,
  healthSubScoreBars,
  healthTone,
  managerStep,
  warnMessage,
  type CommishHealthSource,
  type CommishManagerCard,
  type CommishHealthSummary,
  type CommishReturnPoll,
} from '@/lib/league-media/redraftDeck'
import { readHealthSummary } from './hubHealthFetch'
import './league-settings-hub.css'

/**
 * League health on the Commissioner Hub (2026-12-02) — ONE meter for every league, AllFantasy or imported, every
 * format. Before this the hub's panel drew only for a native REDRAFT league (it was the Decide tab's redraft
 * panel, styled for the redraft workspace), so Guillotine, dynasty, best ball and keeper commissioners had none,
 * and imported leagues got a different, Sleeper-only flag list or nothing.
 *
 * Same reads, same score as the Decide tab's RedraftCommishHealth, so the two cannot disagree:
 *   /api/commissioner/leagues/:id/health-summary   score, sub-scores, managers to check, `source`
 *
 * This week's jobs moved to the hub's to-do list (lib/core-app/commissioner/tasks, 2026-12-02), so there is one to-do list;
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
  /**
   * Off the league page (the /core Commissioner Hub, 2026-12-05): no editors to open in place, so "Set their lineup",
   * "Find a replacement" and "Manage members" link to the league's Settings hub instead.
   */
  linkToSettings?: boolean
  /** The league's name, for the warning the commissioner starts from. */
  leagueName?: string | null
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

export function LeagueHealthCard({ leagueId, imported = false, onOpenTab, onOpenSettings, linkToSettings = false, leagueName = null, resync = null }: Props) {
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
  /** Rosters warned from this card since it loaded (the server's own `warned` covers earlier ones). */
  const [warnedNow, setWarnedNow] = useState<Set<string>>(() => new Set())
  const [nudgeBusy, setNudgeBusy] = useState<string | null>(null)
  const [nudgeNote, setNudgeNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  /** The manager whose warning is being written. */
  const [warning, setWarning] = useState<string | null>(null)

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
    .flatMap((line) => (line ? [t(line)] : []))
    .join(' ')
  const offseason = summary?.phase === 'not_in_season'
  /** Off season, but before the league's first season: it is waiting for its first draft, not for "next season". */
  const firstSeason = offseason && summary?.firstSeason === true
  const trend = scored ? healthSparkline([...(scored.history ?? []), scored.score], 240, 44) : null
  const change = scored?.change ?? null

  // Somewhere to fix a lineup or replace a manager: the Settings hub's own editors, or a link to them from /core.
  const canFixLineup = !imported && Boolean(onOpenSettings || linkToSettings)
  const canReplace = canFixLineup
  const live = (m: CommishManagerCard): CommishManagerCard => ({
    ...m,
    nudge: nudged.has(m.rosterId) ? 'sent' : m.nudge,
    warned: m.warned || warnedNow.has(m.rosterId),
  })
  const managers = (summary?.managers ?? []).slice(0, 6).map(live)
  const stepOf = (m: CommishManagerCard) => managerStep(m, { canReplace })
  const needCount = offseason || !summary?.managersRead ? 0 : managers.length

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
        text: sent > 0 ? (sent === 1 ? t('Nudged 1 manager. They got a notification.') : t(`Nudged ${sent} managers. They got a notification.`)) : t('Already nudged today.'),
      })
    } catch {
      setNudgeNote({ tone: 'error', text: t('That nudge did not send. Try again.') })
    } finally {
      setNudgeBusy(null)
    }
  }

  const sendWarning = async (m: CommishManagerCard, message: string) => {
    setNudgeBusy(`warn:${m.rosterId}`)
    setNudgeNote(null)
    try {
      const res = await fetch(`/api/commissioner/leagues/${encodeURIComponent(leagueId)}/health-summary`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterIds: [m.rosterId], warn: message }),
      })
      const body = (await res.json().catch(() => ({}))) as { sent?: boolean; alreadyWarned?: boolean; error?: string }
      if (!res.ok) {
        setNudgeNote({ tone: 'error', text: body.error || t('That message did not send. Try again.') })
        return
      }
      setWarnedNow((prev) => new Set([...prev, m.rosterId]))
      setWarning(null)
      setNudgeNote({ tone: 'ok', text: body.alreadyWarned ? t('Already warned this week.') : `${t('Sent to')} ${m.name}.` })
    } catch {
      setNudgeNote({ tone: 'error', text: t('That message did not send. Try again.') })
    } finally {
      setNudgeBusy(null)
    }
  }

  const openSettings = (panel: string) => onOpenSettings?.(panel)
  /** A Settings-hub editor: a button on the league page, a link from /core. */
  const SettingsAction = ({ panel, variant, testId, children }: { panel: string; variant?: 'primary' | 'ghost'; testId: string; children: ReactNode }) =>
    onOpenSettings ? (
      <button type="button" className="af-lsh-btn" data-size="sm" data-variant={variant} onClick={() => openSettings(panel)} data-testid={testId}>
        {children}
      </button>
    ) : linkToSettings ? (
      <a className="af-lsh-btn" data-size="sm" data-variant={variant} href={`/league/${encodeURIComponent(leagueId)}?view=settings&settingsPanel=${encodeURIComponent(panel)}`} data-testid={testId}>
        {children}
      </a>
    ) : null

  return (
    <section className="af-lsh-card af-lsh-health" aria-labelledby="af-lsh-health-title" id="af-lsh-health" data-testid="hub-league-health" data-tone={tone}>
      <div className="af-lsh-card-head">
        <div>
          <h2 id="af-lsh-health-title">{t('League health')}</h2>
          <p>{t('Who needs you, and the one step that helps.')}</p>
        </div>
      </div>

      {/*
        "N managers need you" FIRST (2026-12-05, simplify plan Phase 3): each manager with the one step that helps,
        Nudge → Warn → Find a replacement, and only the strongest step filled. The score, trend and bars are behind
        "See the details": they say how the league is doing, the list says what to do about it.
      */}
      <div className="af-lsh-health-section" data-testid="hub-health-managers">
        <div className="af-lsh-health-section-head">
          <h3 className="af-lsh-health-headline" data-testid="hub-health-headline">
            {summary === undefined || offseason || !summary?.managersRead
              ? t('Managers to check on')
              : needCount === 0
                // Below it the card may still ask for the commissioner (a tied chop), so "nobody" is only said of managers.
                ? t(summary.alerts?.length ? 'No managers to check on' : 'Nobody needs you right now')
                : needCount === 1
                  ? t('1 manager needs you')
                  : `${needCount} ${t('managers need you')}`}
          </h3>
          {/*
            No "Nudge all" (owner's call, 2026-12-05): beside each manager's own step it was a second main button
            on the card (simplify rule 2). Each manager keeps their own Nudge.
          */}
        </div>
        {summary === undefined ? (
          <div className="af-lsh-skeleton" />
        ) : offseason ? (
          <>
            <p className="af-lsh-empty" data-testid="hub-health-offseason">
              {firstSeason
                ? t('Before the first season nobody is flagged for a quiet roster. Get the league ready for the draft instead.')
                : t('Between seasons nobody is flagged for a quiet roster. Get the league ready for next season instead.')}
            </p>
            {(summary.openTeams ?? 0) > 0 ? (
              <div className="af-lsh-list">
                <div className="af-lsh-row af-lsh-health-mgr" data-testid="hub-health-open-teams">
                  <span className="af-lsh-row-copy">
                    <span>{summary.openTeams === 1 ? t('1 team still needs a manager') : `${summary.openTeams} ${t('teams still need a manager')}`}</span>
                    <span>
                      {firstSeason
                        ? t('Fill them before the draft so nobody drafts against an empty team.')
                        : t('Fill them before next season so nobody drafts against an empty team.')}
                    </span>
                  </span>
                  <span className="af-lsh-health-actions">
                    <SettingsAction panel="invite" variant="primary" testId="hub-health-fill-teams">
                      {t('Invite managers')}
                    </SettingsAction>
                  </span>
                </div>
              </div>
            ) : null}
            {/* Before the first season nobody has played yet, so there is nobody to ask back. */}
            {imported || firstSeason ? null : <ReturnPollRow leagueId={leagueId} poll={summary?.returnPoll ?? null} onOpenTab={onOpenTab} />}
          </>
        ) : !summary || !summary.managersRead ? (
          <p className="af-lsh-empty">{t('Manager activity could not be read for this league yet.')}</p>
        ) : managers.length === 0 ? (
          <p className="af-lsh-empty">{t('Nobody needs a check-in. Every claimed team has been active.')}</p>
        ) : (
          <div className="af-lsh-list">
            {managers.map((m) => {
              const step = stepOf(m)
              const lineupFix = canFixLineup && m.emptyStarters > 0
              return (
                <div className="af-lsh-row af-lsh-health-mgr" key={m.rosterId} data-status={m.status} data-step={step} data-testid="hub-health-manager">
                  <span className="af-lsh-row-copy">
                    <span>{m.name}</span>
                    <span>{m.issues.map(t).join(' · ')}</span>
                  </span>
                  <span className="af-lsh-health-actions">
                    {lineupFix ? (
                      <SettingsAction panel="commissioner-tools:edit-lineups" variant="ghost" testId="hub-health-fix-lineup">
                        {t('Set their lineup')}
                      </SettingsAction>
                    ) : null}
                    {step === 'replace' ? (
                      <SettingsAction panel="members" variant="primary" testId="hub-health-replace">
                        {t('Find a replacement')}
                      </SettingsAction>
                    ) : step === 'warn' ? (
                      <button
                        type="button"
                        className="af-lsh-btn"
                        data-size="sm"
                        data-variant="ghost"
                        aria-expanded={warning === m.rosterId}
                        onClick={() => setWarning(warning === m.rosterId ? null : m.rosterId)}
                        data-testid="hub-health-warn"
                      >
                        {t('Warn')}
                      </button>
                    ) : step === 'nudge' && m.nudge === 'available' ? (
                      <button
                        type="button"
                        className="af-lsh-btn"
                        data-size="sm"
                        data-variant="ghost"
                        disabled={nudgeBusy !== null}
                        onClick={() => void nudge([m.rosterId], m.rosterId)}
                        data-testid="hub-health-nudge"
                      >
                        {nudgeBusy === m.rosterId ? t('Nudging…') : t('Nudge')}
                      </button>
                    ) : step === 'message' && onOpenTab ? (
                      <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={() => onOpenTab('league_chat')} data-testid="hub-health-message">
                        {t('Message')}
                      </button>
                    ) : null}
                    {m.warned ? (
                      <span className="af-lsh-health-meta" data-testid="hub-health-warned">{t('Warned this week')}</span>
                    ) : m.nudge === 'sent' ? (
                      <span className="af-lsh-health-meta" data-testid="hub-health-nudged">{t('Nudged today')}</span>
                    ) : null}
                  </span>
                  {warning === m.rosterId ? (
                    <WarnComposer
                      manager={m}
                      leagueName={leagueName}
                      busy={nudgeBusy === `warn:${m.rosterId}`}
                      onSend={(text) => void sendWarning(m, text)}
                      lineupAction={
                        lineupFix ? (
                          <SettingsAction panel="commissioner-tools:edit-lineups" variant="ghost" testId="hub-health-warn-lineup">
                            {t('Set their lineup instead')}
                          </SettingsAction>
                        ) : null
                      }
                    />
                  ) : null}
                </div>
              )
            })}
            {nudgeNote ? (
              <p className="af-lsh-empty" role="status" data-testid="hub-health-nudge-note" style={{ color: nudgeNote.tone === 'error' ? 'var(--lsh-bad)' : undefined }}>
                {nudgeNote.text}
              </p>
            ) : null}
          </div>
        )}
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
                  <a className="af-lsh-btn" data-size="sm" href={a.href} aria-label={`${t('Open')}: ${t(a.text)}`}>
                    <ArrowRight size={15} aria-hidden />
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <details className="af-lsh-health-details" data-testid="hub-health-details">
        <summary>
          <span>{t('See the details')}</span>
          <small>{t('score, trend, charts')}</small>
          <ChevronDown size={16} aria-hidden className="af-lsh-health-chev" />
        </summary>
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
                      ? [scored.activeManagers != null && scored.totalManagers ? t(`${scored.activeManagers} of ${scored.totalManagers} managers active.`) : null, hubCopy(scored.summary, language) || null]
                          .filter(Boolean)
                          .join(' ')
                      : score && !score.available
                        ? t(score.reason)
                        : t('The health score could not be read right now.')}
                  </span>
                  {sourceLine ? <small data-testid="hub-health-source">{sourceLine}</small> : null}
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
                      {Math.abs(change.change)} {change.days <= 9 ? t('since last week') : t(`in ${change.days} days`)}
                    </span>
                  ) : change ? (
                    <span className="af-lsh-health-change" data-dir="flat" data-testid="hub-health-change">{t('No change since last week')}</span>
                  ) : null}
                  {trend ? (
                    <svg width="240" height="44" viewBox="0 0 240 44" role="img" aria-label={t(`Health trend from ${trend.first} to ${trend.latest}`)}>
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

          {scored && <Studio key={leagueId + ':' + scored.score} initial="health" language={language}
            seed={[t('League health') + ' ' + Math.round(scored.score), ...bars.map(b => t(b.label) + ' ' + b.value)].join('\n')} />}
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
                      <span className="af-lsh-health-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={b.value} aria-label={t(b.label)}>
                        <span style={{ width: `${b.value}%` }} />
                      </span>
                    </button>
                    {open && facts.length ? (
                      <ul className="af-lsh-health-facts" data-testid={`hub-health-facts-${b.key}`}>
                        {facts.map((f) => (
                          <li key={f.text} data-tone={f.tone}>{t(f.text)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      </details>
    </section>
  )
}

/**
 * "Warn" (2026-12-05): the commissioner's message to one manager, ready to edit. Send it as a notification, or copy
 * it to send another way. When the real problem is empty starters, setting the lineup is offered instead.
 */
function WarnComposer({
  manager,
  leagueName,
  busy,
  onSend,
  lineupAction,
}: {
  manager: CommishManagerCard
  leagueName: string | null
  busy: boolean
  onSend: (text: string) => void
  lineupAction: ReactNode
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [text, setText] = useState(() => warnMessage(manager, leagueName, language))
  const [copied, setCopied] = useState(false)
  const id = `af-lsh-warn-${manager.rosterId}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="af-lsh-health-warn" data-testid="hub-health-warn-composer">
      <label htmlFor={id}>{`${t('Message to')} ${manager.name}`}</label>
      <textarea id={id} value={text} maxLength={WARN_MAX_CHARS} rows={4} onChange={(e) => setText(e.target.value)} data-testid="hub-health-warn-text" />
      <div className="af-lsh-health-warn-actions">
        <button type="button" className="af-lsh-btn" data-variant="primary" disabled={busy || !text.trim()} onClick={() => onSend(text)} data-testid="hub-health-warn-send">
          {busy ? t('Sending…') : `${t('Send to')} ${manager.name}`}
        </button>
        <button type="button" className="af-lsh-btn" data-variant="ghost" onClick={() => void copy()} data-testid="hub-health-warn-copy">
          {copied ? t('Copied') : t('Copy the message')}
        </button>
        {lineupAction}
      </div>
    </div>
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
