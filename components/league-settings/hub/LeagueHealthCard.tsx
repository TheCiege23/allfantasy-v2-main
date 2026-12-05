'use client'

import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
 * A CLOSED DOOR since 2026-12-04 (Phase 3 of docs/simplify/PLAN.md, the owner's approved mockup): the hub leads with
 * "N managers need you" (hub/ManagersNeedYou, which took this card's manager list, the format alerts and the
 * between-seasons poll), and the score, its trend and the bars open from here on request.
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

export function LeagueHealthCard({ leagueId, imported = false, resync = null }: Props) {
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
  const trend = scored ? healthSparkline([...(scored.history ?? []), scored.score], 240, 44) : null
  const change = scored?.change ?? null
  return (
    <section className="af-lsh-card af-lsh-health" aria-labelledby="af-lsh-health-title" id="af-lsh-health" data-testid="hub-league-health" data-tone={tone} data-fold="true">
      <details className="af-lsh-fold" data-testid="league-settings-fold-health">
      <summary className="af-lsh-card-head">
        <div>
          <h2 id="af-lsh-health-title">{t('League health')}</h2>
          <p>{t('See the details: the score, its trend and why')}</p>
        </div>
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

      </details>
    </section>
  )
}
