'use client'

import Link from 'next/link'
import { useState } from 'react'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { useMessages } from '@/components/i18n/useMessages'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { openTeamMessages } from '@/lib/orphan-marketplace/openTeamMessages'
import { OPEN_TEAM_FORMATS, openTeamHref, type OpenTeamSummary, type PublicOpenTeam } from '@/lib/orphan-marketplace/publicOpenTeam'
import { CommishReputationBadge } from '@/components/commish-reputation/CommishReputationBadge'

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
  const pageHref = (number: number) => {
    const query = new URLSearchParams({ view: 'open-teams', page: String(number) })
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
    return '/find-league?' + query.toString()
  }

  return (
    <section aria-labelledby="open-teams-title" className="space-y-5">
      <h2 id="open-teams-title" className="text-2xl font-bold">{m.openings}</h2>
      <form action="/find-league" className="space-y-3">
        <input type="hidden" name="view" value="open-teams" />
        <div className="flex items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1 text-sm">{m.search}
            <input name="q" type="search" maxLength={100} defaultValue={filters.q} className={field} />
          </label>
          <button className={button} type="submit">{m.applyFilters}</button>
        </div>
        <details className={section} open={Boolean(filters.sport || filters.format) || undefined}>
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
            <span>{m.filters}</span>
            <span aria-hidden="true" className="text-[var(--muted)]">▾</span>
          </summary>
          <div className="grid gap-3 pb-2 sm:grid-cols-2">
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
            ? <Link href="/find-league?view=open-teams" className="inline-flex min-h-11 items-center font-semibold">{m.clear}</Link>
            : null}
        </details>
      </form>
      {teams.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {teams.map(team => (
            <li key={team.id} className="min-w-0">
              <Link href={openTeamHref(team.id)} className={section + ' flex h-full min-w-0 flex-col gap-2 focus-visible:outline focus-visible:outline-offset-2'}>
                <span className="text-sm text-[var(--muted)]">{team.sport} · {formatName(team.format)}</span>
                <strong className="break-words text-lg">{team.teamName}</strong>
                <span className="break-words text-sm">{team.leagueName}{team.record ? ` · ${m.record(team.record.wins, team.record.losses, team.record.ties)}` : ''}</span>
                <span className="mt-auto flex min-h-11 items-center text-sm font-semibold text-[var(--accent)]">{m.view} →</span>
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

export function OpenTeamUnavailable() {
  const m = useMessages(openTeamMessages)
  return (
    <main className="mode-surface mode-readable mx-auto max-w-lg space-y-4 px-4 py-10">
      <h1 className="text-2xl font-bold">{m.unavailable}</h1>
      <Link href="/find-league?view=open-teams" className="inline-flex min-h-11 items-center font-semibold">{m.back}</Link>
    </main>
  )
}

export function OpenTeamDetails({ team, viewer, requestStatus }: {
  team: PublicOpenTeam
  viewer: 'guest' | 'commissioner' | 'manager' | 'applicant'
  requestStatus?: 'pending' | 'approved' | 'rejected' | null
}) {
  const m = useMessages(openTeamMessages)
  const [pending, setPending] = useState(requestStatus === 'pending')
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
    <main className="open-team-detail-layout mode-surface mode-readable mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="min-w-0 space-y-4">
        <Link href="/find-league?view=open-teams" className="inline-flex min-h-11 items-center font-semibold">← {m.back}</Link>
        <header className={section + ' space-y-3'}>
          <p className="break-words text-sm text-[var(--muted)]">{team.sport} · {formatName(team.format)} · {formatName(team.platform)}</p>
          <h1 className="break-words text-3xl font-bold">{team.teamName}</h1>
          <p className="break-words">{team.leagueName}{team.record ? ` · ${m.record(team.record.wins, team.record.losses, team.record.ties)}` : ''}</p>
          {viewer === 'commissioner' ? <Link className={button} href={`/league/${encodeURIComponent(team.leagueId)}/orphan-teams`}>{m.manageListings}</Link>
            : viewer === 'manager' || requestStatus === 'approved' ? <Link className={button} href={`/league/${encodeURIComponent(team.leagueId)}`}>{m.accepted}</Link>
            : pending ? <p role="status" className="font-semibold">{m.pending}</p>
            : viewer === 'guest' ? <Link className={button} href={`/login?callbackUrl=${encodeURIComponent(openTeamHref(team.id))}`}>{m.signIn}</Link>
            : <button className={button} onClick={() => void requestTeam()} disabled={busy} aria-busy={busy}>{error ? m.retry : m.request}</button>}
          {error ? <p role="alert" className="text-sm">{m.unavailable}</p> : null}
          {viewer === 'guest' || viewer === 'applicant'
            ? <p className="text-sm text-[var(--muted)]">{isNativePlatform(team.platform) ? m.requestHelp : m.externalRequest}</p>
            : null}
        </header>
      </div>

      <div className="min-w-0 space-y-3">
        <details className={section}>
          <summary className="cursor-pointer py-2 font-semibold">{m.details}</summary>
          <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt>{m.format}</dt><dd className="font-semibold">{formatName(team.format)}</dd></div>
            <div><dt>{m.size}</dt><dd className="font-semibold">{team.leagueSize ?? m.unknown}</dd></div>
            <div><dt>{m.currentSeason}</dt><dd className="font-semibold">{team.season}</dd></div>
            <div><dt>{m.previousSeasons}</dt><dd className="font-semibold">{team.seasonsOnFile}</dd></div>
            <div><dt>{m.commissionerLevel}</dt><dd className="font-semibold">{team.commissionerLevel ?? m.unknown}</dd></div>
            <div><dt>{m.average}</dt><dd className="font-semibold">{team.averageManagerLevel == null ? m.unknown : team.averageManagerLevel.toFixed(1)}</dd>{team.ratedManagers > 0 ? <p className="text-[var(--muted)]">{m.rated(team.ratedManagers)}</p> : null}</div>
          </dl>
          {team.commissionerReputation ? <div className="mt-3"><CommishReputationBadge reputation={team.commissionerReputation} /></div> : null}
        </details>
        <details className={section}>
          <summary className="cursor-pointer py-2 font-semibold">{m.players} · {m.playerCount(team.playerCount)}</summary>
          {team.players.length ? <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.players.map((player, index) => (
            <li key={index} className="break-words">{player.name}{player.position || player.team ? <span className="text-[var(--muted)]"> · {[player.position, player.team].filter(Boolean).join(' · ')}</span> : null}</li>
          ))}</ul> : <p className="mt-2 text-sm">{m.noPlayers}</p>}
          {team.players.length < team.playerCount ? <p className="mt-3 text-sm text-[var(--muted)]">{m.unlistedPlayers}</p> : null}
        </details>
        <details className={section}>
          <summary className="cursor-pointer py-2 font-semibold">{m.picks}{team.pickCoverage !== 'unavailable' ? ` · ${team.picks.length}` : ''}</summary>
          {team.pickCoverage === 'unavailable' ? <p className="mt-2 text-sm">{m.noPicks}</p>
            : team.picks.length === 0 ? <p className="mt-2 text-sm">{m.emptyPicks}</p>
            : <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.picks.map((pick, index) =>
              <li key={index}>{pick.season} · {m.round(pick.round)}{pick.acquired ? <span className="text-[var(--muted)]"> · {m.acquired}</span> : null}</li>)}</ul>}
          {team.pickCoverage === 'recorded' ? <p className="mt-3 text-sm text-[var(--muted)]">{m.partialPicks}</p> : null}
        </details>
        <details className={section}>
          <summary className="cursor-pointer py-2 font-semibold">{m.scoring}{team.scoringFormat ? ` · ${team.scoringFormat}` : ''}</summary>
          {team.scoringRules.length ? <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.scoringRules.map((rule, index) => <div key={index} className="flex min-w-0 justify-between gap-2"><dt className="break-words">{rule.label}</dt><dd className="font-semibold">{rule.points}</dd></div>)}</dl>
            : <p className="mt-2 text-sm">{m.unknown}</p>}
        </details>
        <details className={section}>
          <summary className="cursor-pointer py-2 font-semibold">{m.slots}</summary>
          {team.rosterSlots.length ? <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{team.rosterSlots.map((slot, index) => <div key={index} className="flex justify-between gap-2"><dt>{slot.label}</dt><dd className="font-semibold">{slot.count}</dd></div>)}</dl>
            : <p className="mt-2 text-sm">{m.unknown}</p>}
        </details>
      </div>
    </main>
  )
}
