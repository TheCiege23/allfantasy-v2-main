import { buildYourLeagues } from '@/lib/player-page/yourLeagues'
import { statusKind, type StandingKind } from '@/lib/player-page/standing'
import { isHealthyDesignation, isRuledOut } from './injuryStatus'
import type { LeagueCardAdvice } from './leagueActions'
import type { MoveTone } from './playerMoves'
import type { PlayerDetail } from './playerFinder'

/**
 * His injury status for every start and sit answer on the Player Finder, read the way `/players/<name>` reads it.
 *
 * ⚠ NOT `readiness`, WHICH NAMES THE CHIP. That one calls "Doubtful" a maybe, so a doubtful man on your bench got a
 * filled "Start him" while his public page said to leave him there. A doubtful player is not expected to play.
 * No report at all is `unsure`, never healthy.
 *
 * A word that reading does not know ("I.L.", "Elbow", "Week-To-Week") is never called healthy here: the chip beside
 * his name says he is out or flagged, and "Start him" next to it would argue with it.
 */
export function lineupStanding(status: string | null | undefined, hasReport: boolean): StandingKind {
  if (!hasReport) return 'unsure'
  const kind = statusKind(status)
  if (kind !== 'clear' || isHealthyDesignation(status) || /^\s*available\s*$/i.test(status ?? '')) return kind
  return isRuledOut(status) ? 'out' : 'questionable'
}

/** The same status in `leagueCall`'s terms. `buildYourLeagues` groups the kinds this way too. */
export function lineupTone(standing: StandingKind): MoveTone | null {
  if (standing === 'clear' || standing === 'probable') return 'good'
  if (standing === 'questionable') return 'warn'
  return standing === 'unsure' || standing === 'noFeed' ? null : 'bad'
}

/**
 * What each of the reader's leagues should be told about the open player, for the phone's league cards. Pure.
 *
 * ⚠ THERE IS NO RULE IN HERE. The advice is `buildYourLeagues`, the one `/players/<name>` prints, asked with this
 * screen's own facts. It rests on `leagueCall`, which "Your call, league by league" further down this screen also
 * prints, so the button, that section and the public page give one answer.
 *
 * 🛑 `locked` WITHHOLDS WHAT AF PRO BUYS. A locked viewer is told that a man who will not play has to come out and that a
 * bench player projects higher than a starter, which the free league table already shows, never who to swap.
 */
export function leagueCardAdvice(args: {
  detail: PlayerDetail
  standing: StandingKind
  gameState: 'live' | 'idle' | null
  locked: boolean
  nowIso: string
}): Map<string, LeagueCardAdvice> {
  const { detail, standing, gameState, locked, nowIso } = args
  const view = buildYourLeagues({
    detail,
    facts: {
      sport: detail.player.sport,
      // `idle` already covers a man with no club, and no club is the one way to say it for every sport.
      team: gameState === 'idle' ? null : detail.player.team,
      standing: { kind: standing, wording: null, reason: { kind: 'none' }, reportedAt: null },
      schedule: { state: gameState === 'live' ? 'live' : 'unknown', game: null, next: null, week: null },
    },
    // Only "none at all" is asked of the count here, and the slots answer that.
    leagueCount: detail.leagues.available ? detail.leagues.data.length : 0,
    locked,
    nowIso,
  })
  return new Map(view.state === 'ready' ? view.rows.map((r) => [r.leagueId, { place: r.place, advice: r.advice, act: r.act, doubt: r.doubt, link: r.link, idle: r.idle }]) : [])
}
