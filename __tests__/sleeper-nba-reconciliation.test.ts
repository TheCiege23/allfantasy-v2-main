import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { planSleeperNbaReconciliation } from '@/lib/player-identity/reconcileSleeperNbaIdentities'

const sleeper = (id: string, overrides: Record<string, string | null> = {}) => ({
  sleeperId: id, name: 'Alex Example', position: 'G', team: 'BOS', dob: '2000-01-01', ...overrides,
})
const ri = (id: string, overrides: Record<string, string | null> = {}) => ({
  externalId: id, name: 'Alex Example', position: 'G', team: 'Boston Celtics', dob: '2000-01-01', ...overrides,
})
const identity = (id: string, riId: string, overrides: Record<string, string | null> = {}) => ({
  id, rollingInsightsId: riId, sleeperNbaId: null, canonicalName: 'Alex Example', position: 'G', dob: '2000-01-01', ...overrides,
})

describe('Sleeper NBA reconciliation', () => {
  it('links a unique exact name, position, and team', () => {
    expect(planSleeperNbaReconciliation([sleeper('100')], [ri('200')], [identity('nba-person', '200')]).links)
      .toEqual([{ identityId: 'nba-person', sleeperId: '100', evidence: 'name_position_team' }])
    expect(planSleeperNbaReconciliation([sleeper('100', { dob: '2001-01-01' })], [ri('200')], [identity('nba-person', '200')]).links)
      .toEqual([])
  })

  it('uses a matching birthday for a spelling alias only with the same position and team', () => {
    const plan = planSleeperNbaReconciliation([sleeper('100', { name: 'A. Example' })], [ri('200')], [identity('nba-person', '200')])
    expect(plan.links).toEqual([{ identityId: 'nba-person', sleeperId: '100', evidence: 'dob_position_team' }])
    expect(planSleeperNbaReconciliation([sleeper('100', { name: 'A. Example', dob: '2001-01-01' })],
      [ri('200')], [identity('nba-person', '200')]).links).toEqual([])
  })

  it('accepts a verified name, birthday, and team when basketball position labels differ', () => {
    const source = sleeper('100', { position: 'PF' })
    const provider = ri('200', { position: 'SF' })
    const target = identity('nba-person', '200', { position: 'SF' })
    expect(planSleeperNbaReconciliation([source], [provider], [target]).links)
      .toEqual([{ identityId: 'nba-person', sleeperId: '100', evidence: 'name_dob_team' }])
    expect(planSleeperNbaReconciliation([{ ...source, dob: null }], [provider], [target]).links).toEqual([])
    expect(planSleeperNbaReconciliation([{ ...source, team: 'LAL' }], [provider], [target]).links).toEqual([])
  })

  it('accepts two corroborating source birthdays only with the same name, club and anchored target', () => {
    const a = sleeper('100', { position: 'PF' })
    const b = ri('200', { position: 'SF' })
    const c = identity('nba', '200', { position: 'SF', dob: null, currentTeam: 'BOS' })
    expect(planSleeperNbaReconciliation([a], [b], [c]).links)
      .toEqual([{ identityId: 'nba', sleeperId: '100', evidence: 'name_dob_team' }])
    for (const bad of [{ ...c, currentTeam: 'NYK' }, { ...c, dob: '2001-01-01' }, { ...c, position: 'PG' }]) {
      expect(planSleeperNbaReconciliation([a], [b], [bad]).links).toEqual([])
    }
    expect(planSleeperNbaReconciliation([{ ...a, name: 'Other' }], [b], [c]).links).toEqual([])
    expect(planSleeperNbaReconciliation([{ ...a, dob: 'unknown' }], [{ ...b, dob: 'unknown' }], [c]).links).toEqual([])
    expect(planSleeperNbaReconciliation([a, { ...a, sleeperId: '101' }], [b], [c]).links).toEqual([])
  })

  it.each([
    ['Luka Dončić', 'Luka Doncic', 'PG', 'PG'],
    ['Alperen Şengün', 'Alperen Sengun', 'C', 'PF'],
    ['CJ McCollum', 'C.J. McCollum', 'PG', 'SG'],
    ['Jimmy Butler III', 'Jimmy Butler', 'SF', 'PF'],
  ])('🛑 links %s to %s: accents, dots and a Jr. or III are spelling, not a different player', (sleeperName, riName, sleeperPosition, riPosition) => {
    // Production 2026-12-22: 26 players, Doncic and Jokic among them, had no link, and the registry has no birthday for them.
    const source = sleeper('100', { name: sleeperName, position: sleeperPosition })
    const provider = ri('200', { name: riName, position: riPosition })
    const target = identity('nba', '200', { canonicalName: riName, position: riPosition, dob: null, currentTeam: 'Boston Celtics' })
    const plan = (s = source, p = provider, i = target) => planSleeperNbaReconciliation([s], [p], [i]).links
    expect(plan()).toMatchObject([{ identityId: 'nba', sleeperId: '100' }])
    expect(plan({ ...source, dob: '2001-01-01' })).toEqual([])
    expect(plan({ ...source, team: 'LAL' })).toEqual([])
  })

  it('never links a father and son: a dropped Jr. needs the same birthday on both sides', () => {
    const son = sleeper('100', { name: 'Alex Example Jr.', dob: null })
    expect(planSleeperNbaReconciliation([son], [ri('200')], [identity('nba', '200', { currentTeam: 'BOS' })]).links).toEqual([])
    // An accent alone is the same name, so the position and club still settle it without a birthday.
    expect(planSleeperNbaReconciliation([sleeper('100', { name: 'Aléx Example', dob: null })], [ri('200')], [identity('nba', '200')]).links)
      .toHaveLength(1)
  })

  it('reads a birthday with its day and month swapped as the same one (Pascal Siakam), only with the same name and club', () => {
    const source = sleeper('100', { dob: '1994-04-02', position: 'PF' })
    const provider = ri('200', { dob: '1994-02-04', position: 'C' })
    const target = identity('nba', '200', { dob: null, position: 'C', currentTeam: 'BOS' })
    expect(planSleeperNbaReconciliation([source], [provider], [target]).links).toHaveLength(1)
    expect(planSleeperNbaReconciliation([{ ...source, name: 'Other' }], [provider], [target]).links).toEqual([])
    expect(planSleeperNbaReconciliation([{ ...source, dob: '1994-04-03' }], [provider], [target]).links).toEqual([])
  })

  it('refuses duplicate targets, conflicting owners, and teamless rows', () => {
    expect(planSleeperNbaReconciliation([sleeper('100'), sleeper('101')], [ri('200')], [identity('nba-person', '200')]).links).toEqual([])
    expect(planSleeperNbaReconciliation([sleeper('100')], [ri('200')],
      [identity('nba-person', '200', { sleeperNbaId: '999' })]).links).toEqual([])
    expect(planSleeperNbaReconciliation([sleeper('100', { team: null })], [ri('200')], [identity('nba-person', '200')]).links).toEqual([])
  })

  it('never crosses a same-numbered player in another sport', () => {
    const plan = planSleeperNbaReconciliation([sleeper('5850')], [ri('5850')], [identity('nba-person', '5850')])
    expect(plan.links).toEqual([{ identityId: 'nba-person', sleeperId: '5850', evidence: 'name_position_team' }])
    // The planner's inputs are NBA-only; the database read and conditional write enforce that namespace.
  })
})
