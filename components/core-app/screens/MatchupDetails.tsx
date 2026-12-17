import type { MatchupData } from '@/lib/core-app/matchup'
import './matchup-details.css'

export function ReserveRows({ reserves }: Pick<MatchupData, 'reserves'>) {
  return <>{reserves?.capacity ? (
          <section className="af-mu-ir">
            <h3>Injured reserve <small>Current rosters · No points counted</small></h3>
            {Array.from({ length: reserves.capacity }, (_, i) => (
              <div key={i}>
                <span>{reserves?.you[i] ?? 'Open'}</span>
                <b>IR {i + 1}</b>
                <span>{reserves?.opponent[i] ?? 'Open'}</span>
              </div>
            ))}
          </section>
        ) : null}</>
}

export function SeriesHistory({ headToHead, opponent, season, title }: Pick<MatchupData, 'headToHead'> & {
  opponent: string
  season?: number
  title: string
}) {
  return <>{headToHead ? (
        <section className="af-frame af-mu-series">
          <h2>{title} · {opponent}</h2>
          <p>Seasons with weekly data · {headToHead.seasons?.join(', ') || (season ?? 'Unknown')}</p>
          {headToHead.meetings.length ? (
            <>
              <strong>{headToHead.wins} {headToHead.wins === 1 ? 'win' : 'wins'} · {headToHead.losses} {headToHead.losses === 1 ? 'loss' : 'losses'} · {headToHead.ties} {headToHead.ties === 1 ? 'tie' : 'ties'}</strong>
              <ol>{headToHead.meetings.map(game => (
                <li key={game.season + '-' + game.week}>
                  <span>{game.season} · Week {game.week}</span>
                  <b data-result={Math.sign(game.you - game.them)}>{game.you > game.them ? 'Win' : game.you < game.them ? 'Loss' : 'Tie'}</b>
                  <span className="af-num">{game.you.toFixed(2)} – {game.them.toFixed(2)}</span>
                </li>
              ))}</ol>
            </>
          ) : <strong>No scored meetings found</strong>}
          <p>Your score appears first. The selected week is excluded. Older seasons need linked managers and weekly scores.</p>
        </section>
      ) : null}</>
}
