'use client'

import { LeagueFinder } from '@/components/core-app/LeagueFinder'
import { noScheduleYet } from '@/lib/league/scheduleState'
import { isNativeGuillotineLeague } from '@/lib/guillotine/nativeGuillotineScreens'
import { GuillotineStandingsScreen } from './NativeGuillotineScreens'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Crown } from 'lucide-react'
import type { StandingsKing } from '@/lib/king-of-the-hill/standingsKing'
import type { UserLeague } from '@/app/dashboard/types'
import { allPlayShare, fitPlayoffFormatToLeague, fmt1, initialsOf, oddsTone, ordinal, powerOrder, readPlayoffFormat, streakTone } from '@/lib/league/native/nativeScreenModels'
import { Card, ScreenHead, Segmented } from './NativeScreenParts'
import { MessageManagerButton, useLeagueManagerContacts } from './MessageManagerButton'
import { SideContestsCard } from './SideContestsCard'
import { PayoutsCard } from './PayoutsCard'
import { groupStandingsByDivision } from '@/lib/league/divisions/leagueDivisions'
import { fetchRedraftPlayoffRuntime, type RedraftPlayoffRuntimeClient } from '@/lib/redraft/client'
import { PaidBadge, usePaidTeamIds } from '@/components/league/dues/PaidBadge'
import { PLAYOFF_RACE_LABEL, bracketColumns, playoffRaceStatus, projectedBracketColumns } from '@/lib/league-media/redraftScreens'
import { RedraftBracket, RedraftScreen, useRedraftScreen } from './RedraftScreenParts'
import { DynastyPostseason } from '@/components/core-app/screens/DynastyPostseason'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { DynastyLotteryCard } from '@/components/dynasty/DynastyLotteryCard'
import { usesDynastyBackground } from '@/lib/league-media/dynastyBackground'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isPirateLeague } from '@/lib/pirate/rules'
import { isBestBallNoPlayoffLeague, noPlayoffChampionRule } from '@/lib/bestball/noPlayoffSeason'
import { seasonHasNoPlayoffs } from '@/lib/redraft/seasonWithoutPlayoffs'

/**
 * Standings & playoffs — handoff §3, `Standings.png` / `MobileStandings.png`.
 *
 * Order and tiebreaks come from `/api/leagues/[id]/scoring/standings` (finalized AF results; the
 * server ranks). Playoff odds are the stored `SeasonForecastSnapshot` for this week
 * (`/api/leagues/[id]/season-forecast`, GET only — this screen never triggers a simulation).
 * Seeds come from `/scoring/playoff-seeds`: for an AllFantasy season, the playoff runtime's own seeding
 * (divisions included), live until the bracket is generated; otherwise `fantasyStanding.playoffSeed`. "Power" is an all-play
 * ranking from the same standings read. All DB reads; no provider call.
 */
type Row = { rosterId: string; /** The season's own id for the team, when the standings come from an AllFantasy season. */ seasonRosterId?: string | null; teamName: string; wins: number; losses: number; ties: number; pointsFor: number; pointsAgainst: number | null; rank: number | null; streak?: string | null; allPlay?: string | null }
type DivisionRow = { key: string; name: string; rosterIds: string[] }
type StandingsData = {
  season: number
  standings: Row[]
  viewerRosterId: string | null
  scoredWeeks: number | null
  scoringMode?: string
  /** The commissioner's divisions; absent or null when the league has none. */
  divisions?: DivisionRow[] | null
  divisionPlayoffRule?: 'top_seeds' | 'guaranteed' | 'none' | null
  /** King of the Hill only: the team wearing the crown. Absent before the first one. */
  king?: StandingsKing | null
  /** Hosted here only: this season has no playoffs, and no bracket was ever made for it. */
  noPlayoffs?: boolean
}
type Forecast = { teamId: string; teamName?: string; playoffProbability: number; byeProbability: number }
type Seed = { rosterId: string; seed: number | null; teamName: string }
type View = 'standings' | 'playoffs' | 'power'

const record = (r: Row) => `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ''}`

export function NativeStandingsScreen(props: { league: UserLeague; isCommissioner: boolean; onSelectTab: (id: string) => void; teams?: ReadonlyArray<{ id: string; teamName: string }> }) {
  // Guillotine has no record and no playoffs: the table is who is still alive, then who was chopped.
  if (isNativeGuillotineLeague(props.league)) return <GuillotineStandingsScreen league={props.league} onSelectTab={props.onSelectTab} />
  return <HeadToHeadStandingsScreen {...props} />
}

function HeadToHeadStandingsScreen({ league, isCommissioner, onSelectTab, teams }: { league: UserLeague; isCommissioner: boolean; onSelectTab: (id: string) => void; teams?: ReadonlyArray<{ id: string; teamName: string }> }) {
  const [view, setView] = useState<View>('standings')
  const [data, setData] = useState<StandingsData | null>(null)
  const [forecast, setForecast] = useState<Forecast[] | null>(null)
  const [seeds, setSeeds] = useState<Seed[]>([])
  const [seedsProjected, setSeedsProjected] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const season = Number(league.season) || new Date().getFullYear()
  const dynasty = usesDynastyBackground(league)
  const week = typeof league.currentWeek === 'number' ? league.currentWeek : null
  // Redraft (lib/league-media/redraftIdentity.ts): the playoff runtime's bracket and its clinched /
  // eliminated split — read only, and only claimed once the bracket is generated (playoffRaceStatus).
  const rd = useRedraftScreen(league)
  /*
   * A Pirate League (Redraft, Keeper or Best Ball) plays its bracket on the same season engine, but it is not
   * a redraft identity: it has its own deck and look. So it never read the playoff runtime, its Playoffs view
   * stayed on the PROJECTED bracket after the title game, and no row ever read "Champion" (2026-12-23).
   */
  const playsBracket = rd != null || (isNativePlatform(league.platform) && isPirateLeague(league))
  const [runtime, setRuntime] = useState<RedraftPlayoffRuntimeClient | null>(null)
  // Who to message for each team row (no button on your own team or one with no AllFantasy manager).
  const contactFor = useLeagueManagerContacts(league.id)
  useEffect(() => {
    if (!playsBracket) return
    let cancelled = false
    fetchRedraftPlayoffRuntime({ leagueId: league.id })
      .then((r) => {
        if (!cancelled) setRuntime(r)
      })
      .catch(() => {
        if (!cancelled) setRuntime(null)
      })
    return () => {
      cancelled = true
    }
  }, [playsBracket, league.id])

  useEffect(() => {
    const ac = new AbortController()
    const id = encodeURIComponent(league.id)
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const [s, f, p] = await Promise.all([
          fetch(`/api/leagues/${id}/scoring/standings?season=${season}`, { signal: ac.signal, cache: 'no-store' }),
          week ? fetch(`/api/leagues/${id}/season-forecast?season=${season}&week=${week}`, { signal: ac.signal, cache: 'no-store' }).catch(() => null) : Promise.resolve(null),
          fetch(`/api/leagues/${id}/scoring/playoff-seeds?season=${season}`, { signal: ac.signal, cache: 'no-store' }).catch(() => null),
        ])
        if (!s.ok) throw new Error()
        setData((await s.json()) as StandingsData)
        const fj = f && f.ok ? ((await f.json().catch(() => null)) as { teamForecasts?: Forecast[] | null } | null) : null
        setForecast(Array.isArray(fj?.teamForecasts) ? fj!.teamForecasts! : null)
        const pj = p && p.ok ? ((await p.json().catch(() => null)) as { seeds?: Seed[]; projected?: boolean } | null) : null
        setSeeds(Array.isArray(pj?.seeds) ? pj!.seeds! : [])
        setSeedsProjected(pj?.projected === true)
      } catch {
        if (!ac.signal.aborted) setError('We could not load standings. Please retry.')
      } finally {
        if (!ac.signal.aborted) setLoading(false)
      }
    })()
    return () => ac.abort()
  }, [league.id, season, week])

  /*
   * Before the first scored week the standings route has no rows, and the League page sat empty. Every team is
   * listed at 0-0 instead (owner, 2026-11-28: "the league page is empty, it should show all the teams"), as
   * Sleeper's pre-draft League tab does. Real standings replace it the moment a week is scored.
   */
  const rows = useMemo(() => {
    const real = [...(data?.standings ?? [])].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
    if (real.length || !teams?.length) return real
    return teams.map((t, i): Row => ({ rosterId: t.id, teamName: t.teamName, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, rank: i + 1, streak: null }))
  }, [data, teams])
  // The format as the bracket runs it: a playoff size larger than the league is the whole league.
  const leagueSize = rows.length || (typeof league.teamCount === 'number' ? league.teamCount : null)
  const format = useMemo(
    () => fitPlayoffFormatToLeague(readPlayoffFormat(league.settings, league.playoffStartWeek ?? null, league.playoffLowerBracket ?? null), leagueSize),
    [league.settings, league.playoffStartWeek, league.playoffLowerBracket, leagueSize],
  )
  const oddsFor = useMemo(() => {
    const byId = new Map((forecast ?? []).map((f) => [f.teamId, f]))
    const byName = new Map((forecast ?? []).filter((f) => f.teamName).map((f) => [String(f.teamName).toLowerCase(), f]))
    return (r: Row) => byId.get(r.rosterId) ?? byName.get(r.teamName.toLowerCase()) ?? null
  }, [forecast])
  /*
   * A season with no playoffs (season-total best ball, Zombie, a tournament): the table and nothing about a bracket. The
   * league answers until the standings load, so the title never changes under the reader; then the server does, because
   * only it knows about a bracket that already exists.
   */
  const noPlayoffs = data ? data.noPlayoffs === true : isNativePlatform(league.platform) && seasonHasNoPlayoffs(league)
  const shown: View = noPlayoffs ? 'standings' : view
  const cut = noPlayoffs ? null : format.teams ?? null
  const byes = noPlayoffs ? 0 : format.byes ?? 0
  const noPlayoffsNote =
    noPlayoffs && isBestBallNoPlayoffLeague(league)
      ? `There are no playoffs: the ${noPlayoffChampionRule(league.settings) === 'points_leader' ? 'points leader' : 'best record'} wins the league. `
      : ''
  const viewer = rows.find((r) => r.rosterId === data?.viewerRosterId) ?? null
  const viewerOdds = viewer ? oddsFor(viewer) : null
  const power = useMemo(() => powerOrder(rows), [rows])
  const anyOdds = rows.some((r) => oddsFor(r) != null)
  const divisionTables = useMemo(() => {
    const list = data?.divisions ?? []
    if (!list.length) return []
    const divisionByRoster = new Map(list.flatMap((d) => d.rosterIds.map((id) => [id, d.key] as const)))
    return groupStandingsByDivision(rows, list.map((d, index) => ({ key: d.key, name: d.name, index })), (id) => divisionByRoster.get(id) ?? null)
  }, [data?.divisions, rows])
  const divisionRuleNote =
    data?.divisionPlayoffRule === 'top_seeds'
      ? 'Division winners make the playoffs and take the top seeds.'
      : data?.divisionPlayoffRule === 'guaranteed'
        ? 'Division winners are guaranteed a playoff spot; seeds follow record.'
        : null

  /*
   * 🛑 THE PLAYOFF RUNTIME SPEAKS IN THE SEASON'S OWN ROSTER IDS, the standings rows in the league
   * page's. Compared directly, no row ever matched a seed: every team of a finished season read
   * "Eliminated", the top seed included, nobody read "Champion", and the bracket never marked the
   * viewer's game (seen on a 36-team league, 2026-11-19). Each row carries its season id for this.
   */
  const seasonIdOf = (r: Row) => r.seasonRosterId ?? r.rosterId
  const race = (r: Row) => (playsBracket ? playoffRaceStatus(runtime, seasonIdOf(r)) : null)
  // The same answer the "Champion" label in the table gives, so the crown and the label cannot disagree.
  const champion = rd ? undefined : (data?.standings ?? []).find((r) => race(r) === 'champion')
  const pirateChampionId = champion ? seasonIdOf(champion) : null
  const bracket = useMemo(() => {
    if (!playsBracket || !runtime?.bracket?.generated || !runtime.bracket.rounds?.length) return []
    const table = data?.standings ?? []
    const names = new Map([...table.map((r) => [r.seasonRosterId ?? r.rosterId, r.teamName] as const), ...(runtime.seeds ?? []).map((sd) => [sd.rosterId, sd.displayName] as const)])
    const viewerRow = table.find((r) => r.rosterId === data?.viewerRosterId)
    return bracketColumns(runtime.bracket.rounds, (id) => names.get(id) ?? null, viewerRow ? viewerRow.seasonRosterId ?? viewerRow.rosterId : data?.viewerRosterId ?? null)
  }, [playsBracket, runtime, data])

  const projectedBracket = useMemo(() => {
    if (!data?.scoredWeeks) return projectedBracketColumns(format, [], null)
    const named = seeds.length ? seeds.map((sd) => sd.teamName) : rows.map((r) => r.teamName)
    const viewerIndex = seeds.length
      ? seeds.findIndex((sd) => sd.rosterId === data?.viewerRosterId)
      : rows.findIndex((r) => r.rosterId === data?.viewerRosterId)
    return projectedBracketColumns(format, named, viewerIndex >= 0 ? viewerIndex + 1 : null)
  }, [data?.scoredWeeks, format, seeds, rows, data?.viewerRosterId])

  const paidIds = usePaidTeamIds(league.id)
  const king = data?.king ?? null
  const kingChip = (r: Row) =>
    king && king.rosterId === r.rosterId ? (
      <span className="nls-chip nls-king" data-tone="gold" data-testid={`native-standings-king-${r.rosterId}`}
        title={king.champion ? `King of the Hill for ${data?.season ?? season}` : king.sinceWeek ? `King of the Hill since week ${king.sinceWeek}` : 'King of the Hill'}>
        <Crown size={12} aria-hidden />King
      </span>
    ) : null
  const teamCell = (r: Row, i: number) => (
    <div className="nls-team">
      <span className="af-paid-wrap"><span className="nls-avatar" aria-hidden>{initialsOf(r.teamName)}</span><PaidBadge show={paidIds.has(r.rosterId)} /></span>
      <strong>{r.teamName}</strong>
      {kingChip(r)}
      {byes > 0 && i < byes ? <span className="nls-chip" data-tone="good">BYE</span> : null}
      {(() => {
        const st = race(r)
        return st ? <span className="nls-chip nls-rd-race" data-tone={st === 'eliminated' ? undefined : st === 'champion' ? 'accent' : 'good'} data-testid={`native-standings-race-${r.rosterId}`}>{PLAYOFF_RACE_LABEL[st]}</span> : null
      })()}
      {r.rosterId === data?.viewerRosterId ? <span className="nls-sr">(your team)</span> : <MessageManagerButton contact={contactFor(r.rosterId, r.seasonRosterId)} />}
    </div>
  )

  const oddsCell = (r: Row) => {
    const o = oddsFor(r)
    if (!o) return <span className="nls-muted">—</span>
    const pct = Math.round(o.playoffProbability)
    return (
      <span className="nls-oddsbar" data-tone={oddsTone(pct)}>
        <span aria-hidden><i style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} /></span>
        <b>{pct}%</b>
      </span>
    )
  }

  const scored = data?.scoredWeeks ?? null

  /*
   * Rotisserie: the server's `pointsFor` is the team's summed category-rank points
   * (`rankRotisserieTeams`) and W–L, PA, streaks, all-play and playoff odds do not exist — there is
   * no opponent and no bracket. Show the one number roto has rather than a table of zeros.
   */
  if (data?.scoringMode === 'roto') {
    return (
      <div className="nls" data-testid="native-standings-screen" data-find-scope="">
        <ScreenHead eyebrow={scored ? `After week ${scored}` : `${season} season`} title="Rotisserie standings" />
        {rows.length > 0 && <LeagueFinder mode="teams" mine={Boolean(viewer)} />}
        <div className="nls-cols">
          <section className="nls-card nls-card-flush" aria-label="Standings">
            {!rows.length && view !== 'playoffs' ? (
              <p className="nls-empty">{noScheduleYet(league) ? 'Standings start after the draft.' : 'Standings appear once the first week is scored.'}</p>
            ) : (
              <>
                <table className="nls-table">
                  <caption className="nls-sr">{season} rotisserie standings</caption>
                  <thead>
                    <tr>
                      <th scope="col" data-align="left">#</th>
                      <th scope="col" data-align="left">Team</th>
                      <th scope="col">Roto pts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.rosterId} data-find-team={r.teamName} data-viewer={r.rosterId === data.viewerRosterId || undefined}>
                        <td data-align="left" className="nls-mono nls-muted">{r.rank ?? i + 1}</td>
                        <td data-align="left">{teamCell(r, Number.POSITIVE_INFINITY)}</td>
                        <td>{fmt1(r.pointsFor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="nls-table-note">
                  Each category ranks every team on season totals: first place earns as many points as there are teams, last earns 1, and tied teams share the average. Rate stats such as FG% come from season totals, not averages, and lower-is-better stats such as turnovers rank fewest first.
                </p>
              </>
            )}
          </section>
          <aside className="nls-aside" aria-label="Your standing">
            <Card label="Your standing" tone="accent">
              {viewer ? (
                <p>You are {ordinal(viewer.rank) ?? 'in the race'} with {fmt1(viewer.pointsFor)} rotisserie points. There are no playoffs: the season-long leader wins the league.</p>
              ) : (
                <p>Your standing appears here once you have a team in this league.</p>
              )}
            </Card>
          </aside>
        </div>
      </div>
    )
  }

  return (
    <RedraftScreen identity={rd}>
    <div className="nls" data-testid="native-standings-screen" data-find-scope="" data-rd-screen={rd ? 'standings' : undefined}>
      <ScreenHead eyebrow={scored ? `After week ${scored}` : `${season} season`} title={noPlayoffs ? 'Standings' : 'Standings & playoffs'}>
        {noPlayoffs ? null : <Segmented label="Standings view" value={view} onChange={setView} options={[{ id: 'standings', label: 'Standings' }, { id: 'playoffs', label: 'Playoffs' }]} />}
      </ScreenHead>

      {error ? <p className="nls-error" role="alert">{error}</p> : null}
      {loading && !data ? <p className="nls-empty" role="status">Loading standings…</p> : null}

      {data && shown !== 'playoffs' && rows.length > 0 && (
        <LeagueFinder mode="teams" key={shown} mine={Boolean(viewer)}
          line={shown === 'standings' && cut != null && cut > 0 && cut < rows.length} />
      )}
      {data ? (
        <div className="nls-cols">
          <section className="nls-card nls-card-flush" aria-label={shown === 'power' ? 'Power rankings' : shown === 'playoffs' ? 'Playoff picture' : 'Standings'}>
            {shown === 'playoffs' && isDynastyLeague(league) ? (
              <DynastyPostseason native leagueId={league.id} week={league.currentWeek} fallback={
                <><p className="nls-table-note">Projected championship bracket</p><RedraftBracket columns={projectedBracket} /></>
              } />
            ) : !rows.length ? (
              <p className="nls-empty">{noScheduleYet(league) ? 'Standings start after the draft.' : 'Standings appear once the first week is scored.'}</p>
            ) : shown === 'standings' ? (
              <>
                <table className="nls-table">
                  <caption className="nls-sr">{season} standings</caption>
                  <thead>
                    <tr>
                      <th scope="col" data-align="left">#</th>
                      <th scope="col" data-align="left">Team</th>
                      <th scope="col">W–L</th>
                      <th scope="col">PF</th>
                      <th scope="col" data-hide="phone">PA</th>
                      <th scope="col" data-hide="phone">Strk</th>
                      {noPlayoffs ? null : <th scope="col" data-align="left"><span className="nls-rd-th-lead">Playoff </span>odds</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <Fragment key={r.rosterId}>
                        {/* Redraft: the playoff line is labelled, not only drawn. */}
                        {rd && cut != null && i === cut && i > 0 ? (
                          <tr className="nls-rd-cutrow" data-testid="native-standings-playoff-line" aria-hidden>
                            <td colSpan={7}><span>Playoff line · top {cut}</span></td>
                          </tr>
                        ) : null}
                        <tr data-find-team={r.teamName} data-find-cut={cut != null && i + 1 === cut || undefined} data-viewer={r.rosterId === data.viewerRosterId || undefined} data-cut={cut != null && i === cut && i > 0 ? true : undefined} data-rd-out={race(r) === 'eliminated' || undefined}>
                          <td data-align="left" className="nls-mono nls-muted">{r.rank ?? i + 1}</td>
                          <td data-align="left">{teamCell(r, i)}</td>
                          <td>{record(r)}</td>
                          <td>{fmt1(r.pointsFor)}</td>
                          <td data-hide="phone" className="nls-muted">{fmt1(r.pointsAgainst)}</td>
                          <td data-hide="phone" data-pts={streakTone(r.streak)}>{r.streak ?? '—'}</td>
                          {noPlayoffs ? null : <td data-align="left">{oddsCell(r)}</td>}
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                {/* Redraft labels its cut line in the table ("PLAYOFF LINE · TOP 6"), so its note only says what the
                    table cannot (2026-11-24, the simplify pass): why the odds are missing. Other formats keep theirs. */}
                {rd ? (
                  !anyOdds && !noPlayoffs ? <p className="nls-table-note">Playoff odds appear after AF runs this week’s forecast.</p> : null
                ) : (
                  <p className="nls-table-note">
                    {noPlayoffsNote}{cut ? `Cyan line = playoff cut (top ${cut}). ` : ''}Order and tiebreaks follow your league&apos;s settings.
                    {!anyOdds && !noPlayoffs ? ' Playoff odds appear after AF runs this week’s forecast.' : ''}
                  </p>
                )}
                {divisionTables.length ? (
                  <div data-testid="native-standings-divisions">
                    {divisionTables.map((group) => (
                      <table key={group.key} className="nls-table" data-testid={`native-standings-division-${group.key}`}>
                        <caption className="nls-division-head">{group.name}</caption>
                        <thead>
                          <tr>
                            <th scope="col" data-align="left">#</th>
                            <th scope="col" data-align="left">Team</th>
                            <th scope="col">W–L</th>
                            <th scope="col">PF</th>
                            <th scope="col" data-hide="phone">Overall</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.rows.map((r) => (
                            <tr key={r.rosterId} data-viewer={r.rosterId === data.viewerRosterId || undefined}>
                              <td data-align="left" className="nls-mono nls-muted">{r.divisionRank}</td>
                              <td data-align="left">
                                <div className="nls-team">
                                  <span className="af-paid-wrap"><span className="nls-avatar" aria-hidden>{initialsOf(r.teamName)}</span><PaidBadge show={paidIds.has(r.rosterId)} /></span>
                                  <strong>{r.teamName}</strong>
                                  {kingChip(r)}
                                  {r.divisionRank === 1 ? <span className="nls-chip" data-tone="good">Leader</span> : null}
                                  {r.rosterId === data.viewerRosterId ? null : <MessageManagerButton contact={contactFor(r.rosterId, r.seasonRosterId)} />}
                                </div>
                              </td>
                              <td>{record(r)}</td>
                              <td>{fmt1(r.pointsFor)}</td>
                              <td data-hide="phone" className="nls-muted">{ordinal(r.rank) ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ))}
                    {divisionRuleNote && !noPlayoffs ? <p className="nls-table-note">{divisionRuleNote}</p> : null}
                  </div>
                ) : null}
              </>
            ) : shown === 'playoffs' && bracket.length ? (
              <>
                <RedraftBracket columns={bracket} championRosterId={rd ? null : pirateChampionId} />
                <p className="nls-table-note">Bracket as generated for this league; scores update as each round is played.</p>
              </>
            ) : shown === 'playoffs' ? (
              <>
                {/*
                  The bracket as the league's playoff settings will run it (owner, 2026-11-28, Sleeper's pre-draft
                  bracket). Every seed is TBD until a week is scored; after that the seeds follow the standings and move
                  after every week, until the playoffs are generated and the real bracket above takes over.
                */}
                <RedraftBracket columns={projectedBracket} />
                <p className="nls-table-note" data-testid="native-standings-projected-note">
                  {scored ? 'Seeds as the standings stand today; they update after every week.' : 'Seeds show as TBD until the first week is scored.'}
                </p>
              </>
            ) : (
              <>
                <table className="nls-table">
                  <caption className="nls-sr">Power rankings</caption>
                  <thead>
                    <tr>
                      <th scope="col" data-align="left">#</th>
                      <th scope="col" data-align="left">Team</th>
                      <th scope="col">All-play</th>
                      <th scope="col" data-hide="phone">Win %</th>
                      <th scope="col">PF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {power.map((r, i) => {
                      const share = allPlayShare(r.allPlay)
                      return (
                        <tr key={r.rosterId} data-find-team={r.teamName} data-viewer={r.rosterId === data.viewerRosterId || undefined}>
                          <td data-align="left" className="nls-mono nls-muted">{i + 1}</td>
                          <td data-align="left">{teamCell(r, Number.POSITIVE_INFINITY)}</td>
                          <td>{r.allPlay ?? '—'}</td>
                          <td data-hide="phone">{share != null ? `${Math.round(share * 100)}%` : '—'}</td>
                          <td>{fmt1(r.pointsFor)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <p className="nls-table-note">Power = all-play record (every team against every other team, every week), then points for. It removes schedule luck.</p>
              </>
            )}
          </section>

          {/*
            Sleeper pass 4 (owner, 2026-11-28): the side column held five cards. "Your path" repeated the table's own
            odds column; the playoff format belongs with the Playoffs view; the rest are folded into one row.
          */}
          <aside className="nls-aside" aria-label="League extras">
            {shown === 'playoffs' ? (
              <Card label="Playoff format">
                <dl className="nls-dl">
                  <div><dt>Teams</dt><dd className="nls-mono">{format.playIn ? `${format.playIn.qualifiers} + play-in · ${format.playIn.games.map(([a, b]) => `#${a} v #${b}`).join(', ')}` : format.teams != null ? `${format.teams}${format.byes ? ` · ${format.byes} byes` : ''}` : 'League default'}</dd></div>
                  <div><dt>Weeks</dt><dd className="nls-mono">{format.startWeek != null ? (format.weeks ? `${format.startWeek} – ${format.startWeek + format.weeks - 1}` : `From ${format.startWeek}`) : 'League default'}</dd></div>
                  <div><dt>Reseeding</dt><dd>{format.reseed === true ? 'Each round' : format.reseed === false ? 'Fixed bracket' : 'League default'}</dd></div>
                  <div><dt>Lower bracket</dt><dd>{format.consolation === 'toilet_bowl' ? 'Toilet bowl' : format.consolation === 'consolation' ? 'Consolation bracket' : format.consolation === 'none' ? 'None' : 'League default'}</dd></div>
                </dl>
                {isCommissioner ? <button type="button" className="nl-text-link" onClick={() => onSelectTab('settings')}>Edit in Commissioner</button> : null}
              </Card>
            ) : null}
            {dynasty ? <DynastyLotteryCard leagueId={league.id} leagueName={league.name} /> : null}
            <SideContestsCard leagueId={league.id} />
            <PayoutsCard leagueId={league.id} />
          </aside>
        </div>
      ) : null}
    </div>
    </RedraftScreen>
  )
}
