'use client'

import Link from 'next/link'
import type { RedemptionView } from '@/lib/guillotine/redemptionLoad'

function pts(n: number): string {
  return n.toFixed(1)
}

/**
 * Redemption on the Chop page (lib/guillotine/redemption.ts): the rule and who is in line to come back, then — once
 * the chop before the redemption week lands — who came back and their re-entry draft (lib/guillotine/
 * reentryDraftRun.ts), with a link to the draft room while it runs. Drawn only when the commissioner has it on.
 */
export function GuillotineRedemptionCard({ view, calendarWeek }: { view: RedemptionView | null | undefined; calendarWeek?: number | null }) {
  if (!view) return null
  const reentry = view.reentry ?? null
  const inLine = view.standings.slice(0, Math.max(1, view.returningTeams ?? 1))
  const passed = calendarWeek != null && calendarWeek > view.week
  const live = reentry?.draftStatus === 'in_progress' || reentry?.draftStatus === 'configuring' || reentry?.draftStatus === 'pending'
  const mine = reentry?.returned.some((t) => t.isMe) === true
  const names = (list: Array<{ name: string; isMe: boolean }>) => list.map((t) => (t.isMe ? `You · ${t.name}` : t.name)).join(', ')
  return (
    <section className="gsb-card" aria-label="Redemption" data-testid="guillotine-redemption">
      <h3 className="gsb-card-head">
        <span>Redemption</span>
        <span>Week {view.week}</span>
      </h3>
      <p className="gsb-detail" style={{ margin: 0, padding: '12px 18px 0' }} data-testid="guillotine-redemption-rule">{view.rule}</p>
      {reentry ? (
        <>
        <p className="gsb-detail" style={{ margin: 0, padding: '8px 18px 12px' }} data-testid="guillotine-redemption-reentry">
          {reentry.status === 'opened' ? (
            <>
              <b>{names(reentry.returned)}</b> {reentry.returned.length === 1 ? 'is' : 'are'} back.{' '}
              {live
                ? mine ? 'Your re-entry draft is on — pick your new roster.' : 'The re-entry draft is on.'
                : reentry.draftStatus === 'completed' ? 'The re-entry draft is done.' : 'The re-entry draft opens shortly.'}
            </>
          ) : reentry.status === 'nobody' ? (
            'Nobody came back: no chopped team with a manager was eligible.'
          ) : (
            `Nobody came back: week ${view.week} had already been chopped when Redemption was due.`
          )}
        </p>
        {reentry.status === 'opened' && reentry.href ? (
          <Link href={reentry.href} className="gsb-btn gsb-card-btn" data-primary={(live && mine) || undefined} data-testid="guillotine-redemption-draft-link">
            {live ? (mine ? 'Draft now' : 'Watch the draft') : 'See the picks'}
          </Link>
        ) : null}
        </>
      ) : (
        <>
          <p className="gsb-detail" style={{ margin: 0, padding: '8px 18px 0' }} data-testid="guillotine-redemption-leader">
            {inLine.length
              ? <>{passed ? 'The rule picked' : 'In line to return'}: <b>{names(inLine)}</b> · {inLine.map((c) => pts(c.total)).join(', ')} pts over {inLine[0]!.weeksCounted === 1 ? 'the last week' : `the last ${inLine[0]!.weeksCounted} weeks`}</>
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
          <p className="gsb-foot" style={{ borderTop: 0 }}>
            After the week {view.week - 1} chop, {(view.returningTeams ?? 1) === 1 ? 'the team at the top comes' : `the top ${view.returningTeams} come`} back and draft a new roster from free agents.
          </p>
        </>
      )}
    </section>
  )
}
