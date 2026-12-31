import type { LeagueImpact } from './playerImpact'
import type { PlayerDetail } from './playerFinder'

/** What stands where his projection was. A loader's reason, so it is translated with the others (`reasonText`). */
export const NOT_PLAYING_REASON = 'he is not expected to play'

const gone = { available: false as const, reason: NOT_PLAYING_REASON }

function sitsOut(impact: LeagueImpact): LeagueImpact {
  return {
    ...impact,
    afPoints: impact.afPoints.available ? gone : impact.afPoints,
    replacements: impact.replacements.available
      ? { available: true, data: impact.replacements.data.map((o) => ({ ...o, delta: o.afPoints })) }
      : impact.replacements,
    startOver: impact.startOver && { ...impact.startOver, delta: -impact.startOver.afPoints },
  }
}

/**
 * The open player, once we know he will not play (ruled out, doubtful, no game this week, no club).
 *
 * 🛑 THE FEED KEEPS THE PROJECTION HE HAD. Left alone, a man who was out still showed 11.1 points in one league, "+6.4"
 * for the free agent who takes his place, and a free agent projected below that old number was not offered at all. He
 * scores nothing, so his own numbers go, and everybody else is compared with zero.
 *
 * Doing it twice changes nothing. Both screens that advise on him start here (PlayerFinder.tsx, yourLeagues.ts).
 */
export function withoutHisPoints(detail: PlayerDetail): PlayerDetail {
  return {
    ...detail,
    projection: detail.projection.available ? gone : detail.projection,
    ...(detail.afProjection ? { afProjection: detail.afProjection.available ? gone : detail.afProjection } : {}),
    impact: detail.impact.available ? { available: true, data: detail.impact.data.map(sitsOut) } : detail.impact,
    recommendedMoves: detail.recommendedMoves.available
      ? {
          available: true,
          data: detail.recommendedMoves.data.map((move) => ({
            ...move,
            affectedProjection: 0,
            freeAgents: move.freeAgents.map((f) => ({ ...f, delta: f.projectedPoints })),
          })),
        }
      : detail.recommendedMoves,
  }
}
