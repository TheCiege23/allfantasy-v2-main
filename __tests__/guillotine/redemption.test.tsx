/**
 * Redemption (lib/guillotine/redemption.ts): a commissioner option, off by default — at a chosen week the chopped
 * team(s) with the best total over their last N weeks before the chop come back through a re-entry draft
 * (lib/guillotine/reentryDraftRun.ts). Here: the rule, the planner, the Chop page card and the rules page.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_REDEMPTION, describeRedemption, normalizeRedemption, planRedemption, readRedemption, type GuillotineRedemption } from '@/lib/guillotine/redemption'
import { GuillotineRedemptionCard } from '@/components/guillotine/GuillotineRedemptionCard'
import { GuillotineRulesPage } from '@/components/league-settings/home/GuillotineRulesPage'
import { DEFAULT_ADVANCED } from '@/lib/guillotine/chopSchedule'

const ON: GuillotineRedemption = { enabled: true, week: 10, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 }
const score = (rosterId: string, week: number, points: number) => ({ rosterId, week, points })

describe('the rule as stored', () => {
  it('off by default, and anything malformed reads as off', () => {
    expect(readRedemption({})).toEqual(DEFAULT_REDEMPTION)
    expect(readRedemption(null)).toEqual(DEFAULT_REDEMPTION)
    expect(readRedemption({ guillotineRedemption: { enabled: true } })).toMatchObject({ enabled: false })
    expect(readRedemption({ guillotineRedemption: { enabled: true, week: 9, lookbackWeeks: 7 } })).toEqual({ enabled: true, week: 9, lookbackWeeks: 3, returningTeams: 1, pickSeconds: 120 })
    expect(readRedemption({ guillotineRedemption: ON })).toEqual(ON)
    expect(readRedemption({ guillotineRedemption: { ...ON, returningTeams: 9, pickSeconds: 7 } })).toEqual(ON)
    expect(readRedemption({ guillotineRedemption: { ...ON, returningTeams: 3, pickSeconds: 600 } })).toMatchObject({ returningTeams: 3, pickSeconds: 600 })
  })

  it('a patch: off always goes through; on needs a week after the first chop and inside the window', () => {
    const bounds = { startWeek: 2, endWeek: 18 }
    expect(normalizeRedemption({ enabled: false, week: 'junk' }, bounds)).toEqual({ ok: true, value: DEFAULT_REDEMPTION })
    expect(normalizeRedemption({ enabled: true, week: 2, lookbackWeeks: 2 }, bounds).ok).toBe(false)
    expect(normalizeRedemption({ enabled: true, week: 19, lookbackWeeks: 2 }, bounds).ok).toBe(false)
    // An older client sends neither new field: the defaults.
    expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 1 }, bounds)).toEqual({ ok: true, value: { enabled: true, week: 3, lookbackWeeks: 1, returningTeams: 1, pickSeconds: 120 } })
    expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 1, returningTeams: '2', pickSeconds: 300 }, bounds)).toMatchObject({ ok: true, value: { returningTeams: 2, pickSeconds: 300 } })
    expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 1, returningTeams: 4 }, bounds).ok).toBe(false)
    expect(normalizeRedemption({ enabled: true, week: 3, lookbackWeeks: 1, pickSeconds: 30 }, bounds).ok).toBe(false)
  })

  it('says what it does in one line', () => {
    expect(describeRedemption(DEFAULT_REDEMPTION)).toBe('Off. A chopped team stays chopped.')
    expect(describeRedemption(ON)).toBe('In week 10, the chopped team with the best total over its last 2 weeks before its chop comes back through a re-entry draft of free agents.')
    expect(describeRedemption({ ...ON, returningTeams: 2 })).toBe('In week 10, the 2 chopped teams with the best totals over their last 2 weeks before their chops come back through a re-entry draft of free agents.')
  })
})

describe('the planner: who would return', () => {
  it('🛑 the best total over each team’s OWN last N weeks before its chop; later weeks never count', () => {
    const plan = planRedemption({
      redemption: ON,
      chopped: [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 6 }],
      scores: [
        // a: weeks 1-3 = 90, 80, 70 → last two = 150. A stray later row (week 5) is after its chop: ignored.
        score('a', 1, 90), score('a', 2, 80), score('a', 3, 70), score('a', 5, 500),
        // b: last two = weeks 5 and 6 = 60 + 85 = 145; its big week 1 is outside the window.
        score('b', 1, 200), score('b', 5, 60), score('b', 6, 85),
      ],
    })
    expect(plan!.standings.map((c) => [c.rosterId, c.total, c.weeksCounted])).toEqual([['a', 150, 2], ['b', 145, 2]])
    expect(plan!.returning?.rosterId).toBe('a')
    expect(plan!.returningAll.map((c) => c.rosterId)).toEqual(['a'])
    // Two coming back: the top two.
    const two = planRedemption({ redemption: { ...ON, returningTeams: 2 }, chopped: [{ rosterId: 'a', choppedInPeriod: 3 }, { rosterId: 'b', choppedInPeriod: 6 }], scores: [score('a', 3, 70), score('b', 6, 85)] })
    expect(two!.returningAll.map((c) => c.rosterId)).toEqual(['b', 'a'])
  })

  it('only a team chopped BEFORE the redemption week is eligible', () => {
    const plan = planRedemption({
      redemption: ON,
      chopped: [{ rosterId: 'a', choppedInPeriod: 9 }, { rosterId: 'late', choppedInPeriod: 10 }, { rosterId: 'x', choppedInPeriod: null }],
      scores: [score('a', 9, 10), score('late', 10, 999)],
    })
    expect(plan!.standings.map((c) => c.rosterId)).toEqual(['a'])
  })

  it('ties go to the more recent chop, then roster id; a team with fewer weeks is measured on what it has', () => {
    const plan = planRedemption({
      redemption: { ...ON, lookbackWeeks: 3 },
      chopped: [{ rosterId: 'b', choppedInPeriod: 2 }, { rosterId: 'a', choppedInPeriod: 2 }, { rosterId: 'c', choppedInPeriod: 4 }],
      scores: [score('a', 2, 100), score('b', 2, 100), score('c', 3, 40), score('c', 4, 60)],
    })
    expect(plan!.standings.map((c) => [c.rosterId, c.weeksCounted])).toEqual([['c', 2], ['a', 1], ['b', 1]])
  })

  it('off: no plan at all; on with nobody chopped yet: nobody in line', () => {
    expect(planRedemption({ redemption: DEFAULT_REDEMPTION, chopped: [{ rosterId: 'a', choppedInPeriod: 3 }], scores: [] })).toBeNull()
    expect(planRedemption({ redemption: ON, chopped: [], scores: [] })).toEqual({ week: 10, lookbackWeeks: 2, standings: [], returning: null, returningAll: [] })
  })
})

describe('the Chop page card', () => {
  afterEach(cleanup)
  const view = (over = {}) => ({
    week: 10,
    lookbackWeeks: 2,
    rule: describeRedemption(ON),
    returning: { rosterId: 'a', name: 'Axes', total: 150, weeksCounted: 2, choppedInPeriod: 3, isMe: true },
    standings: [
      { rosterId: 'a', name: 'Axes', total: 150, weeksCounted: 2, choppedInPeriod: 3, isMe: true },
      { rosterId: 'b', name: 'Blades', total: 145, weeksCounted: 2, choppedInPeriod: 6, isMe: false },
    ],
    returningTeams: 1,
    reentry: null,
    ...over,
  })

  it('before the draft: the rule, who is in line, and when the comeback happens', () => {
    render(<GuillotineRedemptionCard view={view()} calendarWeek={7} />)
    expect(screen.getByTestId('guillotine-redemption-leader').textContent).toBe('In line to return: You · Axes · 150.0 pts over the last 2 weeks')
    expect(screen.getByTestId('guillotine-redemption-b').textContent).toBe('Blades — 145.0 (chopped week 6)')
    expect(screen.getByTestId('guillotine-redemption').textContent).toContain('After the week 9 chop, the team at the top comes back and draft a new roster from free agents.')
  })

  it('🛑 once it has run: who came back, and the draft room link while it is live', () => {
    const reentry = { status: 'opened' as const, returned: [{ rosterId: 'a', name: 'Axes', isMe: true }], draftId: 'd1', draftStatus: 'in_progress' as const, href: '/league/L1/dispersal-draft/d1' }
    render(<GuillotineRedemptionCard view={view({ reentry, returning: null, standings: [] })} />)
    expect(screen.getByTestId('guillotine-redemption-reentry').textContent).toBe('You · Axes is back. Your re-entry draft is on — pick your new roster.')
    expect(screen.getByTestId('guillotine-redemption-draft-link').textContent).toBe('Draft now')
    expect(screen.getByTestId('guillotine-redemption-draft-link').getAttribute('href')).toBe('/league/L1/dispersal-draft/d1')
    expect(screen.queryByTestId('guillotine-redemption-leader')).toBeNull()
    cleanup()
    render(<GuillotineRedemptionCard view={view({ reentry: { ...reentry, draftStatus: 'completed', returned: [{ rosterId: 'a', name: 'Axes', isMe: false }] } })} />)
    expect(screen.getByTestId('guillotine-redemption-reentry').textContent).toBe('Axes is back. The re-entry draft is done.')
    expect(screen.getByTestId('guillotine-redemption-draft-link').textContent).toBe('See the picks')
    cleanup()
    render(<GuillotineRedemptionCard view={view({ reentry: { status: 'nobody', returned: [], draftId: null, draftStatus: null, href: null } })} />)
    expect(screen.getByTestId('guillotine-redemption-reentry').textContent).toContain('Nobody came back')
  })

  it('nothing when the league has it off; "nobody yet" before a chop', () => {
    const { container } = render(<GuillotineRedemptionCard view={null} />)
    expect(container.innerHTML).toBe('')
    render(<GuillotineRedemptionCard view={view({ returning: null, standings: [] })} />)
    expect(screen.getByTestId('guillotine-redemption-leader').textContent).toContain('Nobody is in line yet')
  })
})

describe('the rules page', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  const RULES = {
    teamsPerChop: 1, eliminationEndWeek: 12, endgame: 'last_team_standing',
    tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
    statCorrectionHours: 48, dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', aiRecapAuto: true,
    faabOnChop: 'keep', faabOnChopPercent: 100, bestBall: false, periodWeeks: 1, chopScoring: 'points', byeDay: false,
    chopListOrder: 'chop_top', freeAgencyFromWeek: null, tradesAllowed: false, tradesCloseAtTeamsLeft: null,
    redemption: DEFAULT_REDEMPTION,
  }
  const mount = () => {
    const patches: Array<Record<string, unknown>> = []
    const initial = { rules: RULES, startWeek: 2, seasonWeeks: 18, endgameLocked: false, bestBallLocked: false, periodWeeksAvailable: false, canEditPaid: false, aiRecapAvailable: false, advanced: DEFAULT_ADVANCED, teamCount: 12 }
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return { ok: true, json: async () => initial }
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>
      patches.push(body)
      return { ok: true, json: async () => ({ ok: true, ...initial, rules: { ...RULES, ...(body.rules as object) } }) }
    }))
    render(<GuillotineRulesPage leagueId="L1" />)
    return patches
  }

  it('🛑 off by default; toggled on, the commissioner picks the week, the teams, the window and the clock, and Save sends just that', async () => {
    const patches = mount()
    await screen.findByTestId('guillotine-rules')
    const toggle = screen.getByTestId('guillotine-rules-redemption') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(screen.queryByTestId('guillotine-rules-redemption-week')).toBeNull()
    fireEvent.click(toggle)
    // Weeks offered: after the first chop week (2) through the last (12).
    const weeks = [...(screen.getByTestId('guillotine-rules-redemption-week') as HTMLSelectElement).options].map((o) => o.value)
    expect(weeks[0]).toBe('3')
    expect(weeks[weeks.length - 1]).toBe('12')
    fireEvent.change(screen.getByTestId('guillotine-rules-redemption-week'), { target: { value: '8' } })
    fireEvent.change(screen.getByTestId('guillotine-rules-redemption-lookback'), { target: { value: '2' } })
    fireEvent.change(screen.getByTestId('guillotine-rules-redemption-returning'), { target: { value: '2' } })
    fireEvent.change(screen.getByTestId('guillotine-rules-redemption-clock'), { target: { value: '300' } })
    expect(screen.getByTestId('guillotine-rules-redemption-help').textContent).toContain('In week 8, the 2 chopped teams with the best totals over their last 2 weeks')
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await vi.waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0]).toEqual({ rules: { redemption: { enabled: true, week: 8, lookbackWeeks: 2, returningTeams: 2, pickSeconds: 300 } } })
  })

  it('fixed once the re-entry draft has run', async () => {
    const initial = { rules: { ...RULES, redemption: ON }, startWeek: 2, seasonWeeks: 18, endgameLocked: true, bestBallLocked: false, periodWeeksAvailable: false, canEditPaid: false, aiRecapAvailable: false, advanced: DEFAULT_ADVANCED, teamCount: 12, redemptionLocked: true }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => initial })))
    render(<GuillotineRulesPage leagueId="L1" />)
    await screen.findByTestId('guillotine-rules')
    expect((screen.getByTestId('guillotine-rules-redemption') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByTestId('guillotine-rules-redemption-week') as HTMLSelectElement).disabled).toBe(true)
    expect(screen.getByTestId('guillotine-rules-redemption-help').textContent).toContain('Fixed for this season')
  })
})
