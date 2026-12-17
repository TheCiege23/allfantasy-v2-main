'use client'

import { useState, type ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import {
  seriesResult,
  statusTone,
  weatherIsBad,
  type CellWeather,
  type MatchupReserve,
  type MatchupSeries,
  type OpponentRank,
  type PlayerStatusTag,
  type ReservePlayer,
  type SeriesSeason,
} from '@/lib/core-app/matchupExtrasModel'
import { matchupPiecesMessages } from '@/lib/core-app/messages/matchupPieces'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { matchupTone } from '@/lib/redraft/nflRosterOutlookModel'
import './matchup-pieces.css'

/**
 * The Matchup tab's shared pieces, drawn by BOTH screens an imported league has: the preview
 * (components/core-app/screens/Matchup.tsx) and the league page (NativeMatchupScreen.tsx).
 *
 * Owner, 2026-12-15: "I need both of these to match each other." One component each for the win bar, the
 * opponent line, why a player is out, the injured reserve list and the history, so they cannot drift.
 *
 * Colours are the /core tokens, which the league workspace uses too. Motion is CSS only, runs once, and
 * is off under prefers-reduced-motion (matchup-pieces.css).
 */

/** Both sides' chance to win, each number under its own end of the bar, and one line on where it comes from. */
export function WinBar({ pYou, themName, state }: { pYou: number; themName: string; state: 'upcoming' | 'live' | 'final' }) {
  const m = useMessages(matchupPiecesMessages)
  const you = Math.round(Math.min(1, Math.max(0, pYou)) * 100)
  const them = 100 - you
  return (
    <div className="mp-win" data-ahead={you > them ? 'you' : you < them ? 'them' : 'even'} data-testid="matchup-win-bar">
      <div className="mp-win-bar" role="img" aria-label={m.winAria(you, themName, them)}>
        <span className="mp-win-you" style={{ width: `${you}%` }} />
      </div>
      <div className="mp-win-ends" aria-hidden>
        <span className="mp-win-end" data-side="you">
          <b>{you}%</b> <i>{m.winYou}</i>
        </span>
        <span className="mp-win-end" data-side="them">
          <i>{themName}</i> <b>{them}%</b>
        </span>
      </div>
      <p className="mp-win-why">{m.winWhy[state]}</p>
    </div>
  )
}

/** Why a player may not play: "IR · Knee", "Questionable · Ankle". The plain meaning is read out and on hover. */
export function StatusPill({ status }: { status: PlayerStatusTag | null | undefined }) {
  const m = useMessages(matchupPiecesMessages)
  if (!status) return null
  const { label, means } = m.status[status.code]
  return (
    <span className="mp-status" data-tone={statusTone(status)} data-code={status.code} title={means}>
      <b>{label}</b>
      {status.detail ? <span> · {status.detail}</span> : null}
      <span className="mp-sr">. {means}</span>
    </span>
  )
}

/** The club he plays: a crest big enough to recognise, its rank against his position in colour, the forecast. */
export function OpponentLine({
  sport,
  club,
  home,
  position,
  rank,
  weather,
  lead,
}: {
  sport: string | null | undefined
  club: string | null | undefined
  home: boolean | null | undefined
  position: string | null | undefined
  rank?: OpponentRank | null
  weather?: CellWeather | null
  /** The kickoff or game state, drawn first. */
  lead?: ReactNode
}) {
  const crest = club ? teamLogoUrl(sport ?? 'NFL', club) : null
  const [failed, setFailed] = useState<string | null>(null)
  if (!club && !lead) return null
  return (
    <div className="mp-opp">
      {lead}
      {club ? (
        <span className="mp-opp-club">
          {crest && crest !== failed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={crest} alt="" width={24} height={24} loading="lazy" onError={() => setFailed(crest)} />
          ) : null}
          <span>
            {home === false ? '@' : 'vs'} {club}
          </span>
        </span>
      ) : null}
      <RankChip club={club} position={position} rank={rank} />
      <ForecastChip weather={weather} />
    </div>
  )
}

export function RankChip({ club, position, rank }: { club: string | null | undefined; position: string | null | undefined; rank?: OpponentRank | null }) {
  const m = useMessages(matchupPiecesMessages)
  const tone = matchupTone(rank)
  if (!rank || !tone) return null
  const pos = position ?? rank.position
  const title = m.rankTitle(club ?? '', m.ordinal(rank.rank), rank.of, pos, rank.allowedPerGame)
  return (
    <span className="mp-rank" data-tone={tone} title={title} data-testid="matchup-rank">
      <span aria-hidden>
        <b>{m.rankTone[tone]}</b> {m.ordinal(rank.rank)}
      </span>
      <span className="mp-sr">
        {m.rankTone[tone]}. {title}
      </span>
    </span>
  )
}

export function ForecastChip({ weather: w }: { weather?: CellWeather | null }) {
  const m = useMessages(matchupPiecesMessages)
  if (!w) return null
  const temp = w.temperatureF != null && Number.isFinite(w.temperatureF) ? `${Math.round(w.temperatureF)}°` : null
  const wind = w.windSpeedMph != null && w.windSpeedMph >= 15 ? m.wind(Math.round(w.windSpeedMph)) : null
  const rain = w.precipChancePct != null && w.precipChancePct >= 50 ? m.rain(Math.round(w.precipChancePct)) : null
  if (!w.indoors && !temp && !wind && !rain) return null
  const detail = w.indoors
    ? m.indoorsTitle
    : [
        w.conditionLabel,
        temp ? `${temp}F` : null,
        w.windSpeedMph != null ? m.wind(Math.round(w.windSpeedMph)) : null,
        w.precipChancePct != null ? m.rain(Math.round(w.precipChancePct)) : null,
      ].filter(Boolean).join(', ')
  return (
    <span className="mp-wx" data-bad={weatherIsBad(w) || undefined} title={`${m.weatherTitle}: ${detail}`} data-testid="matchup-forecast">
      <span aria-hidden>
        {w.symbol} {w.indoors ? m.indoors : [temp, wind ?? rain].filter(Boolean).join(' · ')}
      </span>
      <span className="mp-sr">
        {m.weatherTitle}: {detail}
      </span>
    </span>
  )
}

/** What the rank colours mean, once above the board. */
export function RankKey() {
  const m = useMessages(matchupPiecesMessages)
  return (
    <p className="mp-key" data-testid="matchup-rank-key">
      <span>{m.rankKey}:</span>
      {(['easy', 'even', 'hard'] as const).map((tone) => (
        <span key={tone} className="mp-rank" data-tone={tone}>
          <b>{m.rankTone[tone]}</b>
        </span>
      ))}
    </p>
  )
}

/* ── Injured reserve and taxi ─────────────────────────────────────────── */

type RenderName = (p: ReservePlayer, label: string) => ReactNode

function ReserveRow({ p, sport, renderName }: { p: ReservePlayer; sport: string | null | undefined; renderName?: RenderName }) {
  const m = useMessages(matchupPiecesMessages)
  const [failed, setFailed] = useState(false)
  const name = p.name ?? m.unknownPlayer
  const crest = p.team ? teamLogoUrl(sport ?? 'NFL', p.team) : null
  return (
    <li className="mp-res-row">
      <span className="mp-face">
        {p.imageUrl && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="mp-face-img" src={p.imageUrl} alt="" width={40} height={40} loading="lazy" onError={() => setFailed(true)} />
        ) : (
          <span className="mp-face-img mp-face-none" aria-hidden>
            {initialsFor(name)}
          </span>
        )}
        {crest ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="mp-face-club" src={crest} alt="" width={18} height={18} loading="lazy" />
        ) : null}
      </span>
      <span className="mp-res-text">
        <span className="mp-res-name">{renderName ? renderName(p, name) : name}</span>
        <span className="mp-res-sub">{[p.position, p.team].filter(Boolean).join(' · ')}</span>
      </span>
      <StatusPill status={p.status} />
    </li>
  )
}

function ReserveGroup({
  kind,
  reserve,
  youName,
  themName,
  sport,
  renderName,
}: {
  kind: 'ir' | 'taxi'
  reserve: MatchupReserve
  youName: string
  themName: string
  sport: string | null | undefined
  renderName?: RenderName
}) {
  const m = useMessages(matchupPiecesMessages)
  const slots = kind === 'ir' ? reserve.irSlots : reserve.taxiSlots
  const sides = [
    { key: 'you', name: youName, players: reserve.you[kind] },
    { key: 'them', name: themName, players: reserve.opponent[kind] },
  ]
  return (
    <div className="mp-res-cols" data-testid={`matchup-reserve-${kind}`}>
      {sides.map((s) => (
        <div key={s.key} className="mp-res-col" data-side={s.key}>
          <p className="mp-res-head">
            <span>{s.name}</span>
            {slots != null && slots > 0 ? <span className="mp-num">{m.slotsUsed(s.players.length, slots)}</span> : null}
          </p>
          {s.players.length ? (
            <ul className="mp-res-list">
              {s.players.map((p) => (
                <ReserveRow key={p.playerId} p={p} sport={sport} renderName={renderName} />
              ))}
            </ul>
          ) : (
            <p className="mp-res-none">{kind === 'ir' ? m.noneOnIr : m.noneOnTaxi}</p>
          )}
        </div>
      ))}
    </div>
  )
}

/**
 * Who sits on injured reserve on both sides, under the starters. The taxi squad is the same list folded:
 * it changes nothing this week, so it waits for a tap.
 *
 * Null when the league has neither slot, and neither side holds anyone there.
 */
export function ReserveList({
  reserve,
  youName,
  themName,
  sport,
  renderName,
}: {
  reserve: MatchupReserve | null | undefined
  youName: string
  themName: string
  sport: string | null | undefined
  renderName?: RenderName
}) {
  const m = useMessages(matchupPiecesMessages)
  if (!reserve) return null
  const ir = reserve.you.ir.length + reserve.opponent.ir.length
  const taxi = reserve.you.taxi.length + reserve.opponent.taxi.length
  const showIr = ir > 0 || (reserve.irSlots ?? 0) > 0
  if (!showIr && taxi === 0) return null
  const shared = { reserve, youName, themName, sport, renderName }
  return (
    <section className="mp-card mp-res" aria-label={showIr ? m.reserveTitle : m.taxiTitle} data-testid="matchup-reserve">
      {showIr ? (
        <>
          <header className="mp-card-head">
            <h2>{m.reserveTitle}</h2>
            <p>{m.reserveNote}</p>
          </header>
          <ReserveGroup kind="ir" {...shared} />
        </>
      ) : null}
      {taxi > 0 ? (
        <details className="mp-fold">
          <summary>
            {m.taxiTitle} <span className="mp-num">{taxi}</span>
          </summary>
          <ReserveGroup kind="taxi" {...shared} />
        </details>
      ) : null}
    </section>
  )
}

/* ── History ──────────────────────────────────────────────────────────── */

function SeasonGames({ s, current }: { s: SeriesSeason; current: boolean }) {
  const m = useMessages(matchupPiecesMessages)
  return (
    <li className="mp-hist-season" data-current={current || undefined}>
      <p className="mp-hist-year">
        <b className="mp-num">{s.season}</b>
        {current ? <span>{m.thisSeason}</span> : null}
        <span className="mp-num mp-hist-rec">
          {s.wins}–{s.losses}
          {s.ties ? `–${s.ties}` : ''}
        </span>
      </p>
      <ul className="mp-hist-games">
        {s.games.map((g) => {
          const r = seriesResult(g)
          return (
            <li key={g.week} data-result={r}>
              <span className="mp-hist-mark">{m.result[r]}</span>
              <span className="mp-num mp-hist-score">
                {g.you.toFixed(1)}–{g.them.toFixed(1)}
              </span>
              <span className="mp-hist-when">{g.playoff ? `${m.week(g.week)} · ${m.playoff}` : m.week(g.week)}</span>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

/** The whole series against this manager: who leads, over which seasons, and every game behind it. */
export function SeriesCard({ series, youName, themName }: { series: MatchupSeries | null | undefined; youName: string; themName: string }) {
  const m = useMessages(matchupPiecesMessages)
  if (!series) return null
  const met = series.wins + series.losses + series.ties
  const [recent, older] = [series.seasons.slice(0, 3), series.seasons.slice(3)]
  const lead = series.wins > series.losses ? 'up' : series.wins < series.losses ? 'down' : 'even'
  return (
    <section className="mp-card mp-hist" aria-label={m.historyTitle} data-testid="matchup-series">
      <header className="mp-card-head">
        <h2>{m.historyTitle}</h2>
        <p>{m.historySpan(series.firstSeason, series.lastSeason)}</p>
      </header>
      {met === 0 ? (
        <p className="mp-hist-none">{m.historyNone}</p>
      ) : (
        <>
          <div className="mp-hist-lead" data-lead={lead}>
            <span className="mp-hist-side">
              <b className="mp-num">{series.wins}</b>
              <span>{youName}</span>
            </span>
            <span className="mp-hist-mid">
              <b>{m.historyLead[lead]}</b>
              {series.ties ? <span className="mp-num">{series.wins}–{series.losses}–{series.ties}</span> : null}
              {series.streak ? <span>{m.streak[series.streak.result](series.streak.count)}</span> : null}
            </span>
            <span className="mp-hist-side" data-side="them">
              <b className="mp-num">{series.losses}</b>
              <span>{themName}</span>
            </span>
          </div>
          {met > 1 && series.avgYou != null && series.avgThem != null ? (
            <p className="mp-hist-avg">
              {m.averageScore}{' '}
              <b className="mp-num">
                {series.avgYou.toFixed(1)}–{series.avgThem.toFixed(1)}
              </b>
            </p>
          ) : null}
          <ol className="mp-hist-seasons">
            {recent.map((s) => (
              <SeasonGames key={s.season} s={s} current={s.season === series.currentSeason} />
            ))}
          </ol>
          {older.length ? (
            <details className="mp-fold">
              <summary>{m.olderSeasons(older.length)}</summary>
              <ol className="mp-hist-seasons">
                {older.map((s) => (
                  <SeasonGames key={s.season} s={s} current={false} />
                ))}
              </ol>
            </details>
          ) : null}
          {series.matchedBy === 'teams' && series.firstSeason !== series.lastSeason ? <p className="mp-hist-basis">{m.historyTeams}</p> : null}
        </>
      )}
    </section>
  )
}
