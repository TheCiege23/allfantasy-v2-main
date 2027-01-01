/**
 * ONE to-do list (2026-12-31): the weekly checklist and the task tracker each drew a list of their own beside "Needs you
 * now". Their findings are cards on it now, one per problem (lib/core-app/commissioner/{tasks,workspaceCards}.ts).
 */
import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '@/lib/commissioner/weeklyChecklist'
import { NO_REVIEW_SIGNALS } from '@/lib/core-app/commissioner/signals'
import { buildTaskCards } from '@/lib/core-app/commissioner/tasks'
import { workspaceCards, type WorkspaceRow } from '@/lib/core-app/commissioner/workspaceCards'

const row = (id: string, sourceKey: string, over: Partial<WorkspaceRow> = {}): WorkspaceRow =>
  ({ id, sourceKey, title: 'Starting slots need review', description: '', priority: 'standard', dueAt: null, href: `/x/${id}`, ...over })
const lineup = (n: number) => row(`l${n}`, `operational:lineup:${n}`, { description: `Team ${n}: 7 of 9 required starting slots are filled.` })

describe('the stored findings', () => {
  it('🛑 one card per problem: 36 teams with an empty spot are one card that counts them', () => {
    const cards = workspaceCards(Array.from({ length: 36 }, (_, i) => lineup(i + 1)))
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ id: 'operational:lineup:all', title: '36 teams have empty starting spots', settle: null })
    expect(cards[0].detail).toBe('Team 1, Team 2, Team 3, Team 4 and 32 more. Ask them to set a lineup before it locks.')
  })

  it('one row is one card with its own id, which a commissioner may hide', () => {
    expect(workspaceCards([lineup(1)])[0]).toMatchObject({ id: 'l1', title: '1 team has an empty starting spot', settle: { id: 'l1', as: 'hide' } })
  })

  it('takes the worst priority and the nearest date of the rows behind it', () => {
    const [card] = workspaceCards([
      row('a', 'operational:integrity:1', { priority: 'standard', dueAt: new Date('2027-01-05') }),
      row('b', 'operational:integrity:2', { priority: 'critical', dueAt: new Date('2027-01-02') }),
    ])
    expect(card).toMatchObject({ priority: 'critical', dueAt: new Date('2027-01-02') })
  })

  it('in Spanish: the folded kinds, and the ones that stay one card each', () => {
    const cards = workspaceCards([lineup(1), lineup(2), row('d', 'operational:dispute:9', { title: 'A dispute needs a decision' })], 'es')
    expect(cards.map((c) => c.title)).toEqual(['2 equipos tienen puestos titulares vacíos', 'Una disputa espera tu decisión'])
  })

  it('a job the commissioner wrote keeps their words and is finished with Done', () => {
    expect(workspaceCards([row('w', 'weekly:vote', { title: 'Call Mike' })], 'es')[0]).toMatchObject({ title: 'Call Mike', settle: { id: 'w', as: 'done' } })
  })
})

const job = (id: string, status: ChecklistItem['status'] = 'todo', en = id): ChecklistItem =>
  ({ id, status, title: { en, es: `${en} es` }, detail: { en: 'd', es: 'd es' }, href: `/go/${id}` }) as unknown as ChecklistItem

type Input = Parameters<typeof buildTaskCards>[0]
const ids = (over: Partial<Input>) => {
  const r = buildTaskCards({ issues: [], flags: [], calendar: [], workspace: [], ...over } as Input)
  return [...r.cards, ...r.overflow].map((c) => c.id)
}
const signals = (over: Partial<typeof NO_REVIEW_SIGNALS>) => ({ leagueId: 'L1', values: { ...NO_REVIEW_SIGNALS, ...over } }) as Input['signals']

describe('this week’s jobs', () => {
  it('are cards on the list: what is left to do, not what is done', () => {
    expect(ids({ checklist: [job('scores', 'done'), job('lineups'), job('trade_deadline', 'heads_up')] })).toEqual(['checklist:lineups'])
  })

  it('a league that is stopped until somebody decides comes first', () => {
    const r = buildTaskCards({ issues: [], flags: [], calendar: [], workspace: [], checklist: [job('dues'), job('chop')] } as unknown as Input)
    expect(r.cards.map((c) => [c.id, c.severity])).toEqual([['checklist:chop', 'bad'], ['checklist:dues', 'warn']])
  })

  it('reads in the reader’s language', () => {
    const r = buildTaskCards({ issues: [], flags: [], calendar: [], workspace: [], checklist: [job('lineups')], language: 'es' } as unknown as Input)
    expect(r.cards[0]).toMatchObject({ title: 'lineups es', detail: 'd es', source: 'checklist' })
  })

  it('🛑 a waiting trade is on the list once, whichever of the three says it', () => {
    const stored = [row('t', 'operational:trade:t1')]
    expect(ids({ workspace: stored })).toHaveLength(1)
    expect(ids({ workspace: stored, checklist: [job('trades')] })).toEqual(['checklist:trades'])
    expect(ids({ workspace: stored, checklist: [job('trades')], signals: signals({ tradesAwaitingReview: 1 }) })).toEqual(['review:trades'])
  })

  it('🛑 a flagged trade is on the list once, by name, and a settled one does not come back', () => {
    const stored = [row('a', 'operational:integrity:f1:v1'), row('b', 'operational:integrity:f2:v1')]
    const named = (...flagIds: string[]) =>
      signals({ tradeFlags: flagIds.map((id) => ({ id, severity: 'high', summary: null, affectedTeamNames: ['Ann', 'Bob'] })) })
    // No plan, so no named cards: the two stay one card that counts them.
    expect(ids({ workspace: stored })).toEqual(['workspace:operational:integrity:all'])
    expect(ids({ workspace: stored, signals: named('f1', 'f2'), openFlagIds: new Set(['f1', 'f2']) })).toEqual(['review:trade-flag:f1', 'review:trade-flag:f2'])
    // f1 was settled a minute ago and the stored copy has not caught up.
    expect(ids({ workspace: stored, signals: named('f2'), openFlagIds: new Set(['f2']) })).toEqual(['review:trade-flag:f2'])
    // A flag of another kind has no named card, so its stored one stays.
    expect(ids({ workspace: stored, signals: named('f2'), openFlagIds: new Set(['f1', 'f2']) })).toEqual(['review:trade-flag:f2', 'workspace:a'])
    // The live read failed: believe the stored rows rather than hide one.
    expect(ids({ workspace: stored, openFlagIds: null })).toEqual(['workspace:operational:integrity:all'])
  })

  it('🛑 a Chimmy alert is on the list once', () => {
    const stored = [row('c', 'operational:alert:x1:v1')]
    expect(ids({ workspace: stored })).toEqual(['workspace:c'])
    expect(ids({ workspace: stored, signals: signals({ integrityAlerts: 1 }) })).toEqual(['review:integrity'])
  })

  it('🛑 so is an empty lineup', () => {
    expect(ids({ workspace: [lineup(1), lineup(2)], checklist: [job('lineups')] })).toEqual(['checklist:lineups'])
  })

  it('an old lineup finding goes once nobody sets a lineup any more', () => {
    expect(ids({ workspace: [lineup(1)] })).toEqual(['workspace:l1'])
    expect(ids({ workspace: [lineup(1)], lineupsExpected: false })).toEqual([])
  })
})
