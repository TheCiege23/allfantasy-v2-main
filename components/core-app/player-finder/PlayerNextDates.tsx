'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import type { FinderNextGames } from '@/lib/core-app/finderNextGames'
import { gameDayAndClock } from '@/lib/core-app/kickoffLabel'
import { kickoffText } from '@/lib/core-app/kickoffText'
import type { SectionState } from '@/lib/core-app/leagueHome'
import { playerFinderMessages } from '@/lib/core-app/messages/playerFinder'
import type { PlayerCardGame } from '@/lib/core-app/playerCard'
import { playerCardCopy } from '@/lib/core-app/playerCardCopy'
import { reasonText } from '@/lib/core-app/playerFinderCopy'

/**
 * "Next game" for the sports that play by date (NBA, NHL, MLB, college basketball): the game on now or the
 * next one, then the ones after it by DATE. Football's card (PlayerNextGames.tsx) lists weeks and byes, and
 * these sports have neither.
 *
 * Every time is the US Eastern clock the rest of /core prints; the day follows the reader's language.
 */
export function PlayerNextDates({ state }: { state: SectionState<FinderNextGames> }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(playerFinderMessages)
  const live = state.available ? state.data.live : null
  const games = state.available ? state.data.games : []
  const first = live ?? games[0] ?? null
  const after = (live ? games : games.slice(1)).slice(0, 4)
  const when = first ? gameDayAndClock(first.startTime) : null
  const thisWeek = state.available ? state.data.gamesThisWeek : null

  return (
    <section className="af-pf-block af-pf-next" aria-labelledby="af-pf-next-h" data-live={live ? 'true' : undefined}>
      <h3 className="af-label" id="af-pf-next-h">
        {live ? m.nextPlayingNow : m.nextTitle}
      </h3>
      {!state.available ? <p className="af-pf-unavailable">{reasonText(state.reason, language)}</p> : null}
      {first ? (
        <p className="af-pf-next-game">
          <strong>{versus(first)}</strong>
          {when ? <span className="af-num"> · {live ? m.nextStarted(when.time) : `${kickoffText(when.day, language)} · ${when.time}`}</span> : null}
        </p>
      ) : null}
      {after.length > 0 ? (
        <ol className="af-pf-next-weeks af-pf-next-dates" aria-label={m.nextUpcomingGames}>
          {after.map((g) => {
            const at = gameDayAndClock(g.startTime)
            return (
              <li key={g.startTime} className="af-pf-next-week">
                <span className="af-label">{at ? kickoffText(at.day, language) : '—'}</span>
                <span className="af-num">{versus(g)}</span>
                <span className="af-num af-pf-next-time">{at?.time ?? ''}</span>
              </li>
            )
          })}
        </ol>
      ) : null}
      {thisWeek != null ? <p className="af-pf-next-count">{playerCardCopy(language).gamesThisWeek(thisWeek)}</p> : null}
    </section>
  )
}

function versus(g: PlayerCardGame): string {
  return `${g.home ? 'vs' : '@'} ${g.opponent}`
}
