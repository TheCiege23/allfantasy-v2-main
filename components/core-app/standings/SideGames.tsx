'use client'

import { useMessages } from '@/components/i18n/useMessages'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { standingsBoardMessages } from '@/lib/core-app/messages/standingsScreen'
import type { StandingsBoard } from '@/lib/core-app/standingsModel'

/**
 * Side games, scored from the weekly points the board already holds (`board.sideGames`, see
 * `sideGamesThrough`). Nobody enters anything and nothing is at stake here: it is a scoreboard.
 *
 *  - Last team standing: each week the lowest scorer still in goes out, until one is left.
 *  - Weekly high scores: who has topped the league in a week, and how often.
 *
 * Two short lists, no sideways scroll at 280px. Draws nothing when the board has no side games (too
 * few teams, no scored week, a week still in progress, or a board cached before the field existed).
 */
export function SideGames({ board }: { board: StandingsBoard }) {
  const m = useMessages(standingsBoardMessages)
  const baseId = useHydrationSafeId()
  const games = board.sideGames
  if (!games) return null

  const teamOf = new Map(board.teams.map((t) => [t.rosterId, t]))
  const nameOf = (id: string) => {
    const t = teamOf.get(id)
    return t ? (t.isYou ? m.swapYou(t.name) : t.name) : m.sideUnknownTeam
  }
  const isYou = (id: string) => teamOf.get(id)?.isYou === true

  const { survivor, highScores } = games
  const winner = survivor.alive.length === 1 ? survivor.alive[0]! : null
  // One timeline, oldest week first: who went out, and the weeks nobody did.
  const weeks = [
    ...survivor.out.map((o) => ({ week: o.week, out: o as (typeof survivor.out)[number] | null, reason: null as 'tie' | 'unscored' | null })),
    ...survivor.skipped.map((s) => ({ week: s.week, out: null, reason: s.reason as 'tie' | 'unscored' | null })),
  ].sort((a, b) => a.week - b.week)

  const survivorId = idPart(baseId, 'survivor')
  const highId = idPart(baseId, 'high')

  return (
    <div className="af-stb-side" data-testid="standings-side-games">
      <p className="af-stb-side-note">{m.sideIntro}</p>

      <section className="af-stb-section af-stb-side-game" aria-labelledby={survivorId} data-testid="side-game-survivor">
        <h3 id={survivorId} className="af-label">
          {m.sideSurvivorTitle}
        </h3>
        <p className="af-stb-side-note">{m.sideSurvivorRule}</p>
        <p className="af-stb-side-answer">
          <strong>
            {winner
              ? m.sideSurvivorWinner(nameOf(winner))
              : m.sideSurvivorAlive(survivor.alive.length, survivor.alive.map(nameOf))}
          </strong>
        </p>
        {weeks.length > 0 ? (
          <ol className="af-stb-side-list" aria-label={m.sideSurvivorListLabel}>
            {weeks.map((w) => (
              <li key={w.week} data-you={w.out && isYou(w.out.rosterId) ? 'true' : undefined}>
                <span className="af-stb-side-wk">{m.sideWeek(w.week)}</span>
                {w.out ? (
                  <>
                    <span className="af-stb-side-who">{m.sideOut(nameOf(w.out.rosterId))}</span>
                    <span className="af-stb-side-n af-num">{w.out.points.toFixed(1)}</span>
                  </>
                ) : (
                  <span className="af-stb-side-who af-stb-side-quiet">{w.reason === 'tie' ? m.sideNobodyTie : m.sideNobodyUnscored}</span>
                )}
              </li>
            ))}
          </ol>
        ) : null}
      </section>

      {highScores.length > 0 ? (
        <section className="af-stb-section af-stb-side-game" aria-labelledby={highId} data-testid="side-game-high-scores">
          <h3 id={highId} className="af-label">
            {m.sideHighTitle}
          </h3>
          <p className="af-stb-side-note">{m.sideHighRule}</p>
          <ol className="af-stb-side-list" aria-label={m.sideHighTitle}>
            {highScores.map((h) => (
              <li key={h.rosterId} data-you={isYou(h.rosterId) ? 'true' : undefined}>
                <span className="af-stb-side-who">{nameOf(h.rosterId)}</span>
                <span className="af-stb-side-wk">{m.sideHighWeeks(h.weeks)}</span>
                <span className="af-stb-side-n af-num">{h.weeks.length}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  )
}
