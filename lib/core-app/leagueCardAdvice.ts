import { buildYourLeagues } from '@/lib/player-page/yourLeagues'
import type { StandingKind } from '@/lib/player-page/standing'
import type { LeagueCardAdvice } from './leagueActions'
import type { MoveTone } from './playerMoves'
import type { PlayerDetail } from './playerFinder'

/**
 * What each of the reader's leagues should be told about the open player, for the phone's league cards. Pure.
 *
 * ⚠ THERE IS NO RULE IN HERE. The advice is `buildYourLeagues`, the one `/players/<name>` prints, asked with this
 * screen's own facts. It rests on `leagueCall`, which "Your call, league by league" further down this screen also
 * prints, so the button, that section and the public page give one answer.
 *
 * 🛑 `locked` WITHHOLDS WHAT AF PRO BUYS. A locked viewer is told that a ruled-out man has to come out and that a
 * bench player projects higher than a starter, which the free league table already shows, never who to swap.
 */
export function leagueCardAdvice(args: {
  detail: PlayerDetail
  readinessTone: MoveTone | null
  gameState: 'live' | 'idle' | null
  locked: boolean
  nowIso: string
}): Map<string, LeagueCardAdvice> {
  const { detail, readinessTone, gameState, locked, nowIso } = args
  const kind: StandingKind = readinessTone === 'bad' ? 'out' : readinessTone === 'warn' ? 'questionable' : readinessTone === 'good' ? 'clear' : 'unsure'
  const view = buildYourLeagues({
    detail,
    facts: {
      sport: detail.player.sport,
      // `idle` already covers a man with no club, and no club is the one way to say it for every sport.
      team: gameState === 'idle' ? null : detail.player.team,
      standing: { kind, wording: null, reason: { kind: 'none' }, reportedAt: null },
      schedule: { state: gameState === 'live' ? 'live' : 'unknown', game: null, next: null, week: null },
    },
    // Only "none at all" is asked of the count here, and the slots answer that.
    leagueCount: detail.leagues.available ? detail.leagues.data.length : 0,
    locked,
    nowIso,
  })
  return new Map(view.state === 'ready' ? view.rows.map((r) => [r.leagueId, { place: r.place, advice: r.advice, act: r.act, doubt: r.doubt, link: r.link }]) : [])
}
