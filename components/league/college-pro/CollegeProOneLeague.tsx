'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import type { CollegeProRosterPayload, CollegeProSide } from '@/lib/league/collegePro/loadCollegeProRoster'
import type { CollegeProStandingsPayload } from '@/lib/league/collegePro/loadCollegeProStandings'
import type { CollegeMatchup } from '@/lib/league/collegePro/headToHead'
import type { CollegeProPairLink } from '@/lib/league/collegePro/pairLink'
import { LinkHalfCard } from './CollegeProRoster'
import { CollegeProLogo } from './CollegeProLogo'
import { collegeProFormatOf } from '@/lib/league/collegePro/format'
import { isScoringDevyLeague } from '@/lib/c2c/collegeLineupLeague'
import { CollegeAffiliationsEditor } from './CollegeAffiliationsEditor'
import './college-pro-layout.css'

/**
 * The one-league views for a paired college + pro league (C2C / Devy), so two leagues on two platforms
 * read as one: the week across both halves (Matchup), one franchise standings table (Standings), your
 * franchise on Home, the other league named in the header, and a pointer on Draft / Trades / Waivers to
 * where that half's moves are made. Each renders ABOVE the league's own screen (`children`), which
 * stays exactly as it was; for an unpaired league these render nothing but `children`.
 */

const pts = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(2))
const sportLabel = (sport: string) => (sport.toUpperCase() === 'NCAAF' || sport.toUpperCase() === 'NCAAB' ? 'College' : sport.toUpperCase())

/*
 * One request per URL per page view: the header chip, the Home card and a tab note all ask about the
 * same pair, and each would otherwise fetch it again. Kept a minute, then read fresh.
 */
const shared = new Map<string, { at: number; promise: Promise<unknown> }>()
function load(url: string): Promise<unknown> {
  const hit = shared.get(url)
  if (hit && Date.now() - hit.at < 60_000) return hit.promise
  const promise = fetch(url, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  shared.set(url, { at: Date.now(), promise })
  return promise
}

function useJson<T>(url: string | null): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    if (!url) return
    let live = true
    const refresh = () => void load(url).then((d) => live && setData((d as T) ?? null))
    const invalidate = () => {
      shared.delete(url)
      refresh()
    }
    refresh()
    window.addEventListener('college-pro-pair-changed', invalidate)
    return () => {
      live = false
      window.removeEventListener('college-pro-pair-changed', invalidate)
    }
  }, [url])
  return data
}

const pairUrl = (leagueId: string) => `/api/league/college-pro-pair?leagueId=${encodeURIComponent(leagueId)}`
const standingsUrl = (leagueId: string) => `/api/league/college-pro-standings?leagueId=${encodeURIComponent(leagueId)}`
const leagueHref = (leagueId: string, tab?: string) => `/league/${encodeURIComponent(leagueId)}${tab ? `?tab=${encodeURIComponent(tab)}` : ''}`

function GameRow(props: { label: string; week: number | null; me: { name: string; total: number | null }; opp: { name: string; total: number | null } | null; testId: string }) {
  const { me, opp } = props
  const winning = opp && me.total != null && opp.total != null ? me.total >= opp.total : null
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1.5" data-testid={props.testId}>
      <span className="text-[11px] font-bold uppercase tracking-wide text-muted">
        {props.label}
        {props.week != null ? ` · Wk ${props.week}` : ''}
      </span>
      <span className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="truncate font-semibold text-primary">{me.name}</span>
        <span className={['tabular-nums font-bold', winning === true ? 'text-emerald-500' : winning === false ? 'text-rose-500' : 'text-primary'].join(' ')}>
          {pts(me.total)}
        </span>
        {opp ? (
          <>
            <span className="text-muted">vs</span>
            <span className="truncate text-secondary">{opp.name}</span>
            <span className="tabular-nums text-secondary">{pts(opp.total)}</span>
          </>
        ) : (
          <span className="text-muted">no game this week</span>
        )}
      </span>
    </li>
  )
}

/** Matchup tab: your pro game and your college game this week, as one card. */
export function CollegeProWeek({ leagueId, children }: { leagueId: string; children: ReactNode }) {
  const data = useJson<CollegeProRosterPayload>(`/api/league/college-pro-roster?leagueId=${encodeURIComponent(leagueId)}`)
  if (!data || !data.applies) return <>{children}</>
  const pro = data.sides.find((s): s is CollegeProSide => s.role === 'pro')
  const college: CollegeMatchup | null = data.collegeMatchup
  const proGame = pro?.score
    ? { me: { name: pro.teamLabel ?? 'Your team', total: pro.score.total }, opp: pro.score.opponent ? { name: pro.score.opponent.name ?? 'Opponent', total: pro.score.opponent.total } : null }
    : null
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-subtle bg-surface-muted/40 p-3 sm:p-4" data-testid="college-pro-week">
        <h2 className="mb-1 text-sm font-bold text-primary">This week, both leagues</h2>
        <ul className="space-y-1">
          {proGame && pro ? (
            <GameRow label={sportLabel(pro.sport)} week={pro.score.week} me={proGame.me} opp={proGame.opp} testId="college-pro-week-pro" />
          ) : null}
          {college ? <GameRow label="College" week={college.period} me={college.me} opp={college.opponent} testId="college-pro-week-college" /> : null}
        </ul>
        {data.scoring === 'combined' && data.headToHead ? (
          <p className="mt-2 px-2 text-xs text-secondary" data-testid="college-pro-week-combined">
            <span className="font-semibold text-primary">Combined:</span> {pts(data.headToHead.me)}
            {data.headToHead.opponent ? ` vs ${data.headToHead.opponent.name ?? 'your opponent'} ${pts(data.headToHead.opponent.total)}` : ''}
            {data.headToHead.missing ? <span className="ml-1 text-muted">{data.headToHead.missing}</span> : null}
          </p>
        ) : null}
      </section>
      {children}
    </div>
  )
}

const rec = (r: { wins: number; losses: number; ties: number } | null) => (r ? `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}` : '—')

/** Standings tab: one row per franchise — the pro team and the college team it is matched to. */
export function CollegeProStandings({ leagueId, children }: { leagueId: string; children: ReactNode }) {
  const data = useJson<CollegeProStandingsPayload>(standingsUrl(leagueId))
  const [side, setSide] = useState<'paired' | 'pro' | 'college'>('paired')
  const [query, setQuery] = useState('')
  if (!data?.applies) return <>{children}</>
  const proLabel = sportLabel(data.pro.sport)
  const matches = (name: string | null | undefined) => (name ?? '').toLowerCase().includes(query.trim().toLowerCase())
  const affiliates = new Map<string, NonNullable<typeof data.sideTeams>['college']>()
  for (const team of data.sideTeams?.college ?? []) {
    const franchise = data.affiliations?.[team.key]
    if (!franchise) continue
    const teams = affiliates.get(franchise) ?? []
    teams.push(team)
    affiliates.set(franchise, teams)
  }
  const rows = data.rows.filter((row) => matches(row.proName) || matches(row.collegeName) || affiliates.get(row.proKey)?.some((team) => matches(team.name)))
  const teams = side === 'paired' ? null : [...(data.sideTeams?.[side] ?? [])].sort((a, b) =>
    (b.record?.wins ?? 0) - (a.record?.wins ?? 0) || (a.record?.losses ?? 0) - (b.record?.losses ?? 0) ||
    (b.record?.pointsFor ?? 0) - (a.record?.pointsFor ?? 0) || a.name.localeCompare(b.name)
  ).filter((team) => matches(team.name))
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-subtle bg-surface-muted/40 p-3 sm:p-4" data-testid="college-pro-standings">
        <h2 className="text-sm font-bold text-primary">Franchise standings</h2>
        <p className="mb-2 text-[11px] text-muted">
          Each manager&apos;s {data.pro.name} and {data.college.name} records together.
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {data.sideTeams ? <div className="flex flex-wrap gap-1" role="group" aria-label="Standings view">
            {(['paired', 'pro', 'college'] as const).map((option) => (
              <button key={option} type="button" aria-pressed={side === option} onClick={() => setSide(option)}
                className={`min-h-11 rounded-lg border px-3 text-xs font-semibold ${side === option ? 'border-cyan-400/50 text-[var(--badge-text-cyan)]' : 'border-subtle text-secondary'}`}>
                {option === 'paired' ? 'Franchise' : option === 'college' ? 'College' : 'Pro'}
              </button>
            ))}
          </div> : null}
          <label className="min-w-0 flex-1 max-w-xs">
            <span className="sr-only">Find a team in standings</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a team"
              className="min-h-11 w-full rounded-lg border border-subtle bg-surface px-3 text-sm text-primary" />
          </label>
        </div>
        {data.canEditAffiliations && data.sideTeams && data.affiliations && (
          <CollegeAffiliationsEditor leagueId={data.pro.leagueId} pro={data.sideTeams.pro} college={data.sideTeams.college} saved={data.affiliations} />
        )}
        {teams ? <ul aria-label={side === 'college' ? 'College teams' : 'Pro teams'} className="max-h-[32rem] overflow-y-auto text-sm">
          {teams.map((team) => <li key={team.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 border-t border-subtle py-2">
            <span className="break-words font-semibold text-primary">{team.name}</span><span className="tabular-nums text-secondary">{rec(team.record)}</span><span className="tabular-nums text-secondary">{pts(team.record?.pointsFor)}</span>
          </li>)}
          {!teams.length ? <li className="py-2 text-secondary">No matching teams.</li> : null}
        </ul> : <div className="overflow-x-auto" role="region" aria-label="Franchise standings table" tabIndex={0}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="py-1 pr-2 font-semibold">#</th>
                <th className="py-1 pr-2 font-semibold">Team</th>
                <th className="py-1 pr-2 text-right font-semibold">{proLabel}</th>
                <th className="py-1 pr-2 text-right font-semibold">College</th>
                <th className="py-1 pr-2 text-right font-semibold">Total</th>
                <th className="py-1 text-right font-semibold">Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.proKey}
                  className={['border-t border-subtle', r.isMine ? 'bg-cyan-400/10' : ''].join(' ')}
                  data-testid="college-pro-standings-row"
                  data-mine={r.isMine ? 'true' : undefined}
                >
                  <td className="py-1.5 pr-2 tabular-nums text-muted">{r.rank}</td>
                  <td className="py-1.5 pr-2">
                    <span className="font-semibold text-primary">{r.proName}</span>
                    {r.collegeName ? <span className="block text-[11px] text-muted">{r.collegeName}</span> : null}
                    {affiliates.get(r.proKey)?.filter((team) => team.key !== r.collegeKey).map((team) => (
                      <span key={team.key} className="block break-words text-[11px] text-muted">{team.name}</span>
                    ))}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums text-secondary">{rec(r.proRecord)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums text-secondary">{rec(r.collegeRecord)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums font-bold text-primary">{rec(r.total)}</td>
                  <td className="py-1.5 text-right tabular-nums text-secondary">{pts(r.total.pointsFor)}</td>
                </tr>
              ))}
            </tbody>
            {!rows.length ? <caption className="caption-bottom py-2 text-secondary">No matching franchises.</caption> : null}
          </table>
        </div>}
        {side === 'paired' && data.unmatchedCollege > 0 ? (
          <p className="mt-2 text-[11px] text-muted" data-testid="college-pro-standings-unmatched">
            {data.unmatchedCollege} college {data.unmatchedCollege === 1 ? 'team isn’t' : 'teams aren’t'} matched to a pro team yet, so{' '}
            {data.unmatchedCollege === 1 ? 'it isn’t' : 'they aren’t'} in this table.
          </p>
        ) : null}
      </section>
      {children}
    </div>
  )
}

/** Header: the league this one is half of a franchise with, one tap away. */
/** `native`: drawn as an `nl-chip` beside "Synced from Sleeper" in the imported-league header (NativeLeagueWorkspace). */
export function CollegeProPairChip({ leagueId, variant = 'shell' }: { leagueId: string; variant?: 'shell' | 'native' }) {
  const data = useJson<CollegeProPairLink>(pairUrl(leagueId))
  if (!data || !data.applies) return null
  const body = (
    <>
      <span className="text-white/60">With</span>
      <span className="max-w-[12rem] truncate">{data.other.name}</span>
      <span className="text-white/60">· {data.other.label}</span>
    </>
  )
  const cls = variant === 'native'
    ? 'nl-chip nl-pair-chip inline-flex items-center gap-1'
    : 'inline-flex min-h-6 items-center gap-1 rounded-full border border-cyan-300/30 bg-cyan-400/[0.08] px-2 text-[11px] font-bold text-[var(--badge-text-cyan)]'
  return data.other.canOpen ? (
    <Link href={leagueHref(data.other.leagueId)} className={`${cls} hover:brightness-110`} data-testid="college-pro-pair-chip" title={`Open ${data.other.name}`}>
      {body}
      <span aria-hidden>›</span>
    </Link>
  ) : (
    <span className={cls} data-testid="college-pro-pair-chip">{body}</span>
  )
}

/** Home: your franchise across both halves — where it ranks, and each half's record. */
export function CollegeProFranchiseCard({ leagueId, children }: { leagueId: string; children: ReactNode }) {
  const data = useJson<CollegeProStandingsPayload>(standingsUrl(leagueId))
  const link = useJson<CollegeProPairLink>(pairUrl(leagueId))
  const roster = useJson<CollegeProRosterPayload>(`/api/league/college-pro-roster?leagueId=${encodeURIComponent(leagueId)}`)
  const connection = roster && !roster.applies ? roster.link : null
  if (!link?.applies) {
    return connection ? <div className="flex min-w-0 flex-col gap-3"><LinkHalfCard leagueId={leagueId} link={connection} onLinked={async () => {}} />{children}</div> : <>{children}</>
  }
  const mine = data?.applies ? data.rows.find((r) => r.isMine) : null
  const pro = link.role === 'pro' ? link.self : link.other
  const college = link.role === 'college' ? link.self : link.other
  const halves = [
    { source: pro, label: 'Pro', team: mine?.proName, record: mine?.proRecord },
    { source: college, label: 'College', team: mine?.collegeName, record: mine?.collegeRecord },

  ]
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-subtle bg-surface-muted/40 p-3 sm:p-4" data-testid="college-pro-franchise-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold text-primary">College and Pro</h2>
          {data?.applies ? <span className="text-xs text-secondary">{data.scoring === 'combined' ? 'Combined weekly scoring' : 'Separate competitions'}</span> : null}
        </div>
        <ul className="college-pro-split mt-3 grid gap-2 sm:grid-cols-2">
          {halves.map(({ source, label, team, record }) => (
            <li key={source.leagueId} className="min-w-0 rounded-xl border border-subtle p-3 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <CollegeProLogo name={source.name} src={source.logoUrl} />
                <div className="min-w-0"><p className="text-xs font-bold text-muted">{label} · {source.sport}</p>
                  <p className="mt-1 break-words font-semibold text-primary">{source.name}</p></div>
              </div>
              <p className="mt-1 break-words text-xs text-secondary">{team ? `${team} · ${rec(record ?? null)}` : 'Team match pending'}</p>
              {source.canOpen ? <Link href={leagueHref(source.leagueId, 'team')} className="mt-1 inline-flex min-h-11 items-center text-xs font-semibold text-[var(--badge-text-cyan)] hover:underline">Open {label} roster ›</Link> : null}
            </li>
          ))}
        </ul>
        {data?.applies && mine && data.sideTeams && data.affiliations && (
          <ul aria-label="Affiliated College teams" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary">
            {data.sideTeams.college.filter((team) => data.affiliations?.[team.key] === mine.proKey && team.key !== mine.collegeKey)
              .map((team) => <li key={team.key}>{team.name} · {rec(team.record)}</li>)}
          </ul>
        )}
        {data?.applies && data.unmatchedCollege > 0 ? (
          <p className="mt-2 text-xs text-secondary">{data.unmatchedCollege} College teams without a Pro match can still be viewed in College standings.</p>
        ) : null}
      </section>
      {children}
    </div>
  )
}

type OtherHalfTab = 'draft' | 'trades' | 'waivers'
const OTHER_HALF_COPY: Record<OtherHalfTab, (half: string, name: string) => string> = {
  draft: (half, name) => `Your ${half} draft happens in ${name}.`,
  trades: (half, name) => `Trades for your ${half} players are made in ${name}.`,
  waivers: (half, name) => `Pick up ${half} players in ${name}.`,
}

/** Draft / Trades / Waivers: this tab covers this half only, so say where the other half's moves are made. */
export function CollegeProOtherHalf({ leagueId, tab, children }: { leagueId: string; tab: OtherHalfTab; children: ReactNode }) {
  const data = useJson<CollegeProPairLink>(pairUrl(leagueId))
  if (!data || !data.applies) return <>{children}</>
  const half = data.other.label === 'College' ? 'college' : data.other.label
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p
        className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-subtle bg-surface-muted/40 px-3 py-2 text-xs text-secondary sm:mx-5"
        data-testid="college-pro-other-half"
      >
        <span>{OTHER_HALF_COPY[tab](half, data.other.name)}</span>
        {data.other.canOpen ? (
          <Link href={leagueHref(data.other.leagueId, tab)} className="font-semibold text-[var(--badge-text-cyan)] hover:underline">
            Open {data.other.name} ›
          </Link>
        ) : null}
      </p>
      {children}
    </div>
  )
}

const PLATFORM_NAME: Record<string, string> = { sleeper: 'Sleeper', fantrax: 'Fantrax' }

/**
 * League Chat, for a paired college + pro league: both halves are imported, and an imported league
 * never gets an AllFantasy chat room (components/chat/LeagueChatSurface.tsx, build rule 2) — its
 * managers talk on Sleeper or Fantrax, and a message sent here would never reach them. So the pair
 * gets one card naming BOTH places its league actually talks, each one tap away, instead of a note
 * about this half alone.
 */
export function CollegeProChat({ leagueId, children }: { leagueId: string; children: ReactNode }) {
  const data = useJson<CollegeProPairLink>(pairUrl(leagueId))
  if (!data || !data.applies) return <>{children}</>
  const halves = data.role === 'pro' ? [data.self, data.other] : [data.other, data.self]
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5 lg:px-6" data-testid="college-pro-chat">
      <section className="max-w-2xl rounded-3xl border border-white/[0.07] bg-white/[0.035] p-5">
        <h2 className="text-xl font-black text-white">One league, two chats</h2>
        <p className="mt-2 text-sm leading-6 text-white/60">
          {halves[0]!.name} and {halves[1]!.name} are one league here, but each still talks on its own platform. Messages
          sent in AllFantasy wouldn&apos;t reach managers who aren&apos;t on it, so chat stays where your league already is.
        </p>
        <ul className="mt-4 space-y-2">
          {halves.map((h) => {
            const platform = PLATFORM_NAME[h.platform.toLowerCase()] ?? 'its platform'
            return (
              <li key={h.leagueId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] px-3 py-2.5" data-testid="college-pro-chat-half">
                <span className="min-w-0">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-white/45">{h.label} · {platform}</span>
                  <span className="block truncate text-sm font-semibold text-white">{h.name}</span>
                </span>
                {h.sourceUrl ? (
                  <a
                    href={h.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-lg border border-cyan-300/30 bg-cyan-400/[0.08] px-3 py-1.5 text-xs font-bold text-[var(--badge-text-cyan)] hover:brightness-110"
                  >
                    Chat on {platform} ↗
                  </a>
                ) : (
                  <span className="shrink-0 text-xs text-white/45">Chat on {platform}</span>
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

export function HostedCollegeProCard({ league, onSelectTab, children }: {
  league: { id: string; sport?: string | null; leagueVariant?: string | null; leagueType?: string | null; settings?: unknown }
  onSelectTab: (tab: string) => void
  children: ReactNode
}) {
  const format = collegeProFormatOf(league)
  const config = useJson<{ config?: { standingsModel?: string } }>(format === 'c2c' ? `/api/leagues/${encodeURIComponent(league.id)}/merged-devy-c2c/config` : null)
  if (!format) return <>{children}</>
  const status = format === 'devy' ? (isScoringDevyLeague(league) ? 'Separate competitions' : 'Devy rights only')
    : config?.config?.standingsModel === 'separate' ? 'Separate competitions'
      : config?.config?.standingsModel === 'hybrid' ? 'Weighted weekly scoring'
        : config?.config ? 'Combined weekly scoring' : null
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <section className="rounded-2xl border border-subtle bg-surface-muted/40 p-3 sm:p-4" data-testid="hosted-college-pro-home">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-base font-bold text-primary">College and Pro</h2>{status ? <p className="text-xs text-secondary">{status}</p> : null}</div>
        <div className="mt-2 flex flex-wrap gap-x-4">
          <button type="button" onClick={() => onSelectTab('team')} className="min-h-11 text-sm font-semibold text-[var(--badge-text-cyan)]">Open rosters</button>
          <button type="button" onClick={() => onSelectTab('draft')} className="min-h-11 text-sm font-semibold text-[var(--badge-text-cyan)]">Open draft</button>
          <button type="button" onClick={() => onSelectTab('standings')} className="min-h-11 text-sm font-semibold text-[var(--badge-text-cyan)]">Standings and playoffs</button>
        </div>
      </section>
      {children}
    </div>
  )
}
