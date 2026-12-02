'use client'

import type { RedemptionView } from '@/lib/guillotine/redemptionLoad'

function pts(n: number): string {
  return n.toFixed(1)
}

/**
 * Redemption on the Chop page (lib/guillotine/redemption.ts): the rule, and who is in line to come back on today's
 * chops. Drawn only when the commissioner has turned it on. Says plainly that the comeback is not automatic yet —
 * the planner decides who, nothing restores the team (see the module header for why).
 */
export function GuillotineRedemptionCard({ view, calendarWeek }: { view: RedemptionView | null | undefined; calendarWeek?: number | null }) {
  if (!view) return null
  const leader = view.returning
  const passed = calendarWeek != null && calendarWeek > view.week
  return (
    <section className="gsb-card" aria-label="Redemption" data-testid="guillotine-redemption">
      <h3 className="gsb-card-head">
        <span>Redemption</span>
        <span>Week {view.week}</span>
      </h3>
      <p className="gsb-detail" style={{ margin: 0, padding: '12px 18px 0' }} data-testid="guillotine-redemption-rule">{view.rule}</p>
      <p className="gsb-detail" style={{ margin: 0, padding: '8px 18px 0' }} data-testid="guillotine-redemption-leader">
        {leader
          ? <>{passed ? 'The rule picked' : 'In line to return'}: <b>{leader.isMe ? `You · ${leader.name}` : leader.name}</b> · {pts(leader.total)} pts over {leader.weeksCounted === 1 ? 'its last week' : `its last ${leader.weeksCounted} weeks`}</>
          : 'Nobody is in line yet: a team must be chopped before the redemption week.'}
      </p>
      {view.standings.length > 1 ? (
        <ol style={{ margin: 0, padding: '8px 18px 0 36px', fontSize: 13 }} data-testid="guillotine-redemption-standings">
          {view.standings.map((c) => (
            <li key={c.rosterId} style={{ fontWeight: c.isMe ? 700 : undefined }} data-testid={`guillotine-redemption-${c.rosterId}`}>
              {c.isMe ? `You · ${c.name}` : c.name} — {pts(c.total)} (chopped week {c.choppedInPeriod})
            </li>
          ))}
        </ol>
      ) : null}
      <p className="gsb-foot" style={{ borderTop: 0 }}>The comeback itself is not automatic yet: this card shows who the rule picks.</p>
    </section>
  )
}
