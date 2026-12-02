'use client'

import { Ghost } from 'lucide-react'
import type { NextChopPickState } from '@/lib/guillotine/nextChopPickStore'

/**
 * The Ghost league (lib/guillotine/nextChopPick.ts `ghostLeagueStandings`): chopped managers' season-long table of
 * "Who's next?" calls, with streaks. A card on the Chop page under the graveyard, for everyone — the survivors
 * read who is calling their chops; a chopped manager sees where they stand. Drawn inside GuillySurvivalBoard
 * (its `afterGraveyard` slot), so it uses that board's card styles.
 *
 * Nothing renders until a chopped manager has made a pick — except for a chopped viewer, who is told how to join.
 */
export function GuillotineGhostLeague({ state }: { state: NextChopPickState | null | undefined }) {
  const ghost = state?.ghost
  if (!state || !ghost) return null
  if (ghost.rows.length === 0 && !state.canPick) return null
  const me = ghost.me
  return (
    <section className="gsb-card" aria-label="Ghost league" data-testid="guillotine-ghost-league">
      <h3 className="gsb-card-head">
        <span>Ghost league</span>
        <span>{ghost.rows.length} {ghost.rows.length === 1 ? 'ghost' : 'ghosts'}</span>
      </h3>
      <p className="gsb-foot gsb-foot-note" style={{ borderTop: 0, paddingTop: 12 }}>
        Chopped managers call the next chop each week. One point a call; a streak is chops called in a row.
      </p>

      {state.canPick ? (
        <p className="gsb-detail" style={{ margin: 0, padding: '4px 18px 0' }} data-testid="guillotine-ghost-me">
          <Ghost aria-hidden style={{ display: 'inline', width: 16, height: 16, marginRight: 6, verticalAlign: '-3px' }} />
          {me
            ? <>You are <b>#{me.rank}</b> of {me.of}{me.streak > 0 ? ` · ${me.streak} in a row` : ''}{me.bestStreak > me.streak ? ` · best ${me.bestStreak}` : ''}</>
            : 'Make a “Who’s next?” pick to join the Ghost league.'}
        </p>
      ) : null}

      {ghost.rows.length ? (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }} data-testid="guillotine-ghost-board">
          <thead>
            <tr style={{ textAlign: 'left', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', opacity: 0.6 }}>
              <th scope="col" style={{ padding: '10px 6px 6px 18px', width: 36 }}>#</th>
              <th scope="col" style={{ padding: '10px 6px 6px' }}>Manager</th>
              <th scope="col" style={{ padding: '10px 6px 6px', textAlign: 'right' }}>Called</th>
              <th scope="col" style={{ padding: '10px 18px 6px 6px', textAlign: 'right' }}>Streak</th>
            </tr>
          </thead>
          <tbody>
            {ghost.rows.map((r) => (
              <tr key={r.rosterId} data-me={r.isMe || undefined} style={{ borderTop: '1px solid var(--gsb-line)', fontWeight: r.isMe ? 700 : undefined }} data-testid={`guillotine-ghost-row-${r.rosterId}`}>
                <td style={{ padding: '8px 6px 8px 18px' }} className="tabular-nums">{r.rank}</td>
                <td style={{ padding: '8px 6px' }}>{r.isMe ? `You · ${r.name}` : r.name}</td>
                <td style={{ padding: '8px 6px', textAlign: 'right' }} className="tabular-nums">{r.correct} of {r.settled}</td>
                <td style={{ padding: '8px 18px 8px 6px', textAlign: 'right' }} className="tabular-nums" title={`Best this season: ${r.bestStreak}`}>
                  {r.streak > 0 ? r.streak : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  )
}
