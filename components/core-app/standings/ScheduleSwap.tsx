'use client'

import { useState } from 'react'

import { useMessages } from '@/components/i18n/useMessages'
import { idPart, useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { standingsBoardMessages } from '@/lib/core-app/messages/standingsScreen'
import { formatRecord, type Record3, type StandingsBoard } from '@/lib/core-app/standingsModel'

/**
 * Schedule swap: one team's record with every other team's schedule.
 *
 * ⚠ ONE TEAM AT A TIME, NOT THE WHOLE GRID. The full table is teams × teams — 144 cells in a
 * twelve-team league, which on a phone is a sideways scroll nobody reads. The question people ask is
 * about one team ("what would I be with their schedule?"), so this answers it as a short list, best
 * case first, and a select reaches every other team's list.
 *
 * The numbers are `board.scheduleSwap` (see `scheduleSwapThrough`); this only orders and words them.
 * Draws nothing when the board has no swap data — a league with no head-to-head games, records taken
 * from the platform, or a board cached before the field existed.
 */

/** Wins with ties as half, the unit the "wins vs real" column is in. */
function winsOf(r: Record3): number {
  return r.wins + r.ties / 2
}

function gamesOf(r: Record3): number {
  return r.wins + r.losses + r.ties
}

function changeText(diff: number, same: string): string {
  if (Math.abs(diff) < 0.01) return same
  const size = Math.abs(diff)
  return `${diff > 0 ? '+' : '−'}${Number.isInteger(size) ? size : size.toFixed(1)}`
}

export function ScheduleSwap({ board }: { board: StandingsBoard }) {
  const m = useMessages(standingsBoardMessages)
  // Ids that cannot differ between the server and the first client render (hooks/useHydrationSafeId.ts).
  const titleId = useHydrationSafeId()
  const selectId = idPart(titleId, 'team')
  const teams = board.teams
  const [picked, setPicked] = useState<string>(() => teams.find((t) => t.isYou)?.rosterId ?? teams[0]?.rosterId ?? '')

  const swap = board.scheduleSwap
  if (!swap || teams.length < 3) return null
  const team = teams.find((t) => t.rosterId === picked) ?? teams[0]
  const mine = swap[team.rosterId]
  const real = mine?.[team.rosterId]
  if (!mine || !real || gamesOf(real) === 0) return null

  const rows = teams
    .filter((t) => t.rosterId !== team.rosterId)
    .map((t, order) => ({ team: t, order, record: mine[t.rosterId] }))
    .filter((r): r is { team: (typeof teams)[number]; order: number; record: Record3 } => r.record != null && gamesOf(r.record) > 0)
    .map((r) => ({ ...r, diff: winsOf(r.record) - winsOf(real) }))
    .sort((a, b) => b.diff - a.diff || a.record.losses - b.record.losses || a.order - b.order)
  if (rows.length === 0) return null

  const best = rows[0]
  const worst = rows[rows.length - 1]
  const changed = rows.some((r) => Math.abs(r.diff) >= 0.01)

  return (
    <section className="af-stb-section af-stb-swap" aria-labelledby={titleId} data-testid="standings-schedule-swap">
      <h3 id={titleId} className="af-label">
        {m.swapTitle}
      </h3>
      <p className="af-stb-swap-note">{m.swapIntro(Boolean(board.medianGames))}</p>
      <div className="af-stb-swap-pick">
        <label htmlFor={selectId}>{m.swapTeam}</label>
        <select id={selectId} value={team.rosterId} onChange={(e) => setPicked(e.target.value)}>
          {teams.map((t) => (
            <option key={t.rosterId} value={t.rosterId}>
              {t.isYou ? m.swapYou(t.name) : t.name}
            </option>
          ))}
        </select>
      </div>
      <p className="af-stb-swap-answer" aria-live="polite">
        <strong>{m.swapReal(Boolean(team.isYou), team.name, formatRecord(real))}</strong>{' '}
        {changed ? (
          <>
            {best.diff >= 0.01 ? m.swapBest(formatRecord(best.record), best.team.name) : m.swapNoBetter}{' '}
            {worst.diff <= -0.01 ? m.swapWorst(formatRecord(worst.record), worst.team.name) : m.swapNoWorse}
          </>
        ) : (
          m.swapNoChange
        )}
      </p>
      <table className="af-stb-swap-table">
        <caption className="af-sr">{m.swapCaption(team.name)}</caption>
        <thead>
          <tr>
            <th scope="col">{m.swapColSchedule}</th>
            <th scope="col" className="af-stb-swap-n">
              {m.swapColRecord}
            </th>
            <th scope="col" className="af-stb-swap-n">
              {m.swapColChange}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.team.rosterId} data-you={r.team.isYou ? 'true' : undefined}>
              <th scope="row">{r.team.isYou ? m.swapYou(r.team.name) : r.team.name}</th>
              <td className="af-stb-swap-n af-num">{formatRecord(r.record)}</td>
              <td className="af-stb-swap-n af-num" data-sign={r.diff >= 0.01 ? 'pos' : r.diff <= -0.01 ? 'neg' : undefined}>
                {changeText(r.diff, m.swapSame)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
