'use client'

import { LeagueActions } from '@/components/core-app/LeagueActions'
import { PirateProtectedBadge, usePirateRosterProtection } from '@/components/pirate/PirateRosterProtection'
import { isPirateLeague } from '@/lib/pirate/rules'

import { SLEEPER_PROJECTION_TITLE } from '@/lib/redraft/nflRosterOutlookModel'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { UserLeague } from '@/app/dashboard/types'
import type { MatchupBenchPlayer, MatchupCenterPayload, MatchupPlayerSlot } from '@/lib/matchup-center/types'
import { maxWeekForSport } from '@/components/matchup-center/MatchupTabContainer'
import { useLeagueRealtimeRefresh } from '@/hooks/useLeagueRealtimeRefresh'
import { claimRouteRefresh } from '@/components/core-app/routeRefreshClaim'
import { fmt1, formatRecord, initialsOf, pairScoreboard, rowPointTone, shortPlayerName, type ScoreboardRow } from '@/lib/league/native/nativeScreenModels'
import type { NativeBoardGame, NativeBoardSide } from '@/lib/matchup-center/nativeMatchupModel'
import { formatWinProbabilityPercents } from '@/lib/matchup-center/winProbability'
import { isNativeGuillotineLeague } from '@/lib/guillotine/nativeGuillotineScreens'
import { GuillotineMatchupScreen } from './NativeGuillotineScreens'
import { isRotisserieLeagueSettings } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { MessageManagerButton, useLeagueManagerContacts } from './MessageManagerButton'
import { Card, FootballRosterLegend, InjuryFlag, NflDraftDeclarationBadge, PosPill, ScreenHead, Segmented, OpponentRankChip, PlayerAvatar, PlayerNameButton, WeatherChip, rankedOpponentText, useNativePlayerCard } from './NativeScreenParts'
import { pendingFootballDraftDeclarations } from '@/lib/league/collegePro/footballDraftDeclarations'
import { TournamentBracketCard } from './TournamentBracketCard'
import { slotGameState } from '@/lib/league-media/redraftScreens'
import { buildSurvivorMatchupView, type SurvivorMatchupInput } from '@/lib/survivor/survivorMatchupModel'
import { cannotPlay } from '@/lib/core-app/matchupExtrasModel'
import { OpponentLine, RankKey, ReserveList, SeriesCard, StatusPill, WinBar } from '@/components/matchup-shared/MatchupPieces'
import { RedraftScoreBug, RedraftScreen, useRedraftScreen, useRedraftScreenContext } from './RedraftScreenParts'
import { resolveBestBallLeagueState } from '@/lib/bestball/bestBallLeagueState'
import { isSeasonTotalBestBall, ordinal, rankByPoints, weekScoresFromGames, type WeekScore } from '@/lib/bestball/seasonTotalWeek'

/**
 * Matchup — handoff §3, `Matchup.png` / `MobileMatchup.png`.
 *
 * Reads two DB-backed routes: `/api/leagues/[id]/matchup-center` (the viewer's matchup, win
 * probability and the deterministic insight copy) and `/api/leagues/[id]/scoring/matchups` (the
 * week's games, for the league scoreboard). Both answer from the league's own season — its schedule,
 * its bracket and the points its scoring counted (lib/matchup-center/nativeMatchupModel.ts). No
 * provider is called from here and no score is computed client-side.
 *
 * THE WEEK IS THE SERVER'S UNTIL THE MANAGER PICKS ONE. This screen used to start on
 * `league.currentWeek ?? 1`, read once on mount, before the league's week had loaded — so it sat on
 * week 1 all season. It now asks for no week, and the routes answer for the season's current one.
 */
type View = 'mine' | 'league'

/** How many games the scoreboard shows beside "My matchup" before offering the full list. */
const SCOREBOARD_GLANCE_GAMES = 8

function sideLine(rec: MatchupCenterPayload['left']['record'], remaining: number) {
  return (
    <>
      {formatRecord(rec)}
      <span> · {remaining} left to play</span>
    </>
  )
}

/** "vs NYG · Sun 1:00 PM" for a game not started; the feed's own label once it has. */
function slotGameLine(p: MatchupPlayerSlot): string {
  const label = p.gameLabel || (p.gameStatus === 'final' ? 'Final' : '—')
  if (String(p.opponent ?? '').toUpperCase() === 'BYE') return 'Bye week'
  // A daily sport: a club with no game in the week says so, and one with several says how many.
  if (!p.opponent) return p.outlook?.gamesThisWeek === 0 ? 'No games this week' : label
  const games = p.outlook?.gamesThisWeek != null && p.outlook.gamesThisWeek > 1 ? ` · ${p.outlook.gamesThisWeek} games` : ''
  const vs = `${p.outlook?.homeAway === 'away' ? '@' : 'vs'} ${p.opponent}`
  // The clock or kickoff first, then the opponent: a phone cuts the end of the line, and the game state is the part
  // that matters (polish pass, 2026-12-01: "vs SF · Q…" lost the clock).
  if (p.gameStatus !== 'upcoming') return `${label} · ${vs}${games}`
  const k = p.outlook?.kickoffTimeIso ? new Date(p.outlook.kickoffTimeIso) : null
  return k && Number.isFinite(k.getTime()) ? `${k.toLocaleString(undefined, { weekday: 'short', month: games ? 'numeric' : undefined, day: games ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit' })} · ${vs}${games}` : `${vs}${games}`
}

function SlotCell({ p, side, sport, declarations, protectedWeek, shared = false }: { protectedWeek?: number; /** Dynasty: the same status, crest, rank and forecast the Matchup preview draws. */ shared?: boolean; p: MatchupPlayerSlot | null; side: 'left' | 'right'; sport: string | null | undefined; declarations?: ReadonlySet<string> }) {
  const openCard = useNativePlayerCard(sport)
  // Redraft: a live / final dot from the feed's own game state (none for an unknown state).
  const rd = useRedraftScreenContext()
  if (!p) return <div className="nls-player" data-side={side}><strong className="nls-muted">Empty</strong></div>
  const line = slotGameLine(p)
  // On a phone only the clock / kickoff / "Final" shows: "Sun 6:00 PM · @ MIA" did not fit an 84px column, so the
  // left side was cut to "Sun 6:00 …" and the right one ran into the points (polish pass, 2026-12-02).
  const cut = line.indexOf(' · ')
  const o = p.outlook ?? null
  const rank = p.gameStatus === 'final' ? null : o?.opponentRank
  const status = cut > 0
    ? <><span data-clock>{rankedOpponentText(line.slice(0, cut), p.opponent, rank)}</span><span data-vs>{rankedOpponentText(line.slice(cut), p.opponent, rank)}</span></>
    : rankedOpponentText(line, p.opponent, rank)
  // Every sport: the crest comes from the outlook (NFL / NBA) or the team registry, with the
  // abbreviation as the corner chip when neither has an image; initials stand in for a missing photo.
  const media = Boolean(p.headshotUrl || o?.teamLogoUrl || p.team || p.name)
  // The photo's corner badge already names the club, so the line does not say it twice (polish pass, 2026-12-01).
  const team = p.team && !media ? <span data-long>{p.team} · </span> : null
  const bye = String(p.opponent ?? '').toUpperCase() === 'BYE'
  const meta = !shared && o && p.gameStatus !== 'final' && (o.opponentRank || o.weather) ? (
    <span className="nls-pl-meta">
      <OpponentRankChip id={p.playerId} opponent={p.opponent} rank={o.opponentRank} testIdPrefix="matchup" />
      <WeatherChip id={p.playerId} weather={o.weather} testIdPrefix="matchup" />
    </span>
  ) : null
  return (
    <div className="nls-player" data-side={side}>
      <span className="nls-pl" data-media={media || undefined}>
        {media ? <span className="nls-mavatar"><PlayerAvatar name={p.name} headshotUrl={p.headshotUrl} teamLogoUrl={p.teamLogoUrl ?? o?.teamLogoUrl} team={p.team} sport={sport} /></span> : null}
        <span className="nls-pl-text">
          <strong title={p.name}>
            <PlayerNameButton
              name={p.name}
              refAttrs={openCard.refAttrs({ id: p.playerId, name: p.name, position: p.position, team: p.team, imageUrl: p.headshotUrl })}
              onOpen={(el) => openCard({ id: p.playerId, name: p.name, position: p.position, team: p.team, imageUrl: p.headshotUrl }, el)}
            >
              <span className="nls-long">{p.name}</span>
              <span className="nls-short">{shortPlayerName(p.name)}</span>
            </PlayerNameButton>
            {p.playerId && declarations?.has(p.playerId) ? <NflDraftDeclarationBadge /> : null}
            {shared && p.status ? null : <InjuryFlag status={p.injuryStatus} />}
            {protectedWeek ? <PirateProtectedBadge week={protectedWeek} /> : null}
          </strong>
          {shared ? <StatusPill status={p.status} /> : null}
          {/* A player who can't play has no matchup to weigh, as on the preview. */}
          {shared && cannotPlay(p.status) && p.gameStatus !== 'live' && p.gameStatus !== 'final' ? null : shared ? (
            <OpponentLine
              sport={sport}
              club={bye ? null : p.opponent}
              home={o?.homeAway == null ? null : o.homeAway === 'home'}
              position={p.position}
              rank={p.gameStatus === 'final' ? null : o?.opponentRank}
              weather={p.gameStatus === 'final' ? null : o?.weather}
              lead={<small data-live={p.gameStatus === 'live' || undefined}>{bye || !p.opponent ? line : cut > 0 ? line.slice(0, cut) : null}</small>}
            />
          ) : (
          <small data-live={p.gameStatus === 'live' || undefined} data-game={rd ? slotGameState(p.gameStatus) ?? undefined : undefined}>
            {side === 'left' ? <>{team}{status}</> : <>{status}{p.team && !media ? <span data-long> · {p.team}</span> : null}</>}
          </small>
          )}
          {meta}
        </span>
      </span>
    </div>
  )
}

/** A starter's points, with his AF projection beneath until his game is final. */
function SlotPoints({ p, other, side, show, shared = false }: { /** Dynasty: a game not started shows its projection, as the preview does. */ shared?: boolean; p: MatchupPlayerSlot | null; other: MatchupPlayerSlot | null; side: 'left' | 'right'; show: boolean }) {
  if (shared && p && show && p.gameStatus === 'upcoming' && p.hasRealProjection) {
    const ahead = other?.gameStatus === 'upcoming' && other.hasRealProjection ? p.projectedPoints > other.projectedPoints : null
    return (
      <span className="nls-pts" data-side={side} data-projected data-ahead={ahead || undefined}>
        {p.projectedPoints.toFixed(1)}
        <small>proj</small>
      </span>
    )
  }
  const mine = p?.currentPoints ?? 0
  const theirs = other?.currentPoints ?? 0
  const af = p?.afProjectedPoints != null && Number.isFinite(p.afProjectedPoints) ? p.afProjectedPoints : null
  // A team defense: the AF engine projects none, so Sleeper's number is drawn and named as Sleeper's.
  const sleeper = af == null ? p?.outlook?.providerProjection ?? null : null
  const proj = p && show && p.gameStatus !== 'final' ? af ?? sleeper?.points ?? null : null
  return (
    <span className="nls-pts" data-side={side} title={p?.scoreUnavailable ? 'Player score unavailable' : undefined} data-pts={p?.scoreUnavailable || other?.scoreUnavailable ? undefined : rowPointTone(mine, theirs, p?.gameStatus === 'final')}>
      {/* A game not started reads "—", projection or not: "0.0" read as "scored zero" (polish pass, 2026-12-01). */}
      {p && show && !p.scoreUnavailable && p.gameStatus !== 'upcoming' ? mine.toFixed(1) : '—'}
      {proj != null ? (
        <small data-testid={`matchup-proj-${p!.playerId}`} data-source={sleeper ? 'sleeper' : 'allfantasy'} title={sleeper ? SLEEPER_PROJECTION_TITLE : "AF projection in this league's scoring"}>
          {proj.toFixed(1)}{sleeper ? <span className="nls-proj-src"> Sleeper</span> : null}
        </small>
      ) : null}
    </span>
  )
}

type ScreenProps = { league: UserLeague; onSelectTab: (id: string) => void }

/**
 * Your starters who cannot score this week and can still be swapped: out, on injured reserve, suspended, on a bye,
 * or an empty slot. Only a game not yet started counts, because a started game's slot is locked.
 * This is the one thing on the "This week" screen that asks for a tap (simplify plan, league page step 2).
 */
export function startersWhoCannotPlay(starters: ReadonlyArray<MatchupPlayerSlot | null>): string[] {
  const out: string[] = []
  for (const p of starters) {
    if (!p) continue
    if (p.gameStatus !== 'upcoming') continue
    const status = String(p.injuryStatus ?? '').trim()
    const empty = !p.playerId || /^empty$/i.test(p.name)
    const bye = String(p.opponent ?? '').toUpperCase() === 'BYE'
    const hurt = /^(out|o|ir|injured reserve|suspended|sus|susp|pup|na)$/i.test(status)
    if (empty || bye || hurt) out.push(empty ? `An empty ${p.position || 'starter'} slot` : bye ? `${p.name} (bye)` : `${p.name} (${status.length <= 3 ? status.toUpperCase() : status.toLowerCase()})`)
  }
  return out
}

/** Which doors on this screen are open, remembered per league (rule 4: more stays open once opened). */
function useOpenDoors(leagueId: string) {
  const key = `af-week-doors:${leagueId}`
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key)
      setOpen(new Set(raw ? (JSON.parse(raw) as string[]).filter((x) => typeof x === 'string') : []))
    } catch {
      setOpen(new Set())
    }
  }, [key])
  const toggle = useCallback(
    (id: string, isOpen: boolean) => {
      setOpen((prev) => {
        if (prev.has(id) === isOpen) return prev
        const next = new Set(prev)
        if (isOpen) next.add(id)
        else next.delete(id)
        try {
          window.localStorage.setItem(key, JSON.stringify([...next]))
        } catch {
          /* private mode: the door still works, it just is not remembered */
        }
        return next
      })
    },
    [key],
  )
  return { open, toggle }
}

function WeekDoor({ id, label, doors, children }: { id: string; label: string; doors: ReturnType<typeof useOpenDoors>; children: ReactNode }) {
  return (
    <details
      className="nls-card nls-week-door"
      data-testid={`matchup-door-${id}`}
      open={doors.open.has(id)}
      onToggle={(e) => doors.toggle(id, (e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="nls-label nls-fold-summary">{label}</summary>
      <div className="nls-week-door-body">{children}</div>
    </details>
  )
}

export function NativeMatchupScreen(props: ScreenProps) {
  const rd = useRedraftScreen(props.league)
  const state = String(props.league.lifecycleState ?? props.league.status ?? '').toLowerCase()
  if (['setup', 'pre_draft', 'drafting', 'in_progress'].includes(state)) {
    return <RedraftScreen identity={rd}><div className="nls" data-testid="native-matchup-screen">
      <ScreenHead eyebrow="Matchup" title="Your season starts with the draft" />
      <Card label="Matchups are coming" tone="accent">
        <p>Finish the draft to fill your roster and get ready for weekly matchups.</p>
        <div className="nls-actions"><button type="button" className="nls-btn" data-variant="primary" onClick={() => props.onSelectTab('draft')}>Open Draft HQ</button></div>
      </Card>
    </div></RedraftScreen>
  }
  // Survivor has no opponent either: the week is the tribe race, then individual immunity after the merge.
  if (isSurvivorMatchupLeague(props.league)) return <RedraftScreen identity={rd}><SurvivorMatchupScreen {...props} /></RedraftScreen>
  // Guillotine has no opponent: the tab is the week's scores against the chop line.
  if (isNativeGuillotineLeague(props.league)) return <RedraftScreen identity={rd}><GuillotineMatchupScreen {...props} /></RedraftScreen>
  return <RedraftScreen identity={rd}>{isRotisserieLeagueSettings(props.league.settings) ? <RotisserieMatchupScreen {...props} /> : <HeadToHeadMatchupScreen {...props} />}</RedraftScreen>
}

function isSurvivorMatchupLeague(league: UserLeague): boolean {
  const v = String(league.leagueVariant ?? league.leagueType ?? '').toLowerCase()
  return v === 'survivor'
}

/**
 * The Matchup tab of a Survivor league (lib/survivor/survivorMatchupModel.ts): where the viewer's tribe
 * stands in the week's race (or the viewer against the island after the merge), every castaway's week
 * score, who holds immunity, and the viewer's starters with their games. The week's scores are the
 * Survivor summary's — the same numbers the Island tab shows.
 */
function SurvivorMatchupScreen({ league, onSelectTab }: ScreenProps) {
  const rd = useRedraftScreenContext()
  const maxWeek = maxWeekForSport(String(league.sport ?? 'NFL'))
  const [pickedWeek, setPickedWeek] = useState<number | null>(null)
  const [summary, setSummary] = useState<SurvivorMatchupInput | null>(null)
  const [mine, setMine] = useState<MatchupPlayerSlot[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const season = Number(league.season) > 0 ? Number(league.season) : new Date().getFullYear()

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const weekQuery = pickedWeek != null ? `week=${pickedWeek}` : ''
    void Promise.all([
      // `live=1`: the unofficial live totals for an NBA week not final yet (lib/survivor/survivorLiveTribeScores.ts).
      fetch(`/api/leagues/${encodeURIComponent(league.id)}/survivor/summary?live=1${weekQuery ? `&${weekQuery}` : ''}`, { credentials: 'include', cache: 'no-store' }),
      fetch(`/api/leagues/${encodeURIComponent(league.id)}/matchup-center?season=${season}${weekQuery ? `&${weekQuery}` : ''}`, { credentials: 'include', cache: 'no-store' }),
    ])
      .then(async ([s, m]) => {
        if (cancelled) return
        if (!s.ok) throw new Error('summary')
        setSummary((await s.json()) as SurvivorMatchupInput)
        const body = m.ok ? ((await m.json().catch(() => null)) as { payload?: MatchupCenterPayload } | null) : null
        setMine(body?.payload?.left?.starters ?? [])
      })
      .catch(() => { if (!cancelled) setError('The island scores could not be loaded. Try again in a moment.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [league.id, pickedWeek, season])

  const view = summary ? buildSurvivorMatchupView(summary) : null
  const week = pickedWeek ?? view?.week ?? Math.max(1, league.currentWeek ?? 1)
  const goToWeek = (n: number) => setPickedWeek(Math.min(maxWeek, Math.max(1, n)))
  const fmtScore = (n: number | null) => (n == null ? '—' : fmt1(n))

  return (
    <div className="nls" data-testid="native-matchup-screen" data-survivor-matchup="true" data-rd-screen={rd ? 'matchup' : undefined}>
      <ScreenHead
        eyebrow={view?.merged ? 'Survivor · Individual immunity' : 'Survivor · Tribe race'}
        title={`Week ${week}`}
      >
          <>
            <button type="button" className="nls-iconbtn" aria-label="Previous week" disabled={week <= 1 || loading} onClick={() => goToWeek(week - 1)}>
              <ChevronLeft size={18} aria-hidden />
            </button>
            <select className="nls-weeksel" aria-label="Choose a week" data-testid="matchup-week-select" value={week} disabled={loading} onChange={(e) => goToWeek(Number(e.target.value))}>
              {Array.from({ length: maxWeek }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>{`Week ${w}${league.currentWeek != null && w === league.currentWeek ? ' (now)' : ''}`}</option>
              ))}
            </select>
            <button type="button" className="nls-iconbtn" aria-label="Next week" disabled={week >= maxWeek || loading} onClick={() => goToWeek(week + 1)}>
              <ChevronRight size={18} aria-hidden />
            </button>
          </>
      </ScreenHead>
      {error ? <Card label="Island scores" tone="warn"><p>{error}</p></Card> : null}
      {view ? (
        <>
          <Card label="Your week" tone="accent">
            <div className="nls-board-line" data-lead="true" data-testid="survivor-my-score">
              <span>Your score{view.myImmune ? ' · Immune' : ''}</span>
              <span>{fmtScore(view.myScore)}</span>
            </div>
            {view.live ? (
              <div className="nls-board-line" data-testid="survivor-my-live-score">
                <span>Live so far</span>
                <span>{fmtScore(view.myLiveScore)}</span>
              </div>
            ) : null}
            {view.myRank ? (
              <div className="nls-board-line">
                <span>{view.merged ? 'Your place on the island' : 'Your tribe’s place'}</span>
                <span>{`${view.myRank.rank} of ${view.myRank.of}`}</span>
              </div>
            ) : null}
            <p data-testid="survivor-status">{view.status}</p>
            <p className="nls-muted">
              {view.final
                ? 'Final scores.'
                : view.live
                  ? 'Live totals are unofficial and order the race until the week ends. The official score counts each starter once his NBA week is final.'
                  : 'Provisional: scores update as games finish.'}
            </p>
          </Card>
          <Card label={view.merged ? 'The island' : 'Tribe race'}>
            <div data-testid="survivor-tribe-race">
              {view.tribes.map((t) => (
                <div key={t.id} className="nls-survivor-tribe" data-mine={t.mine || undefined} data-attending={t.attending || undefined}>
                  <div className="nls-board-line" data-lead={t.rank === 1}>
                    <span>{view.merged ? t.name : `${t.rank}. ${t.name}`}{t.attending ? ' · Elimination Council' : ''}</span>
                    {view.live ? (
                      <span data-testid="survivor-tribe-live">
                        {fmtScore(t.liveScore)} <small className="nls-muted">live</small>
                      </span>
                    ) : (
                      <span>{fmtScore(t.score)}</span>
                    )}
                  </div>
                  <ul className="nls-survivor-members">
                    {t.members.map((m) => (
                      <li key={m.rosterId} data-mine={m.mine || undefined}>
                        <span>{m.name}{m.mine ? ' (you)' : ''}{m.immune ? ' · Immune' : ''}</span>
                        <span>{fmtScore(view.live ? m.liveScore : m.score)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Card>
          {mine.length > 0 ? (
            <Card label="Your starters" right={<button type="button" className="nls-btn" data-size="sm" onClick={() => onSelectTab('roster')}>Edit my lineup</button>}>
              <div className="nls-survivor-starters">
                {mine.map((p) => (
                  <div key={p.playerId} className="nls-survivor-starter">
                    <SlotCell p={p} side="left" sport={league.sport} />
                    <span className="nls-survivor-pts" data-testid="survivor-starter-points" data-state={p.gameStatus}>
                      {/* Survivor's own points for him this week: final once counted, live as his games land. */}
                      <strong>{p.gameStatus === 'upcoming' ? '—' : fmt1(p.currentPoints)}</strong>
                      <small className="nls-muted">
                        {p.gameStatus === 'final' ? 'Final' : p.gameStatus === 'live' ? 'Live' : ''}
                        {p.afProjectedPoints != null ? `${p.gameStatus === 'upcoming' ? '' : ' · '}Proj ${fmt1(p.afProjectedPoints)}` : ''}
                      </small>
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </>
      ) : loading ? <p className="nls-muted">Loading the island…</p> : null}
    </div>
  )
}

/**
 * Rotisserie has no weekly opponent. Its matchup rows exist only as scoring containers — the engine
 * pins both scores to 0 (`lib/redraft/scoringEngine.ts`) — so the head-to-head screen would show a
 * 0.0 vs 0.0 "matchup" and a win probability for a game nobody plays. Point at the standings instead.
 */
function RotisserieMatchupScreen({ onSelectTab }: ScreenProps) {
  const rd = useRedraftScreenContext()
  return (
    <div className="nls" data-testid="native-matchup-screen" data-rd-screen={rd ? 'matchup' : undefined}>
      <ScreenHead eyebrow="Rotisserie" title="No weekly matchup" />
      <Card label="How this league is decided" tone="accent">
        <p>
          This is a rotisserie league. Every week&apos;s stats add to your season totals, and teams are ranked in each
          category. Your standing is the sum of those category ranks, so there is no opponent to beat this week.
        </p>
        <div className="nls-card-foot">
          <button type="button" className="nls-btn" data-variant="primary" onClick={() => onSelectTab('standings')}>View category standings</button>
          <button type="button" className="nls-btn" onClick={() => onSelectTab('roster')}>Edit my lineup</button>
        </div>
      </Card>
    </div>
  )
}

/**
 * One team in a scoreboard game, Sleeper-style: name and score on top, its AF projection and win chance
 * beneath. A game not started shows a dash for the score, never 0.0, and leads with the projection.
 */
function BoardSide({ side, other, winPct, categories }: { side: NativeBoardSide; other: NativeBoardSide | null; winPct: number | null; categories: boolean }) {
  const pts = side.totalPoints
  const theirs = other?.totalPoints ?? null
  const lead = pts != null && theirs != null && pts > theirs
  const proj = side.projectedPoints
  return (
    <div className="nls-board-side" data-lead={lead || undefined}>
      <div className="nls-board-line" data-lead={lead}>
        <span>{side.teamName}</span>
        <span className="nls-board-score">{pts == null ? '—' : categories ? String(Math.round(pts)) : fmt1(pts)}</span>
      </div>
      {proj != null || winPct != null ? (
        <div className="nls-board-sub">
          <span>
            {proj != null ? <span data-testid="native-scoreboard-proj">Proj {fmt1(proj)}</span> : null}
            {proj != null && winPct != null ? ' · ' : null}
            {winPct != null ? <span data-win={winPct >= 50 || undefined}>{winPct}% win</span> : null}
          </span>
        </div>
      ) : null}
    </div>
  )
}

function HeadToHeadMatchupScreen({ league, onSelectTab }: ScreenProps) {
  const declarations = pendingFootballDraftDeclarations(league.sport, league.settings)
  const rd = useRedraftScreenContext()
  const season = useMemo(() => {
    const n = Number(league.season)
    return Number.isFinite(n) && n > 0 ? n : new Date().getFullYear()
  }, [league.season])
  const maxWeek = maxWeekForSport(String(league.sport ?? 'NFL'))
  // null: the league's current week, which the routes resolve. A number: the week the manager picked.
  const [pickedWeek, setPickedWeek] = useState<number | null>(null)
  // A league that plays several games a week: which of the viewer's games the card shows (1-based).
  const [gameNumber, setGameNumber] = useState(1)
  const [view, setView] = useState<View>('mine')
  const [payload, setPayload] = useState<MatchupCenterPayload | null>(null)
  const [board, setBoard] = useState<ScoreboardRow[]>([])
  const [games, setGames] = useState<NativeBoardGame[] | null>(null)
  const [boardWeek, setBoardWeek] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /*
   * A season-total best ball league (best ball audit item B, 2026-12-04): standings are points, so the week's
   * pairing decides nothing. The screen shows your points and where they rank, this week and this season,
   * instead of "you vs them" and a win probability (lib/bestball/seasonTotalWeek.ts).
   */
  const bestBall = useMemo(() => {
    const row = { ...league, settings: league.settings ?? null }
    return { seasonTotal: isSeasonTotalBestBall(row), lineupSetsItself: resolveBestBallLeagueState(row).lineupSetsItself }
  }, [league])
  const seasonTotal = bestBall.seasonTotal
  const [seasonPoints, setSeasonPoints] = useState<WeekScore[] | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true)
        setError(null)
      }
      const id = encodeURIComponent(league.id)
      const weekQuery = pickedWeek != null ? `&week=${pickedWeek}` : ''
      try {
        const [mRes, bRes, sRes] = await Promise.all([
          fetch(`/api/leagues/${id}/matchup-center?season=${season}${weekQuery}${gameNumber > 1 ? `&game=${gameNumber}` : ''}`, { credentials: 'include', cache: 'no-store' }),
          fetch(`/api/leagues/${id}/scoring/matchups?season=${season}${weekQuery}`, { credentials: 'include', cache: 'no-store' }),
          // A season-total league's season so far: the standings route's points, the order it ranks the league in.
          seasonTotal ? fetch(`/api/leagues/${id}/scoring/standings?season=${season}`, { credentials: 'include', cache: 'no-store' }).catch(() => null) : Promise.resolve(null),
        ])
        if (sRes?.ok) {
          const sJson = (await sRes.json().catch(() => ({}))) as { standings?: Array<{ rosterId?: unknown; pointsFor?: unknown }> }
          setSeasonPoints(
            (sJson.standings ?? [])
              .filter((r): r is { rosterId: string; pointsFor: number } => typeof r.rosterId === 'string' && typeof r.pointsFor === 'number')
              .map((r) => ({ rosterId: r.rosterId, points: r.pointsFor })),
          )
        } else if (seasonTotal && !silent) {
          setSeasonPoints(null)
        }
        const mJson = (await mRes.json().catch(() => ({}))) as { payload?: MatchupCenterPayload; error?: string }
        const bJson = (await bRes.json().catch(() => ({}))) as { week?: number; matchups?: ScoreboardRow[]; games?: NativeBoardGame[] }
        if (!mRes.ok) {
          if (!silent) {
            setPayload(null)
            setError(mJson.error ?? 'We could not load this matchup.')
          }
        } else {
          setPayload(mJson.payload ?? null)
        }
        if (bRes.ok) {
          setBoard(Array.isArray(bJson.matchups) ? bJson.matchups : [])
          setGames(Array.isArray(bJson.games) ? bJson.games : null)
          setBoardWeek(typeof bJson.week === 'number' ? bJson.week : null)
        } else if (!silent) {
          setBoard([])
          setGames(null)
        }
      } catch {
        if (!silent) setError('We could not load this matchup.')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [league.id, season, pickedWeek, gameNumber, seasonTotal],
  )

  // The week on screen: the one picked, else the one the routes answered for.
  const week = pickedWeek ?? payload?.week ?? boardWeek ?? Math.min(maxWeek, Math.max(1, league.currentWeek ?? 1))
  const protections = usePirateRosterProtection(isPirateLeague(league) ? league.id : null, week)
  const protectedWeek = (id?: string | null) => id && protections?.playerIds.has(id) ? protections.week : undefined
  const goToWeek = (next: number) => {
    setGameNumber(1)
    setPickedWeek(Math.min(maxWeek, Math.max(1, next)))
  }

  useEffect(() => {
    void load()
  }, [load])
  useLeagueRealtimeRefresh(league.id, () => void load(true))
  useEffect(() => {
    const ms = payload?.refreshIntervalMs
    if (!ms || !Number.isFinite(ms) || ms <= 0) return
    const t = window.setInterval(() => void load(true), ms)
    // While this screen polls its own scores, the league page's 30-second server re-render stands
    // down (LeagueShell, routeRefreshClaim): the two used to run side by side on every tick.
    const release = claimRouteRefresh()
    return () => {
      window.clearInterval(t)
      release()
    }
  }, [payload?.refreshIntervalMs, load])

  const rows = useMemo(() => {
    if (!payload) return []
    const n = Math.max(payload.left.starters.length, payload.right.starters.length)
    return Array.from({ length: n }, (_, i) => {
      const l = payload.left.starters[i] ?? null
      const r = payload.right.starters[i] ?? null
      return { pos: l?.slotLabel ?? r?.slotLabel ?? l?.position ?? r?.position ?? '—', l, r }
    })
  }, [payload])
  const pairs = useMemo(() => pairScoreboard(board, payload?.left.rosterId ?? null), [board, payload?.left.rosterId])
  const native = payload?.native ?? null
  // A category league's two numbers are categories won: whole numbers, and no points beside a player.
  const categories = native?.scoreUnit === 'categories'
  const showPlayerPoints = native ? native.playerPointsAvailable : true
  const fmtScore = (n: number) => (categories ? String(Math.round(n)) : n.toFixed(1))
  // A week with no game for this team (a bye, or nothing scheduled): no score card for a game nobody plays.
  const noGame = native != null && native.gameCount === 0

  const prob = payload?.winProbabilityLeft
  const left = payload?.left
  const right = payload?.right
  // Your opponent's manager, to message from the matchup. Your own team is never in the contacts.
  const contactFor = useLeagueManagerContacts(league.id)
  const opponentContact = left && right ? contactFor(right.rosterId) ?? contactFor(left.rosterId) : null
  const insight = payload ? (payload.insights.startSit || payload.insights.matchupEdge || '').trim() : ''
  // Season-total: every team's points this week (from the week's games), and your place in it and in the season.
  const weekScores = useMemo(() => (seasonTotal && games ? weekScoresFromGames(games) : []), [seasonTotal, games])
  const myWeek = seasonTotal && left ? rankByPoints(weekScores, left.rosterId) : null
  const mySeason = seasonTotal && left && seasonPoints ? rankByPoints(seasonPoints, left.rosterId) : null
  const weekTable = useMemo(() => {
    if (!seasonTotal || !games) return []
    const names = new Map<string, string>()
    for (const g of games) {
      names.set(g.home.rosterId, g.home.teamName)
      if (g.away) names.set(g.away.rosterId, g.away.teamName)
    }
    return weekScores
      .filter((sc): sc is { rosterId: string; points: number } => sc.points != null)
      .map((sc) => ({ ...sc, teamName: names.get(sc.rosterId) ?? 'Team', rank: rankByPoints(weekScores, sc.rosterId)?.rank ?? 0 }))
      .sort((a, b) => b.points - a.points)
  }, [seasonTotal, games, weekScores])

  const weekControls = (
    <>
      {/* Sleeper pass 3 (owner, 2026-11-28): one matchup, yours. Every game of the week is on the League tab. */}
      <button type="button" className="nls-iconbtn" aria-label="Previous week" disabled={week <= 1 || loading} onClick={() => goToWeek(week - 1)}>
        <ChevronLeft size={18} aria-hidden />
      </button>
      {/* Any week at once: past weeks to review, later weeks for their projections. */}
      <select
        className="nls-weeksel"
        aria-label="Choose a week"
        data-testid="matchup-week-select"
        value={week}
        disabled={loading}
        onChange={(e) => goToWeek(Number(e.target.value))}
      >
        {Array.from({ length: maxWeek }, (_, i) => i + 1).map((w) => (
          <option key={w} value={w}>
            {`Week ${w}${league.currentWeek != null && w === league.currentWeek ? ' (now)' : ''}`}
          </option>
        ))}
      </select>
      <button type="button" className="nls-iconbtn" aria-label="Next week" disabled={week >= maxWeek || loading} onClick={() => goToWeek(week + 1)}>
        <ChevronRight size={18} aria-hidden />
      </button>
    </>
  )

  const boardLine = (name: string, pts: number | null, lead: boolean) => (
    <div className="nls-board-line" data-lead={lead}>
      <span>{name}</span>
      <span>{pts == null ? '—' : categories ? String(Math.round(pts)) : fmt1(pts)}</span>
    </div>
  )
  /*
   * The week's games. Beside "My matchup" the list is a glance, not the whole league: a 36-team league
   * that plays five games a week has 90 games, which pushed the page to nine screens (seen on a real
   * league, 2026-11-19). It shows the first few, the viewer's own first, and a way to the full list.
   */
  // Two teams meeting more than once in a week (a league that plays several games a week) look like
  // the same line repeated; numbering them says why.
  const gameOrdinals = useMemo(() => {
    const out = new Map<string, { n: number; of: number }>()
    if (!games) return out
    const byPair = new Map<string, string[]>()
    for (const g of games) {
      if (!g.away) continue
      const key = [g.home.rosterId, g.away.rosterId].sort().join('|')
      byPair.set(key, [...(byPair.get(key) ?? []), g.id])
    }
    for (const ids of byPair.values()) if (ids.length > 1) ids.forEach((id, i) => out.set(id, { n: i + 1, of: ids.length }))
    return out
  }, [games])
  const boardCard = (limit: number | null, bare = false) => {
    const shown = games && limit != null && games.length > limit ? games.slice(0, limit) : games
    const body = (
    <>
      {games && shown ? (
        games.length ? (
          // One line per game, from the league's own schedule and bracket.
          <>
          <ul className="nls-board" data-testid="native-scoreboard" data-cards="true">
            {shown.map((g) => {
              const hp = g.home.totalPoints
              const ap = g.away?.totalPoints ?? null
              const repeat = gameOrdinals.get(g.id)
              const label = [g.label, repeat ? `Game ${repeat.n} of ${repeat.of}` : null].filter(Boolean).join(' · ')
              const wp = formatWinProbabilityPercents(g.homeWinProbability ?? null)
              return (
                <li key={g.id} data-mine={g.mine || undefined} data-state={g.status}>
                  {label ? <div className="nls-board-label nls-muted">{label}{g.status === 'live' ? <span className="nls-board-live">Live</span> : null}</div> : g.status === 'live' ? <div className="nls-board-label"><span className="nls-board-live">Live</span></div> : null}
                  <BoardSide side={g.home} other={g.away} winPct={wp?.leftPct ?? null} categories={categories} />
                  {wp && g.status !== 'final' ? (
                    <div className="nls-board-wp" role="img" aria-label={`Win chance ${wp.leftPct}% to ${wp.rightPct}%`} data-testid="native-scoreboard-winprob">
                      <span style={{ width: `${wp.leftPct}%` }} data-lead={wp.leftPct >= wp.rightPct || undefined} />
                      <span style={{ width: `${wp.rightPct}%` }} data-lead={wp.rightPct > wp.leftPct || undefined} />
                    </div>
                  ) : null}
                  {g.away ? <BoardSide side={g.away} other={g.home} winPct={wp?.rightPct ?? null} categories={categories} /> : <div className="nls-board-line"><span className="nls-muted">Bye</span><span /></div>}
                </li>
              )
            })}
          </ul>
          {shown.length < games.length ? (
            <div className="nls-card-foot">
              <span className="nls-muted nls-mono">{shown.length} of {games.length} games</span>
              <button type="button" className="nls-btn" data-testid="native-scoreboard-all" onClick={() => setView('league')}>See all {games.length} games</button>
            </div>
          ) : null}
          </>
        ) : (
          <p className="nls-muted">No games are scheduled for week {week}.</p>
        )
      ) : pairs.length ? (
        <ul className="nls-board">
          {pairs.map((p) => {
            const hp = p.home.totalPoints ?? null
            const ap = p.away?.totalPoints ?? null
            return (
              <li key={p.home.rosterId} data-mine={p.mine || undefined}>
                {boardLine(p.home.teamName, hp, hp != null && ap != null && hp > ap)}
                {p.away ? boardLine(p.away.teamName, ap, hp != null && ap != null && ap > hp) : <div className="nls-board-line"><span className="nls-muted">Bye</span><span /></div>}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="nls-muted">Scores appear here once week {week} is scored.</p>
      )}
    </>
    )
    return bare ? body : <Card label={`League scoreboard · Wk ${week}`}>{body}</Card>
  }
  const scoreboard = boardCard(null)
  const scoreboardGlance = boardCard(SCOREBOARD_GLANCE_GAMES)

  // A league that plays more than one game a week: the viewer's other games, each one a tap away.
  const otherGames = native && native.gameCount > 1 ? (
    <Card label={`Your games this week · ${native.gameNumber} of ${native.gameCount}`}>
      <div className="nls-actions" data-testid="native-matchup-games">
        {Array.from({ length: native.gameCount }, (_, i) => (
          <button key={i} type="button" className="nls-btn" data-variant={native.gameNumber === i + 1 ? 'primary' : undefined} aria-pressed={native.gameNumber === i + 1} disabled={loading} onClick={() => setGameNumber(i + 1)}>
            Game {i + 1}
          </button>
        ))}
      </div>
      <ul className="nls-board">
        {native.otherGames.map((g) => (
          <li key={g.id} data-state={g.status}>
            {boardLine(g.home.teamName, g.home.totalPoints, false)}
            {g.away ? boardLine(g.away.teamName, g.away.totalPoints, false) : null}
          </li>
        ))}
      </ul>
    </Card>
  ) : null

  /*
   * League page step 2 (simplify plan, owner 2026-12-05): the current week reads "This week", the eyebrow says the
   * week and your record, and the only thing that asks for a tap is a starter who cannot play. Starters and every
   * matchup of the week are behind doors that stay open once opened.
   */
  const doors = useOpenDoors(league.id)
  const isNow = league.currentWeek != null ? week === league.currentWeek : pickedWeek == null
  const eyebrow = !seasonTotal && left && !noGame ? `Week ${week} · ${formatRecord(left.record)}` : `Week ${week}`
  const cantPlay =
    isNow && payload && left && !seasonTotal && !noGame && !bestBall.lineupSetsItself && payload.matchupStatus !== 'final'
      ? startersWhoCannotPlay(left.starters)
      : []
  /*
   * Dynasty (owner, 2026-12-15): this page and the preview it opens from show the same matchup. The starters
   * are open, not behind a door, and the win bar, the status, the injured reserve list and the history are the
   * preview's own pieces. What this page adds is what only it can do: edit the lineup.
   */
  const shared = !seasonTotal && !rd && isDynastyLeague(league)
  const doored = !seasonTotal && !shared

  const startersCard = payload ? (
    <section className="nls-card nls-card-flush" aria-label="Starters">
      <h3 className="nls-label nls-card-head">Starters</h3>
      {shared && rows.some((r) => r.l?.outlook?.opponentRank || r.r?.outlook?.opponentRank) ? <div className="nls-rankkey"><RankKey /></div> : null}
      {seasonTotal && left?.starters.length ? (
        <ul className="nls-rows" data-testid="season-total-starters">
          {left.starters.map((p, i) => (
            <li key={`${p.position}-${i}`} className="nls-mrow" data-solo="true">
              <PosPill label={p.position ?? '—'} />
              <SlotCell p={p} side="left" sport={league.sport} declarations={declarations} />
              <SlotPoints p={p} other={p} side="left" show={showPlayerPoints} />
            </li>
          ))}
        </ul>
      ) : rows.length ? (
        <ul className="nls-rows">
          {rows.map((row, i) => {
            return (
              <li key={`${row.pos}-${i}`} className="nls-mrow" data-shared={shared || undefined}>
                <SlotCell p={row.l} side="left" sport={league.sport} declarations={declarations} protectedWeek={protectedWeek(row.l?.playerId)} shared={shared} />
                <SlotPoints p={row.l} other={row.r} side="left" show={showPlayerPoints} shared={shared} />
                <span className="nls-matchup-position"><PosPill label={row.pos} /></span>
                <SlotPoints p={row.r} other={row.l} side="right" show={showPlayerPoints} shared={shared} />
                <SlotCell p={row.r} side="right" sport={league.sport} declarations={declarations} protectedWeek={protectedWeek(row.r?.playerId)} shared={shared} />
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="nls-empty">
          {bestBall.lineupSetsItself
            ? `No starters yet for week ${payload.week}. Your best lineup is picked for you; check back once the week is scored.`
            : `No starters yet for week ${payload.week}. Set your lineup, or check back once the week is scored.`}
        </p>
      )}
      <div className="nls-card-foot">
        {/* The redraft score card already says Live / Final; beside the button the word stood alone (2026-12-02). */}
        {rd ? <span /> : <span className="nls-muted nls-mono">{payload.matchupStatus === 'final' ? 'Final' : payload.matchupStatus === 'live' ? 'Live' : 'Upcoming'}</span>}
        {/* A best ball lineup sets itself: there is nothing to edit, only a team to look at. */}
        <button type="button" className="nls-btn" onClick={() => onSelectTab('roster')}>{bestBall.lineupSetsItself ? 'See my team' : 'Edit my lineup'}</button>
      </div>
    </section>
  ) : null
  // Before a game starts the score is the projection, as on the preview: "0.0 vs 0.0" said nothing.
  const preGame = shared && payload?.matchupStatus === 'upcoming' && left != null && right != null && left.projectedTotal > 0 && right.projectedTotal > 0
  const shownScore = (s: typeof left) => (s ? (preGame ? s.projectedTotal : s.totalPoints) : 0)
  const benchCard = !categories && (left?.bench?.players.length || right?.bench?.players.length) ? (
    <BenchSection left={left?.bench ?? null} right={seasonTotal ? null : right?.bench ?? null} sport={league.sport} declarations={declarations} protectedWeek={seasonTotal ? undefined : protectedWeek} />
  ) : null

  const leftLeads = shownScore(left) >= shownScore(right)
  const teamMark = (s: NonNullable<typeof left>) =>
    shared && s.avatarUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className="nls-avatar" src={s.avatarUrl} alt="" />
    ) : (
      <span className="nls-avatar" aria-hidden>{initialsOf(s.teamName)}</span>
    )

  return (
    <div className="nls" data-testid="native-matchup-screen" data-rd-screen={rd ? 'matchup' : undefined} data-dynasty-media={isDynastyLeague(league) || undefined} data-this-week={isNow || undefined}>
      {/* A past or later week's "Week 9" title is hidden on a phone: the week picker under it says the same (2026-12-02). */}
      <ScreenHead eyebrow={eyebrow} title={isNow ? 'This week' : `Week ${week}`}>
        {weekControls}
      </ScreenHead>

      {error ? <p className="nls-error" role="alert">{error}</p> : null}
      {loading && !payload ? <p className="nls-empty" role="status">Loading matchup…</p> : null}
      {/* No team in this league (a commissioner who does not play): the week's games still show. */}
      {!payload && !loading && games?.length ? scoreboard : null}
      {native?.gameLabel ? <p className="nls-overlay" data-testid="native-matchup-round">{native.gameLabel}</p> : null}
      {noGame ? (
        <p className="nls-empty" role="status" data-testid="native-matchup-no-game">
          {native?.bye ? `Your team has a bye in week ${week}.` : `Your team has no game in week ${week}.`}
        </p>
      ) : null}

      {/* Redraft: the broadcast score bug (same payload, same numbers). Every other format: the score card. */}
      {payload && left && right && rd && !noGame && !seasonTotal ? <RedraftScoreBug payload={payload} week={week} /> : null}
      {seasonTotal && payload && left && !noGame ? (
        <Card label={left.teamName}>
          <dl className="nls-stats" data-testid="season-total-week">
            <div className="nls-stat">
              <dt>{`Week ${week}${payload.matchupStatus === 'live' ? ' so far' : ''}`}</dt>
              <dd>
                {fmtScore(left.totalPoints)}
                {myWeek && payload.matchupStatus !== 'upcoming' ? <small data-testid="season-total-week-rank" style={{ display: 'block', marginTop: 6 }}>{`${ordinal(myWeek.rank)} of ${myWeek.of}`}</small> : null}
              </dd>
            </div>
            <div className="nls-stat">
              <dt>Season</dt>
              <dd>
                {mySeason ? fmt1(mySeason.points) : '—'}
                {mySeason ? <small data-testid="season-total-season-rank" style={{ display: 'block', marginTop: 6 }}>{`${ordinal(mySeason.rank)} of ${mySeason.of}`}</small> : null}
              </dd>
            </div>
          </dl>
          <p className="nls-muted">Most points wins. Every team is ranked on total points, so this week&rsquo;s pairing does not count.</p>
        </Card>
      ) : null}
      {payload && left && right && !noGame && opponentContact && !seasonTotal ? (
        <div className="nls-msg-row" data-testid="matchup-message-opponent">
          <MessageManagerButton contact={opponentContact} variant="label" />
        </div>
      ) : null}
      {payload && left && right && !rd && !noGame && !seasonTotal ? (
        <section className="nls-card nls-card-flush" aria-label="Score">
          {payload.conceptOverlay ? <p className="nls-overlay">{payload.conceptOverlay}</p> : null}
          <div className="nls-score">
            <div className="nls-side" data-side="left">
              {teamMark(left)}
              <div className="nls-side-name">
                <strong>{left.teamName}</strong>
                <small>{sideLine(left.record, left.remainingStarters)}</small>
              </div>
            </div>
            <div className="nls-score-mid">
              <div className="nls-score-nums" aria-label={`${left.teamName} ${fmtScore(shownScore(left))}, ${right.teamName} ${fmtScore(shownScore(right))}${preGame ? ' projected' : ''}`}>
                <b data-lead={leftLeads}>{fmtScore(shownScore(left))}</b>
                <span>vs</span>
                <b data-lead={!leftLeads}>{fmtScore(shownScore(right))}</b>
              </div>
              {preGame ? <small className="nls-muted">Projected</small> : null}
            </div>
            <div className="nls-side" data-side="right">
              {teamMark(right)}
              <div className="nls-side-name">
                <strong>{right.teamName}</strong>
                <small>{sideLine(right.record, right.remainingStarters)}</small>
              </div>
            </div>
            <div className="nls-prob">
              {prob != null && shared ? (
                <WinBar pYou={prob} themName={right.teamName} state={payload.matchupStatus} />
              ) : prob != null ? (
                <>
                  <div className="nls-probbar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(prob * 100)} aria-label={`${left.teamName} win probability`}>
                    <span style={{ width: `${(prob * 100).toFixed(1)}%` }} />
                    <span />
                  </div>
                  <p className="nls-probline">
                    AF win prob <b>{Math.round(prob * 100)}%</b>
                    {!left.projectedTotalIncludesFallback && !right.projectedTotalIncludesFallback ? ` · proj ${fmt1(left.projectedTotal)} – ${fmt1(right.projectedTotal)}` : ''}
                  </p>
                </>
              ) : (
                <p className="nls-probline">Win probability needs real projections for every starter.</p>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {payload && !loading && !error && !noGame && !seasonTotal && !cantPlay.length && (
        <LeagueActions screen="matchup" games={games?.length ?? null} final={payload.matchupStatus === 'final'} />
      )}
      {cantPlay.length ? (
        <section className="nls-week-alert" role="alert" data-testid="matchup-cant-play">
          <p className="nls-week-alert-title">
            {cantPlay.length === 1 ? 'One of your starters can\u2019t play this week.' : `${cantPlay.length} of your starters can\u2019t play this week.`}
          </p>
          <p className="nls-week-alert-names">{cantPlay.join(' · ')}</p>
          <button type="button" className="nls-week-alert-btn" data-testid="matchup-set-lineup" onClick={() => onSelectTab('roster')}>
            Set lineup
          </button>
        </section>
      ) : null}

      {/* Divisions-tournament conference leagues, bracket weeks only: the entrant's bracket game. */}
      <TournamentBracketCard leagueId={league.id} settings={league.settings} week={week} />

      {payload ? (
        <div>
          {view === 'mine' ? (
            doored ? (
              <WeekDoor id="lineup" label="Starters and bench" doors={doors}>
                {startersCard}
                {benchCard}
                {league.sport === 'NCAAF' ? <FootballRosterLegend /> : null}
              </WeekDoor>
            ) : (
              <div className={shared ? 'mp-cols' : undefined}>
                <div className={shared ? 'mp-main' : undefined}>
                  {startersCard}
                  {shared && left && right ? <ReserveList reserve={payload.reserve} youName={left.teamName} themName={right.teamName} sport={league.sport} /> : null}
                  {benchCard}
                  {league.sport === 'NCAAF' ? <FootballRosterLegend /> : null}
                </div>
                {shared && left && right && payload.series ? (
                  <div className="mp-side">
                    <SeriesCard series={payload.series} youName={left.teamName} themName={right.teamName} />
                  </div>
                ) : null}
              </div>
            )
          ) : (
            scoreboard
          )}
          {view === 'mine' && !seasonTotal && games?.length ? (
            <WeekDoor id="games" label="Every matchup this week" doors={doors}>
              {boardCard(null, true)}
            </WeekDoor>
          ) : null}
          {view === 'mine' && seasonTotal && weekTable.length ? (
            <Card label={`League points · Wk ${week}`} flush>
              <table className="nls-table" data-testid="season-total-week-table">
                <thead>
                  <tr><th data-align="left" style={{ width: 72 }}>#</th><th data-align="left">Team</th><th>Pts</th></tr>
                </thead>
                <tbody>
                  {(weekTable.length > 12
                    ? [...weekTable.slice(0, 10), ...weekTable.slice(10).filter((r) => r.rosterId === left?.rosterId)]
                    : weekTable
                  ).map((r) => (
                    <tr key={r.rosterId} data-viewer={r.rosterId === left?.rosterId || undefined}>
                      <td data-align="left">{r.rank}</td>
                      <td data-align="left">{r.teamName}</td>
                      <td>{fmtScore(r.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {weekTable.length > 12 ? <p className="nls-table-note">Top 10 of {weekTable.length} teams{myWeek && myWeek.rank > 10 ? ', and you' : ''}.</p> : null}
            </Card>
          ) : null}
          {/*
            The Chimmy edge card and the scoreboard glance went in Sleeper pass 3 (every game is on the League tab).
            Your other games stay: in a league that plays more than once a week, they are how you open game 2.
          */}
          {otherGames}
        </div>
      ) : null}
    </div>
  )
}

type BenchSide = NonNullable<MatchupCenterPayload['left']['bench']>
type BenchSport = ScreenProps['league']['sport']

function BenchPlayerCell({ player, side, sport, declarations, protectedWeek }: { protectedWeek?: number; player: MatchupBenchPlayer | null; side: 'left' | 'right'; sport: BenchSport; declarations?: ReadonlySet<string> }) {
  const openCard = useNativePlayerCard(sport)
  if (!player) return <span className="nls-player" data-side={side} />
  const cardPlayer = { id: player.playerId, name: player.name, position: player.position, team: player.team, imageUrl: player.headshotUrl }
  return (
    <div className="nls-player" data-side={side}>
      <span className="nls-pl">
        <span className="nls-mavatar"><PlayerAvatar name={player.name} headshotUrl={player.headshotUrl} teamLogoUrl={player.teamLogoUrl} team={player.team} sport={sport} /></span>
        <span className="nls-pl-text">
          <strong title={player.name}>
            <PlayerNameButton name={player.name} refAttrs={openCard.refAttrs(cardPlayer)} onOpen={(el) => openCard(cardPlayer, el)}>
              <span className="nls-long">{player.name}</span><span className="nls-short">{shortPlayerName(player.name)}</span>
            </PlayerNameButton>
            {declarations?.has(player.playerId) ? <NflDraftDeclarationBadge /> : null}
            {protectedWeek ? <PirateProtectedBadge week={protectedWeek} /> : null}
          </strong>
          <small>{player.position}{player.team ? <span data-vs>{` · ${player.team}`}</span> : null}</small>
        </span>
      </span>
    </div>
  )
}

/**
 * Each team's bench this week, beside the starters: the points every bench player scored, and their
 * total, which is shown and never counted (owner 2026-11-30: "Bench points are recorded and shown, but
 * do not count toward weekly or daily scoring"). Hosted points leagues only.
 */
function BenchSection({ left, right, sport, declarations, protectedWeek }: { protectedWeek?: (id?: string | null) => number | undefined; left: BenchSide | null; right: BenchSide | null; sport: BenchSport; declarations?: ReadonlySet<string> }) {
  const n = Math.max(left?.players.length ?? 0, right?.players.length ?? 0)
  const pts = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(1))
  // One team only (a season-total best ball league has no opponent to sit beside).
  if (right == null && left) {
    return (
      <section className="nls-card nls-card-flush" aria-label="Bench" data-testid="matchup-bench">
        <h3 className="nls-label nls-card-head">
          <span>Bench</span>
          <span className="nls-muted" title="Bench points are shown, never counted toward the score">{pts(left.total)} pts, not counted</span>
        </h3>
        <ul className="nls-rows">
          {left.players.map((l, i) => (
            <li key={`bench-${i}`} className="nls-mrow" data-bench="true" data-solo="true">
              <span className="nls-muted nls-mono">BN</span>
              <BenchPlayerCell player={l} side="left" sport={sport} declarations={declarations} protectedWeek={protectedWeek?.(l?.playerId)} />
              <span className="nls-mono" style={{ opacity: 0.7, textAlign: 'right' }} data-testid={`bench-points-${l.playerId}`}>{pts(l.points)}</span>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  return (
    <section className="nls-card nls-card-flush" aria-label="Bench" data-testid="matchup-bench">
      <h3 className="nls-label nls-card-head">
        <span>Bench</span>
        <span className="nls-muted" title="Bench points are shown, never counted toward the score">
          {pts(left?.total ?? 0)} · {pts(right?.total ?? 0)} pts, not counted
        </span>
      </h3>
      <ul className="nls-rows">
        {Array.from({ length: n }, (_, i) => {
          const l = left?.players[i] ?? null
          const r = right?.players[i] ?? null
          return (
            <li key={`bench-${i}`} className="nls-mrow" data-bench="true">
              <BenchPlayerCell player={l} side="left" sport={sport} declarations={declarations} protectedWeek={protectedWeek?.(l?.playerId)} />
              <span className="nls-mono" style={{ opacity: 0.7 }} data-testid={l ? `bench-points-${l.playerId}` : undefined}>{l ? pts(l.points) : ''}</span>
              <span className="nls-muted nls-mono">BN</span>
              <span className="nls-mono" style={{ opacity: 0.7, textAlign: 'right' }}>{r ? pts(r.points) : ''}</span>
              <BenchPlayerCell player={r} side="right" sport={sport} declarations={declarations} protectedWeek={protectedWeek?.(r?.playerId)} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

