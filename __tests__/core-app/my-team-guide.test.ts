import { describe, expect, it } from 'vitest'
import { myTeamHeadline } from '@/lib/core-app/myTeamGuide'
import { myTeamGuideMessages } from '@/lib/core-app/messages/myTeamGuide'
import type { LineupCheckItem } from '@/lib/core-app/lineupCheck'
import type { LineupPlan, LineupStep } from '@/lib/core-app/lineupPlan'

const item = (kind: LineupCheckItem['kind']): LineupCheckItem => ({
  kind,
  slotLabel: 'WR',
  name: kind === 'empty' ? null : 'Player',
  playerId: kind === 'empty' ? null : 'p',
  anchor: 'lineup-player-p',
  replacement: null,
})

const step = { key: 's', start: { id: 'b', name: 'Bench', projected: 12 }, slotLabel: 'WR', slotIndex: 0, sit: null, moves: [], fills: null, gain: 6.4 } as LineupStep
const plan = (over: Partial<LineupPlan> = {}): LineupPlan => ({ steps: [], holes: [], watch: [], close: false, compared: true, ...over })

// 2026-12-15: the headline counts the page's one plan, so it can never disagree with the list under it.
describe('myTeamHeadline', () => {
  it('counts every change in the plan, and that beats a questionable starter', () => {
    expect(myTeamHeadline({ bestBall: false, plan: plan({ steps: [step], holes: [item('bye')], watch: [item('questionable')] }) })).toEqual({ kind: 'fix', count: 2 })
  })

  it('questionable starters leave the lineup set but say how many to watch', () => {
    expect(myTeamHeadline({ bestBall: false, plan: plan({ watch: [item('questionable'), item('questionable')] }) })).toEqual({ kind: 'questionable', count: 2 })
  })

  it('asks for nothing when the changes are inside the margin', () => {
    expect(myTeamHeadline({ bestBall: false, plan: plan({ steps: [step], close: true }) })).toEqual({ kind: 'set' })
    expect(myTeamHeadline({ bestBall: false, plan: plan() })).toEqual({ kind: 'set' })
  })

  it('a playoff bye beats every change in the plan — the lineup does not score this week (owner, 2026-12-19)', () => {
    expect(myTeamHeadline({ bestBall: false, playoffBye: true, plan: plan({ steps: [step], holes: [item('out')] }) })).toEqual({ kind: 'bye' })
    expect(myTeamHeadline({ bestBall: true, playoffBye: true, plan: null })).toEqual({ kind: 'bye' })
    expect(myTeamHeadline({ bestBall: false, playoffBye: false, plan: plan({ steps: [step] }) })).toEqual({ kind: 'fix', count: 1 })
  })

  it('Best Ball has nothing to set, and no readable starters is not "set"', () => {
    expect(myTeamHeadline({ bestBall: true, plan: plan({ holes: [item('out')] }) })).toEqual({ kind: 'auto' })
    expect(myTeamHeadline({ bestBall: false, plan: null })).toEqual({ kind: 'unknown' })
  })
})

describe('my team guide copy', () => {
  it('reads plainly in both languages and never says «waiver» in Spanish', () => {
    expect(myTeamGuideMessages.en.headFix(1)).toBe('Make 1 lineup change before kickoff')
    expect(myTeamGuideMessages.en.headFix(3)).toBe('Make 3 lineup changes before kickoff')
    expect(myTeamGuideMessages.en.headQuestionable(2)).toBe('Your lineup is set · 2 starters are questionable')
    const es = JSON.stringify(Object.values(myTeamGuideMessages.es!).map((v) => (typeof v === 'function' ? String(v) : v)))
    expect(es.toLowerCase()).not.toMatch(/waiver/)
  })
})
