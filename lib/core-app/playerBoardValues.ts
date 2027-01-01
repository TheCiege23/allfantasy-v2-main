import 'server-only'

import { yahooRosterPlayerId } from '@/lib/league-import/yahoo/yahooRosterPlayerId'
import { boardPlayerValue, isBoardValueSport, loadLeagueValueBoard, type BoardPlayerValue } from '@/lib/sport-values/leagueValueBoard'
import type { LeagueSlot, PlayerMatch } from './playerFinder'

/**
 * What an NBA, NHL, MLB, college basketball or soccer player is worth in each league he is on, for Player
 * Finder's league table. The number is the league's own value board's: the one its trade grades, its Trade
 * Center and his card use. Football keeps the NFL chart (`playerDepth.ts`).
 */
export type PlayerBoardValue = {
  value: number
  unit: BoardPlayerValue['unit']
  /** A dynasty league counts future seasons too, so its number is not on the scale of a one-season league. */
  dynasty: boolean
  /** The schedule is not posted yet (baseball in winter), so the board prices a full season, not what is left. */
  fullSeason: boolean
}
export type PlayerBoardValues = Record<string, PlayerBoardValue>

/** A board that is not cached takes one to two seconds. In a longer list the rest keep a dash. */
export const MAX_BOARD_LEAGUES = 8
const AT_ONCE = 2

/** Never throws. A league with no board or no price for him is left out; 0 means a free agent is as good. */
export async function loadPlayerBoardValues(
  player: Pick<PlayerMatch, 'sport' | 'source' | 'externalId' | 'sleeperId' | 'name'>,
  leagues: ReadonlyArray<Pick<LeagueSlot, 'leagueId' | 'sport' | 'platform' | 'isYours'>>,
  loadBoard: typeof loadLeagueValueBoard = loadLeagueValueBoard,
): Promise<PlayerBoardValues> {
  const out: PlayerBoardValues = {}
  const sport = player.sport.trim().toUpperCase()
  if (!isBoardValueSport(sport)) return out
  const rollingInsightsId = player.source === 'rolling_insights' ? player.externalId : null
  const queue = leagues
    // His sport only: the board matches him by id, and ids repeat across sports.
    .filter((l) => String(l.sport ?? '').trim().toUpperCase() === sport)
    .sort((a, b) => Number(b.isYours) - Number(a.isYours))
    .slice(0, MAX_BOARD_LEAGUES)
  const next = async (): Promise<void> => {
    for (let l = queue.shift(); l; l = queue.shift()) {
      const price = await loadBoard(l.leagueId)
        .then((board) =>
          boardPlayerValue(board, {
            playerId: player.sleeperId ?? rollingInsightsId,
            rosterPlayerId: l!.platform.trim().toLowerCase() === 'yahoo' ? yahooRosterPlayerId(sport, { rollingInsightsId }) : null,
            name: player.name,
          }),
        )
        .catch(() => null)
      if (!price?.available) continue
      const value = Math.round(price.data.dynastyValue ?? price.data.value)
      if (Number.isFinite(value)) out[l.leagueId] = { value, unit: price.data.unit, dynasty: price.data.dynastyValue != null, fullSeason: !price.data.scheduleKnown }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
  return out
}
