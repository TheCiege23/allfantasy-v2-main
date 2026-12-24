'use client'

import type { ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { FallbackImg } from '@/components/core-app/FallbackImg'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import { seriesResult, seriesSummary, type MatchupReserves, type ReservePlayer, type SeriesMeeting } from '@/lib/core-app/dynastyMatchup'
import type { MatchupData } from '@/lib/core-app/matchup'
import { matchupDetailsMessages, statusLabel } from '@/lib/core-app/messages/matchupDetails'
import { playerStatusCode, shortReason, statusTone } from '@/lib/core-app/playerStatusTag'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import './matchup-details.css'

type RenderName = (player: ReservePlayer, name: string) => ReactNode

function ParkedPlayer({ player, sport, renderName }: { player: ReservePlayer; sport: string; renderName?: RenderName }) {
  const m = useMessages(matchupDetailsMessages)
  const name = player.name ?? m.unknownPlayer(player.id)
  const crest = player.team ? teamLogoUrl(sport, player.team) : null
  const code = playerStatusCode(player.status)
  const reason = shortReason(player.detail, player.status)
  const initials = <span aria-hidden>{initialsFor(player.name)}</span>
  return (
    <li>
      <span className="af-mu-ir-face">
        {player.imageUrl ? <FallbackImg src={player.imageUrl} alt="" width={40} height={40} fallback={initials} /> : initials}
        {crest ? <FallbackImg data-club="" src={crest} alt="" width={18} height={18} fallback={null} /> : null}
      </span>
      <span className="af-mu-ir-who">
        <b>{renderName ? renderName(player, name) : <PlayerName sport={sport} sleeperId={player.sleeperId ?? null} name={name}
          position={player.position ?? null} team={player.team ?? null} imageUrl={player.imageUrl ?? null} />}</b>
        <small>{[player.position, player.team].filter(Boolean).join(' · ')}</small>
      </span>
      {player.status ? (
        <em data-tone={code ? statusTone(code) : 'risk'}>{statusLabel(player.status, code, m)}{reason ? ` · ${reason}` : ''}</em>
      ) : null}
    </li>
  )
}

type ReserveProps = {
  reserves: MatchupReserves | null | undefined
  you?: string | null
  opponent?: string | null
  sport?: string | null
  renderName?: RenderName
}

/**
 * Who each team has on injured reserve, under the starters. The taxi squad is the same list, folded: it
 * changes nothing this week. Everyone is listed, including a team over its limit.
 */
export function ReserveRows({ reserves, you, opponent, sport, renderName }: ReserveProps) {
  const m = useMessages(matchupDetailsMessages)
  // A page left open across a release can still hold the older, name-only shape.
  if (!Array.isArray(reserves?.you?.ir) || !Array.isArray(reserves?.opponent?.ir)) return null
  const sides = [
    { key: 'you', name: you || m.you, side: reserves.you },
    { key: 'opponent', name: opponent || m.opponent, side: reserves.opponent },
  ]
  const lists = (kind: 'ir' | 'taxi', slots: number | null) => (
    <div className="af-mu-ir-sides" data-kind={kind}>
      {sides.map(({ key, name, side }) => (
        <div key={key} data-side={key}>
          <p><span>{name}</span>{slots ? <small>{m.slotsUsed(side[kind].length, slots)}</small> : null}</p>
          {side[kind].length ? (
            <ul>{side[kind].map(p => <ParkedPlayer key={p.id} player={p} sport={sport ?? 'NFL'} renderName={renderName} />)}</ul>
          ) : <p data-empty>{m.nobody}</p>}
        </div>
      ))}
    </div>
  )
  const count = (kind: 'ir' | 'taxi') => reserves.you[kind].length + reserves.opponent[kind].length
  const showIr = count('ir') > 0 || (reserves.irSlots ?? 0) > 0
  const taxi = count('taxi')
  if (!showIr && !taxi) return null
  return (
    <section className="af-mu-ir" aria-label={showIr ? m.reserveTitle : m.taxiTitle}>
      {showIr ? <>
        <h3>{m.reserveTitle} <small>{m.reserveNote}</small></h3>
        {lists('ir', reserves.irSlots)}
      </> : null}
      {taxi ? (
        <details>
          <summary>{m.taxiTitle} <small>{m.taxiCount(taxi)}</small></summary>
          {lists('taxi', reserves.taxiSlots)}
        </details>
      ) : null}
    </section>
  )
}

function SeasonGames({ season, games, wins, losses, ties, current }: {
  season: number; games: SeriesMeeting[]; wins: number; losses: number; ties: number; current: boolean
}) {
  const m = useMessages(matchupDetailsMessages)
  const word = { W: m.won, L: m.lost, T: m.tied }
  return (
    <li data-current={current || undefined}>
      <h3>{season}{current ? <small>{m.thisSeason}</small> : null}<b className="af-num">{wins}–{losses}{ties ? `–${ties}` : ''}</b></h3>
      <ol>{games.map((game, i) => {
        const result = seriesResult(game)
        return (
          <li key={i}>
            <b data-result={result}>{word[result]}</b>
            <span className="af-num">{game.you.toFixed(2)} – {game.them.toFixed(2)}</span>
            <small>{m.week(game.week)}{game.playoff ? ` · ${m.playoffs}` : ''}</small>
          </li>
        )
      })}</ol>
    </li>
  )
}

/** The whole series against this manager: who leads, the run you are on, and every game by season. */
export function SeriesHistory({ headToHead, opponent, season, title }: Pick<MatchupData, 'headToHead'> & {
  opponent: string
  season?: number
  title: string
}) {
  const m = useMessages(matchupDetailsMessages)
  if (!headToHead) return null
  const { wins, losses, ties, meetings } = headToHead
  const { seasons, streak, average } = seriesSummary(meetings)
  const lead = wins > losses ? 'up' : wins < losses ? 'down' : 'even'
  const list = (part: typeof seasons) => (
    <ol className="af-mu-seasons">{part.map(s => <SeasonGames key={s.season} {...s} current={s.season === season} />)}</ol>
  )
  const onFile = headToHead.seasons?.length ? headToHead.seasons : seasons.map(s => s.season).reverse()
  return (
    <section className="af-frame af-mu-series">
      <h2>{title} · {opponent}</h2>
      {meetings.length ? <>
        <div className="af-mu-series-lead" data-lead={lead}>
          <strong className="af-num">{wins}–{losses}</strong>
          <p>
            <b>{lead === 'up' ? m.leadUp : lead === 'down' ? m.leadDown : m.leadEven}</b>
            {ties ? <span>{m.ties(ties)}</span> : null}
            {streak ? <span>{streak.result === 'W' ? m.streakW(streak.count) : streak.result === 'L' ? m.streakL(streak.count) : m.streakT}</span> : null}
          </p>
          {average ? <p data-average><span>{m.average}</span><b className="af-num">{average.you.toFixed(1)} – {average.them.toFixed(1)}</b></p> : null}
        </div>
        {list(seasons.slice(0, 3))}
        {seasons.length > 3 ? <details><summary>{m.older(seasons.length - 3)}</summary>{list(seasons.slice(3))}</details> : null}
      </> : <p>{m.seriesNone}</p>}
      {onFile.length ? <p>{m.seriesBasis(onFile.join(', '))}</p> : null}
    </section>
  )
}
