'use client'

import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, CircleAlert, Clock3, Shirt } from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { useMessages } from '@/components/i18n/useMessages'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { openTeamMessages } from '@/lib/orphan-marketplace/openTeamMessages'
import { OPEN_TEAM_FORMATS, openTeamHref, type OpenTeamSummary, type PublicOpenTeam } from '@/lib/orphan-marketplace/publicOpenTeam'
import { CommishReputationBadge } from '@/components/commish-reputation/CommishReputationBadge'
import { AndroidInviteAppPrompt } from '@/components/league-join/AndroidInviteAppPrompt'
import './open-team-flow.css'

const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel)] px-4 py-2 font-semibold'
const field = 'min-h-11 min-w-0 w-full rounded-xl border border-[var(--border)] bg-[var(--panel)] px-3 py-2'
const section = 'rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-4 sm:p-5'

const formatNames: Record<string, string> = {
  best_ball: 'Best Ball', big_brother: 'Big Brother', c2c: 'Campus to Canton', devy: 'Devy',
}
function formatName(value: string) {
  const key = value.toLowerCase()
  return formatNames[key] ?? key.replace(/[_-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase())
}

export function FinderViews({ openTeams }: { openTeams: boolean }) {
  const m = useMessages(openTeamMessages)
  return (
    <nav aria-label={m.finderViews} className="mb-6 flex flex-wrap gap-2">
      <Link href="/find-league" aria-current={!openTeams ? 'page' : undefined} className={button + (!openTeams ? ' ring-2 ring-[var(--accent)]' : '')}>{m.leagues}</Link>
      <Link href="/find-league?view=open-teams" aria-current={openTeams ? 'page' : undefined} className={button + (openTeams ? ' ring-2 ring-[var(--accent)]' : '')}>{m.openTeams}</Link>
    </nav>
  )
}

export function OpenTeamsFinder({ teams, filters, page, hasMore }: {
  teams: OpenTeamSummary[]
  filters: { sport?: string; format?: string; q?: string }
  page: number
  hasMore: boolean
}) {
  const m = useMessages(openTeamMessages)
  const activeFilters = [filters.sport, filters.format].filter(Boolean).length
  const pageHref = (number: number) => {
    const query = new URLSearchParams({ view: 'open-teams', page: String(number) })
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
    return '/find-league?' + query.toString()
  }

  return (
    <section aria-labelledby="open-teams-title" className="open-team-flow space-y-5">
      <h2 id="open-teams-title" className="text-2xl font-bold">{m.openings}</h2>
      <form action="/find-league" className="space-y-3">
        <input type="hidden" name="view" value="open-teams" />
        <div className="flex items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1 text-sm">{m.search}
            <input name="q" type="search" maxLength={100} defaultValue={filters.q} className={field} />
          </label>
          <button className={button} type="submit">{m.applyFilters}</button>
        </div>
        <details className="open-team-card open-team-disclosure">
          <summary className="font-semibold">
            <span>{m.filters}{activeFilters ? ` (${activeFilters})` : ''}</span>
            <ChevronDown aria-hidden="true" size={18} className="open-team-chevron shrink-0" />
          </summary>
          <div className="grid gap-3 px-4 pb-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-sm">{m.sport}
              <select name="sport" defaultValue={filters.sport ?? ''} className={field}>
                <option value="">{m.allSports}</option>
                {SUPPORTED_SPORTS.map(sport => <option key={sport} value={sport}>{sport}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm">{m.format}
              <select name="format" defaultValue={filters.format ?? ''} className={field}>
                <option value="">{m.allFormats}</option>
                {OPEN_TEAM_FORMATS.map(format => <option key={format} value={format}>{formatName(format)}</option>)}
              </select>
            </label>
          </div>
          {filters.q || filters.sport || filters.format
            ? <Link href="/find-league?view=open-teams" className="open-team-link mb-2 ml-2">{m.clear}</Link>
            : null}
        </details>
      </form>
      {teams.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {teams.map(team => (
            <li key={team.id} className="min-w-0">
              <Link href={openTeamHref(team.id)} className="open-team-card flex h-full flex-col gap-4 p-4 hover:border-[var(--team-ring)] sm:p-5">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="open-team-row-icon"><Shirt aria-hidden="true" size={20} /></span>
                  <div className="min-w-0">
                    <p className="break-words text-sm text-[var(--muted)]">{team.sport} · {formatName(team.format)}</p>
                    <h3 className="break-words text-lg font-semibold">{team.teamName}</h3>
                    <p className="break-words text-sm">{team.leagueName}{team.record ? ` · ${m.record(team.record.wins, team.record.losses, team.record.ties)}` : ''}</p>
                  </div>
                </div>
                <span className="mt-auto flex items-center gap-2 text-sm font-semibold">{m.view}<ArrowRight aria-hidden="true" size={16} /></span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className={section}>{m.empty}</p>}
      {page > 1 || hasMore ? (
        <div className="flex flex-wrap gap-2">
          {page > 1 ? <Link href={pageHref(page - 1)} className={button}>{m.previous}</Link> : null}
          {hasMore ? <Link href={pageHref(page + 1)} className={button}>{m.more}</Link> : null}
        </div>
      ) : null}
    </section>
  )
}

export function OpenTeamOutcome({ assigned }: {
  assigned?: { leagueId: string; leagueName: string; needsHostSteps: boolean } | null
}) {
  const m = useMessages(openTeamMessages)
  const Icon = assigned ? CheckCircle2 : Shirt
  return (
    <main className="open-team-flow mode-surface mx-auto max-w-xl space-y-3 px-4 py-6 sm:px-6">
      {assigned ? <Link href="/find-league?view=open-teams" className="open-team-link -ml-3"><ArrowLeft aria-hidden="true" size={17} />{m.back}</Link> : null}
      <section className="open-team-hero space-y-4" aria-labelledby="open-team-outcome-title">
        <span className="open-team-hero-icon"><Icon aria-hidden="true" size={24} /></span>
        {assigned ? <p className="break-words text-sm text-[var(--muted)]">{assigned.leagueName}</p> : null}
        <h1 id="open-team-outcome-title" className="break-words text-3xl font-bold tracking-tight">{assigned ? m.assigned : m.unavailable}</h1>
        <p className="break-words text-sm text-[var(--muted)]">
          {assigned ? assigned.needsHostSteps ? m.assignedExternal : m.assignedDetails : m.unavailableHelp}
        </p>
        <div className="open-team-actions">
          {assigned
            ? <Link href={`/league/${encodeURIComponent(assigned.leagueId)}`} className="open-team-button">{m.accepted}<ArrowRight aria-hidden="true" size={17} /></Link>
            : <Link href="/find-league?view=open-teams" className="open-team-button">{m.browse}<ArrowRight aria-hidden="true" size={17} /></Link>}
        </div>
      </section>
    </main>
  )
}

function TeamFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="open-team-card open-team-disclosure">
      <summary className="font-semibold">
        <span className="min-w-0 break-words">{label}</span>
        <ChevronDown aria-hidden="true" size={18} className="open-team-chevron shrink-0" />
      </summary>
      <div className="border-t border-[var(--border)] px-4 pb-4 pt-2 text-sm">{children}</div>
    </details>
  )
}

export function OpenTeamDetails({ team, viewer, requestStatus }: {
  team: PublicOpenTeam
  viewer: 'guest' | 'commissioner' | 'manager' | 'applicant'
  requestStatus?: 'pending' | 'approved' | 'rejected' | null
}) {
  const m = useMessages(openTeamMessages)
  const [pending, setPending] = useState(viewer === 'applicant' && requestStatus === 'pending')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function requestTeam() {
    setBusy(true)
    setError(false)
    try {
      const response = await fetch('/api/orphan-teams/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId: team.leagueId, rosterId: team.rosterId }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok && data?.request?.status !== 'pending') throw new Error('request failed')
      setPending(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="open-team-flow open-team-detail-layout mode-surface mode-readable mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="min-w-0 space-y-3">
        <Link href="/find-league?view=open-teams" className="open-team-link -ml-3"><ArrowLeft aria-hidden="true" size={17} />{m.back}</Link>
        <header className="open-team-hero space-y-4">
          <span className="open-team-hero-icon"><Shirt aria-hidden="true" size={24} /></span>
          <div className="space-y-1">
            <p className="break-words text-sm font-medium text-[var(--muted)]">{team.sport} · {formatName(team.format)} · {formatName(team.platform)}</p>
            <h1 className="break-words text-3xl font-bold tracking-tight sm:text-4xl">{team.teamName}</h1>
            <p className="break-words text-[var(--muted)]">{team.leagueName}{team.record ? ` · ${m.record(team.record.wins, team.record.losses, team.record.ties)}` : ''}</p>
          </div>
          {pending ? (
            <div role="status" className="open-team-feedback">
              <Clock3 aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">{m.pending}</p>
                <p className="mt-1 text-sm text-[var(--muted)]">{m.pendingHelp}</p>
              </div>
            </div>
          ) : (
            <>
              {error ? <p role="alert" className="open-team-feedback text-sm" data-tone="error"><CircleAlert aria-hidden="true" size={19} className="shrink-0" />{m.sendError}</p> : null}
              {!error && viewer === 'applicant' && requestStatus === 'rejected'
                ? <p className="open-team-feedback text-sm"><CircleAlert aria-hidden="true" size={19} className="shrink-0" />{m.previousDeclined}</p> : null}
              <div className="open-team-actions">
                {viewer === 'commissioner' ? <Link className="open-team-button" href={`/league/${encodeURIComponent(team.leagueId)}/orphan-teams`}>{m.manageListings}<ArrowRight aria-hidden="true" size={17} /></Link>
                  : viewer === 'manager' ? <Link className="open-team-button" href={`/league/${encodeURIComponent(team.leagueId)}`}>{m.accepted}<ArrowRight aria-hidden="true" size={17} /></Link>
                  : viewer === 'guest' ? <Link className="open-team-button" href={`/login?callbackUrl=${encodeURIComponent(openTeamHref(team.id))}`}>{m.signIn}<ArrowRight aria-hidden="true" size={17} /></Link>
                  : <button className="open-team-button" type="button" onClick={() => void requestTeam()} disabled={busy} aria-busy={busy}>{busy ? m.sending : error ? m.retry : m.request}</button>}
              </div>
              {viewer === 'guest' || viewer === 'applicant'
                ? <p className="text-sm text-[var(--muted)]">{isNativePlatform(team.platform) ? m.requestHelp : m.externalRequest}</p>
                : null}
            </>
          )}
        </header>
        {viewer === 'guest' ? <AndroidInviteAppPrompt openTeam /> : null}
      </div>

      <div className="open-team-facts min-w-0 space-y-3">
        <TeamFact label={m.details}>
          <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt>{m.format}</dt><dd className="font-semibold">{formatName(team.format)}</dd></div>
            <div><dt>{m.size}</dt><dd className="font-semibold">{team.leagueSize ?? m.unknown}</dd></div>
            <div><dt>{m.currentSeason}</dt><dd className="font-semibold">{team.season}</dd></div>
            <div><dt>{m.previousSeasons}</dt><dd className="font-semibold">{team.seasonsOnFile}</dd></div>
            <div><dt>{m.commissionerLevel}</dt><dd className="font-semibold">{team.commissionerLevel ?? m.unknown}</dd></div>
            <div>
              <dt>{m.average}</dt>
              <dd><span className="font-semibold">{team.averageManagerLevel == null ? m.unknown : team.averageManagerLevel.toFixed(1)}</span>
                {team.ratedManagers > 0 ? <span className="block text-[var(--muted)]">{m.rated(team.ratedManagers)}</span> : null}
              </dd>
            </div>
          </dl>
          {team.commissionerReputation ? <div className="mt-3"><CommishReputationBadge reputation={team.commissionerReputation} /></div> : null}
        </TeamFact>
        <TeamFact label={`${m.players} · ${m.playerCount(team.playerCount)}`}>
          {team.players.length ? <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.players.map((player, index) => (
            <li key={index} className="break-words">{player.name}{player.position || player.team ? <span className="text-[var(--muted)]"> · {[player.position, player.team].filter(Boolean).join(' · ')}</span> : null}</li>
          ))}</ul> : <p className="mt-2 text-sm">{m.noPlayers}</p>}
          {team.players.length < team.playerCount ? <p className="mt-3 text-sm text-[var(--muted)]">{m.unlistedPlayers}</p> : null}
        </TeamFact>
        <TeamFact label={team.pickCoverage === 'unavailable' ? m.picks : `${m.picks} · ${team.picks.length}`}>
          {team.pickCoverage === 'unavailable' ? <p className="mt-2 text-sm">{m.noPicks}</p>
            : team.picks.length === 0 ? <p className="mt-2 text-sm">{m.emptyPicks}</p>
            : <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.picks.map((pick, index) =>
              <li key={index}>{pick.season} · {m.round(pick.round)}{pick.acquired ? <span className="text-[var(--muted)]"> · {m.acquired}</span> : null}</li>)}</ul>}
          {team.pickCoverage === 'recorded' ? <p className="mt-3 text-sm text-[var(--muted)]">{m.partialPicks}</p> : null}
        </TeamFact>
        <TeamFact label={team.scoringFormat ? `${m.scoring} · ${team.scoringFormat}` : m.scoring}>
          {team.scoringRules.length ? <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.scoringRules.map((rule, index) => <div key={index} className="flex min-w-0 justify-between gap-2"><dt className="break-words">{rule.label}</dt><dd className="font-semibold">{rule.points}</dd></div>)}</dl>
            : <p className="mt-2 text-sm">{m.unknown}</p>}
        </TeamFact>
        <TeamFact label={m.slots}>
          {team.rosterSlots.length ? <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.rosterSlots.map((slot, index) => <div key={index} className="flex justify-between gap-2"><dt>{slot.label}</dt><dd className="font-semibold">{slot.count}</dd></div>)}</dl>
            : <p className="mt-2 text-sm">{m.unknown}</p>}
        </TeamFact>
      </div>
    </main>
  )
}
