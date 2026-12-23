import Link from 'next/link'
import type React from 'react'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { DemoLeagueView, DemoPlayer, DemoTeam } from '@/lib/demo-league/types'
import { TeamBadge } from './TeamBadge'

/*
 * Presentational demo screens. They take an ALREADY-ANONYMIZED DemoLeagueView and nothing
 * else, so they cannot reach real data even by mistake. The /demo pages load the view and
 * render these; the DB-free /e2e/demo-league harness renders the same components.
 */

function syncedAgo(iso: string | null): string {
  if (!iso) return 'sync time unknown'
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (mins < 2) return 'synced just now'
  if (mins < 120) return `synced ${mins} min ago`
  const h = Math.round(mins / 60)
  return h < 48 ? `synced ${h} h ago` : `synced ${Math.round(h / 24)} days ago`
}

type DemoOverviewOptions = {
  /** Sample (generated) league: no team pages to link to, no "synced N min ago", no header. */
  sample?: boolean
  /** Where "Create your own league" goes; a format demo pre-selects its format. */
  createHref?: string
  testLeagueHref?: string
  /** Rendered between the header and the standings — a format demo's own panel goes here. */
  children?: React.ReactNode
  /**
   * 'points' ranks by season points with no W-L column — for formats with no head-to-head
   * record (Guilly, Survivor, Survivor Guilly), where a W-L column would be made up.
   */
  standingsMode?: 'record' | 'points'
  standingsTitle?: string
}

export function DemoOverview({ view, sample = false, createHref = '/create-league', testLeagueHref = '/create-league?from=demo', children, standingsMode = 'record', standingsTitle = 'Standings' }: { view: DemoLeagueView } & DemoOverviewOptions) {
  const byPoints = standingsMode === 'points'
  const rows = byPoints ? [...view.standings].sort((a, b) => b.pointsFor - a.pointsFor).map((r, i) => ({ ...r, rank: i + 1 })) : view.standings
  const team = (slot: number) => view.teams.find((t) => t.slot === slot)
  const s = view.settings
  // A sample league has no /demo/teams/<slot> pages behind it, so its badges are not links.
  const TeamBadgeX = (props: Parameters<typeof TeamBadge>[0]) => <TeamBadge {...props} link={!sample && props.link !== false} />

  return (
    <div className="space-y-5">
      {sample ? null : (
        <header className="pt-2">
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">{view.leagueName}</h1>
          <p className="mt-1 text-sm af-muted">
            {s.teamCount} teams · {s.sport} {s.season}
            {s.scoringLabel ? ` · ${s.scoringLabel}` : ''}
            {s.isDynasty ? ' · Dynasty' : ''}
            {view.currentWeek != null ? ` · Week ${view.currentWeek}` : ''} · {view.frozenWeek != null ? 'final scores' : syncedAgo(view.lastSyncedAt)}
          </p>
        </header>
      )}
      {children}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className="af-card min-w-0 p-4" aria-labelledby="demo-standings">
          <h2 id="demo-standings" className="text-lg font-black">{standingsTitle}</h2>
          {view.standings.length === 0 ? (
            <p className="mt-2 text-sm af-muted">No games scored yet this season.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase af-tertiary">
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 pr-2">Team</th>
                    {byPoints ? null : <th className="py-2 pr-2 text-right">W-L</th>}
                    <th className="py-2 pr-2 text-right">{byPoints ? 'Season pts' : 'PF'}</th>
                    {byPoints ? null : <th className="py-2 text-right">PA</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.slot} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                      <td className="py-2 pr-2 font-bold">{r.rank}</td>
                      <td className="py-2 pr-2"><TeamBadgeX team={team(r.slot)} size={28} /></td>
                      {byPoints ? null : <td className="py-2 pr-2 text-right tabular-nums">{r.wins}-{r.losses}{r.ties ? `-${r.ties}` : ''}</td>}
                      <td className="py-2 pr-2 text-right tabular-nums">{r.pointsFor.toFixed(1)}</td>
                      {byPoints ? null : <td className="py-2 text-right tabular-nums">{r.pointsAgainst.toFixed(1)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="min-w-0 space-y-5">
          {sample && view.matchups.length === 0 ? null : (
          <section className="af-card p-4" aria-labelledby="demo-matchups">
            <h2 id="demo-matchups" className="text-lg font-black">
              {view.currentWeek != null ? `Week ${view.currentWeek} scores` : 'Scores'}
            </h2>
            {view.matchups.length === 0 ? (
              <p className="mt-2 text-sm af-muted">No matchups on file for this week.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {view.matchups.map((m, i) => (
                  <li key={i} className="af-card-soft grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 p-3 text-sm">
                    <div className="min-w-0"><TeamBadgeX team={team(m.home.slot)} size={24} /></div>
                    <div className="px-1 text-center tabular-nums">
                      <div className="font-black">{m.home.points.toFixed(1)} – {m.away ? m.away.points.toFixed(1) : '—'}</div>
                      <div className="text-[11px] uppercase af-tertiary">{m.status}</div>
                    </div>
                    <div className="flex min-w-0 justify-end text-right">{m.away ? <TeamBadgeX team={team(m.away.slot)} size={24} /> : <span className="af-muted">Bye</span>}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          )}

          <DemoHealthCard view={view} />
          <DemoAlertsCard view={view} />
        </div>
      </div>

      <DemoRecentTrades view={view} sample={sample} />
      <DemoCreateCta createHref={createHref} testLeagueHref={testLeagueHref} />
    </div>
  )
}

function DemoHealthCard({ view }: { view: DemoLeagueView }) {
  return (
          <section className="af-card p-4" aria-labelledby="demo-health">
            <h2 id="demo-health" className="text-lg font-black">League Health</h2>
            {view.health ? (
              <>
                <p className="mt-2 text-3xl font-black tabular-nums">{view.health.score}<span className="text-base af-muted">/100</span></p>
                <p className="text-sm font-semibold capitalize">{view.health.status.replace('_', ' ')}</p>
                <p className="mt-2 text-sm af-muted">{view.health.summary}</p>
                {view.health.strengths.length ? (
                  <ul className="mt-2 list-disc pl-5 text-sm">{view.health.strengths.map((x) => <li key={x}>{x}</li>)}</ul>
                ) : null}
              </>
            ) : (
              <p className="mt-2 text-sm af-muted">Not enough data yet.</p>
            )}
          </section>
  )
}

function DemoAlertsCard({ view }: { view: DemoLeagueView }) {
  return (
          <section className="af-card p-4" aria-labelledby="demo-alerts">
            <h2 id="demo-alerts" className="text-lg font-black">Alerts</h2>
            <p className="text-xs af-tertiary">Shown here only — the demo never sends emails or push notifications.</p>
            {view.alerts.length === 0 ? (
              <p className="mt-2 text-sm af-muted">No alerts right now.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">{view.alerts.map((a, i) => <li key={i}>• {a.text}</li>)}</ul>
            )}
          </section>
  )
}

/**
 * What the demo shows BELOW the app's own League Home (DemoCoreShell + LeagueHome): the parts the
 * old demo overview had that the real Home has no panel for — every team (with its page, on the live
 * demo), League Health, alerts, recent trades — and the way to start a league.
 */
export function DemoLeagueExtras({ view, sample = false, createHref = '/create-league', testLeagueHref = '/create-league?from=demo' }: { view: DemoLeagueView; sample?: boolean; createHref?: string; testLeagueHref?: string }) {
  return (
    <div className="mt-5 space-y-5" data-testid="demo-league-extras">
      <DemoCreateCta createHref={createHref} testLeagueHref={testLeagueHref} />
      <details className="af-card p-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold">Explore league activity</summary>
        <div className="mt-2 space-y-4">
      {sample ? null : (
        <section className="af-card p-4" aria-labelledby="demo-teams">
          <h2 id="demo-teams" className="text-lg font-black">Teams</h2>
          <p className="text-xs af-tertiary">Open any team to see its roster.</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {view.teams.map((t) => (
              <li key={t.slot} className="af-card-soft p-2"><TeamBadge team={t} size={28} /></li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid gap-5 md:grid-cols-2">
        <DemoHealthCard view={view} />
        <DemoAlertsCard view={view} />
      </div>
      <DemoRecentTrades view={view} sample={sample} />
        </div>
      </details>
    </div>
  )
}

function DemoRecentTrades({ view, sample }: { view: DemoLeagueView; sample: boolean }) {
  const team = (slot: number) => view.teams.find((t) => t.slot === slot)
  const TeamBadgeX = (props: Parameters<typeof TeamBadge>[0]) => <TeamBadge {...props} link={!sample && props.link !== false} />
  return (
    <>
      {sample && view.trades.length === 0 ? null : (
      <section className="af-card p-4" aria-labelledby="demo-recent-trades">
        <div className="flex items-center justify-between">
          <h2 id="demo-recent-trades" className="text-lg font-black">Recent trades</h2>
          {sample ? null : <Link href="/demo/trades" className="text-sm font-semibold" style={{ color: 'var(--color-primary)' }}>All trades</Link>}
        </div>
        {view.trades.length === 0 ? (
          <p className="mt-2 text-sm af-muted">No trades yet.</p>
        ) : (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {view.trades.slice(0, 4).map((t) => (
              <li key={t.key} className="af-card-soft p-3 text-sm">
                <p className="text-xs af-tertiary">{t.date}</p>
                {t.sides.map((sd) => (
                  <div key={sd.slot} className="mt-2">
                    <TeamBadgeX team={team(sd.slot)} size={22} />
                    <p className="mt-1 pl-8 af-muted">gets {sd.received.map((a) => a.name).join(', ') || '—'}</p>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </>
  )
}

function DemoCreateCta({ createHref, testLeagueHref }: { createHref: string; testLeagueHref: string }) {
  return (
      <section className="af-card flex flex-col items-start justify-between gap-3 p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-black">Run your own league like this</h2>
          <p className="text-sm af-muted">Create a league, or start a test league with placeholder managers and try the whole flow solo.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={createHref} className="af-button-primary inline-flex min-h-11 items-center rounded-xl px-5 text-sm font-semibold" data-testid="demo-create-league">Create your own league</Link>
          <Link href={testLeagueHref} className="af-button-secondary inline-flex min-h-11 items-center rounded-xl px-5 text-sm font-semibold" data-testid="demo-create-test-league">Create a test league</Link>
        </div>
      </section>
  )
}

function PlayerRow({ p }: { p: DemoPlayer }) {
  return (
    <li className="flex items-center gap-3 py-2">
      {p.headshotUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.headshotUrl} alt="" width={32} height={32} className="h-8 w-8 rounded-full object-cover" loading="lazy" />
      ) : (
        <span aria-hidden="true" className="inline-block h-8 w-8 rounded-full" style={{ background: 'var(--surface-inset)' }} />
      )}
      <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
      <span className="text-xs af-muted">{[p.position, p.team].filter(Boolean).join(' · ')}</span>
    </li>
  )
}

const demoDetailMessages = defineMessages({
  en: {
    back: '← League',
    starters: 'Starters',
    bench: 'Bench',
    trades: 'Trades',
    noLineup: 'No lineup set.',
    emptyBench: 'Empty bench.',
    noTeamTrades: 'No trades yet.',
    noSeasonTrades: 'No trades yet this season.',
    points: 'PF',
    received: 'got',
    readOnly: 'Demo league · View lineups and trades.',
    tradeDescription: 'Completed trades with real players and demo team names. Trade notes stay private.',
  },
  es: {
    back: '← Liga',
    starters: 'Titulares',
    bench: 'Suplentes',
    trades: 'Intercambios',
    noLineup: 'Aún no hay alineación.',
    emptyBench: 'No hay suplentes.',
    noTeamTrades: 'Aún no hay intercambios.',
    noSeasonTrades: 'Aún no hay intercambios esta temporada.',
    points: 'pts',
    received: 'recibió',
    readOnly: 'Liga de demostración · Consulta alineaciones e intercambios.',
    tradeDescription: 'Intercambios completados con jugadores reales y nombres de equipos de demostración. Las notas son privadas.',
  },
})

export function DemoTeamScreen({ view, team, language }: { view: DemoLeagueView; team: DemoTeam; language?: string }) {
  const m = messagesFor(demoDetailMessages, language)
  const slot = team.slot
  const standing = view.standings.find((s) => s.slot === slot)
  const roster = view.rosters.find((r) => r.slot === slot)
  const trades = view.trades.filter((t) => t.sides.some((s) => s.slot === slot))
  const teamOf = (n: number) => view.teams.find((t) => t.slot === n)

  return (
    <div className="space-y-5 pt-2">
      <Link href="/demo" className="text-sm font-semibold" style={{ color: 'var(--color-primary)' }}>{m.back}</Link>
      <header className="af-card flex items-center justify-between gap-3 p-4">
        <h1 className="sr-only">{team.teamName}</h1>
        <TeamBadge team={team} size={48} link={false} />
        {standing ? (
          <div className="text-right text-sm">
            <p className="text-2xl font-black tabular-nums">{standing.wins}-{standing.losses}{standing.ties ? `-${standing.ties}` : ''}</p>
            <p className="af-muted">#{standing.rank} · {standing.pointsFor.toFixed(1)} {m.points}</p>
          </div>
        ) : null}
      </header>

      <div className="grid gap-5 md:grid-cols-2">
        <section className="af-card p-4">
          <h2 className="text-lg font-black">{m.starters}</h2>
          {roster?.starters.length ? <ul className="mt-1">{roster.starters.map((p, i) => <PlayerRow key={i} p={p} />)}</ul> : <p className="mt-2 text-sm af-muted">{m.noLineup}</p>}
        </section>
        <section className="af-card p-4">
          <h2 className="text-lg font-black">{m.bench}</h2>
          {roster?.bench.length ? <ul className="mt-1">{roster.bench.map((p, i) => <PlayerRow key={i} p={p} />)}</ul> : <p className="mt-2 text-sm af-muted">{m.emptyBench}</p>}
        </section>
      </div>

      <section className="af-card p-4">
        <h2 className="text-lg font-black">{m.trades}</h2>
        {trades.length === 0 ? <p className="mt-2 text-sm af-muted">{m.noTeamTrades}</p> : (
          <ul className="mt-2 space-y-3 text-sm">
            {trades.map((t) => (
              <li key={t.key} className="af-card-soft p-3">
                <p className="text-xs af-tertiary">{t.date}</p>
                {t.sides.map((sd) => (
                  <p key={sd.slot} className="mt-1"><span className="font-semibold">{teamOf(sd.slot)?.teamName}</span> {m.received} {sd.received.map((a) => a.name).join(', ') || '—'}</p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs af-tertiary">{m.readOnly}</p>
    </div>
  )
}

export function DemoTradesScreen({ view, language }: { view: DemoLeagueView; language?: string }) {
  const m = messagesFor(demoDetailMessages, language)
  const team = (slot: number) => view.teams.find((t) => t.slot === slot)
  return (
    <div className="space-y-4 pt-2">
      <h1 className="text-2xl font-black">{m.trades}</h1>
      <p className="text-sm af-muted">{m.tradeDescription}</p>
      {view.trades.length === 0 ? (
        <p className="af-card p-4 text-sm af-muted">{m.noSeasonTrades}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {view.trades.map((t) => (
            <li key={t.key} className="af-card p-4 text-sm">
              <p className="text-xs af-tertiary">{t.date}</p>
              {t.sides.map((sd) => (
                <div key={sd.slot} className="mt-3">
                  <TeamBadge team={team(sd.slot)} size={26} />
                  <ul className="mt-1 pl-9">
                    {sd.received.map((a, i) => (
                      <li key={i}>
                        {a.name}
                        <span className="af-muted">{a.position ? ` · ${a.position}` : ''}{a.team ? ` · ${a.team}` : ''}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
