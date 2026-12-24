import { describe, expect, it, vi } from 'vitest'

import {
  resolveTradeDeadlineStatus,
  normalizeDeadlineWeek,
  resolveServerTradeWeek,
} from '@/lib/trade-deadline/tradeDeadlineWindow'
import { leagueDeadlineWeek } from '@/lib/trade-deadline/leagueDeadlineWeek'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'

/**
 * The server's week for the trade deadline. Every collaborator is injected: the season row and the week
 * resolver (`resolveEffectiveRedraftWeek` in production — stored week for a native season, schedule week for
 * an import, date-windowed for NBA / NHL / MLB).
 */

function deps(season: { id: string; currentWeek: number; status: string } | null, week = 7) {
  const findFirst = vi.fn(async () => season)
  const resolveWeek = vi.fn(async () => week)
  return { findFirst, resolveWeek, deps: { prisma: { redraftSeason: { findFirst } } as never, resolveWeek } }
}

const LEAGUE = { id: 'L', lifecycleState: 'in_season', platform: 'sleeper' }

describe('resolveServerTradeWeek', () => {
  it("reads the league's latest season and asks the week resolver with the league's platform", async () => {
    const d = deps({ id: 'S', currentWeek: 1, status: 'in_season' }, 7)
    await expect(resolveServerTradeWeek(LEAGUE, d.deps)).resolves.toEqual({ inSeason: true, week: 7, seasonId: 'S' })
    expect(d.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L' } }))
    expect(d.resolveWeek).toHaveBeenCalledWith({ id: 'S', currentWeek: 1, status: 'in_season' }, 'sleeper')
  })

  it.each(['offseason', 'completed', 'renewal_pending', 'setup', 'pre_draft', 'drafting', 'archived'])(
    'lifecycle %s is not in season, and reads nothing',
    async (lifecycleState) => {
      const d = deps({ id: 'S', currentWeek: 17, status: 'active' })
      await expect(resolveServerTradeWeek({ ...LEAGUE, lifecycleState }, d.deps)).resolves.toMatchObject({
        inSeason: false,
        reason: 'lifecycle_not_in_season',
      })
      expect(d.findFirst).not.toHaveBeenCalled()
    },
  )

  it('post_draft (a native league\'s whole first season) defers to the season row', async () => {
    const d = deps({ id: 'S', currentWeek: 4, status: 'active' }, 4)
    await expect(resolveServerTradeWeek({ ...LEAGUE, lifecycleState: 'post_draft' }, d.deps)).resolves.toMatchObject({ inSeason: true, week: 4 })
  })

  it('a complete season, a not-yet-started season and no season at all are not in season', async () => {
    await expect(resolveServerTradeWeek(LEAGUE, deps({ id: 'S', currentWeek: 17, status: 'complete' }).deps)).resolves.toMatchObject({ reason: 'season_complete' })
    await expect(resolveServerTradeWeek(LEAGUE, deps({ id: 'S', currentWeek: 0, status: 'setup' }).deps)).resolves.toMatchObject({ reason: 'season_not_started' })
    await expect(resolveServerTradeWeek(LEAGUE, deps(null).deps)).resolves.toMatchObject({ reason: 'no_season' })
  })
})

describe('resolveTradeDeadlineStatus', () => {
  it('passes only AFTER the deadline week', async () => {
    const season = { id: 'S', currentWeek: 0, status: 'active' }
    expect((await resolveTradeDeadlineStatus(LEAGUE, 11, deps(season, 11).deps)).passed).toBe(false)
    expect((await resolveTradeDeadlineStatus(LEAGUE, 11, deps(season, 12).deps)).passed).toBe(true)
  })

  it('no deadline configured: reads nothing at all', async () => {
    const d = deps({ id: 'S', currentWeek: 16, status: 'active' }, 16)
    for (const none of [null, undefined, 0, -3, 'abc']) {
      await expect(resolveTradeDeadlineStatus(LEAGUE, none, d.deps)).resolves.toMatchObject({ passed: false, by: null, deadlineWeek: null, deadlineAt: null, window: null })
    }
    expect(d.findFirst).not.toHaveBeenCalled()
  })

  it("offseason: last season's week 17 is not past this season's deadline", async () => {
    const d = deps({ id: 'S', currentWeek: 17, status: 'complete' }, 17)
    await expect(resolveTradeDeadlineStatus(LEAGUE, 11, d.deps)).resolves.toMatchObject({ passed: false, deadlineWeek: 11 })
    expect(d.resolveWeek).not.toHaveBeenCalled()
  })
})

describe('normalizeDeadlineWeek', () => {
  it('accepts positive whole weeks, numeric strings included', () => {
    expect(normalizeDeadlineWeek(11)).toBe(11)
    expect(normalizeDeadlineWeek('9')).toBe(9)
    expect(normalizeDeadlineWeek(10.7)).toBe(10)
    expect(normalizeDeadlineWeek(0)).toBeNull()
    expect(normalizeDeadlineWeek(null)).toBeNull()
  })

  it('🛑 99 is how the platforms store "trades never close", not a week: 187 leagues read "Week 99, 84 weeks left"', () => {
    expect(normalizeDeadlineWeek(99)).toBeNull()
    expect(normalizeDeadlineWeek('99')).toBeNull()
    expect(normalizeDeadlineWeek(100)).toBeNull()
    // An 82-game sport's late weeks are real.
    expect(normalizeDeadlineWeek(26)).toBe(26)
  })
})

describe('leagueDeadlineWeek: one rule for the engine and every page', () => {
  const settings = (tradeDeadlineWeek: unknown) => ({ commissionerSettings: { tradeDeadlineWeek } })

  it('an imported league follows its platform: the synced week, not the copy saved at import', () => {
    expect(leagueDeadlineWeek({ platform: 'sleeper', settings: settings(11), tradeDeadlineWeek: 13 })).toBe(13)
    // The platform lifted the deadline since the import.
    expect(leagueDeadlineWeek({ platform: 'sleeper', settings: settings(11), tradeDeadlineWeek: 99 })).toBeNull()
  })

  it('a league AllFantasy runs keeps its commissioner\'s saved choice first', () => {
    expect(leagueDeadlineWeek({ platform: 'manual', settings: settings(11), tradeDeadlineWeek: 13 })).toBe(11)
    expect(leagueDeadlineWeek({ platform: 'manual', settings: {}, tradeDeadlineWeek: 13 })).toBe(13)
  })

  it('an import with nothing synced falls back to the saved copy; nothing at all is no deadline', () => {
    expect(leagueDeadlineWeek({ platform: 'yahoo', settings: settings(10), tradeDeadlineWeek: null })).toBe(10)
    expect(leagueDeadlineWeek({ platform: 'yahoo', settings: null, tradeDeadlineWeek: null })).toBeNull()
  })

  it('the trade engine closes trades on the week the pages print', () => {
    for (const league of [
      { platform: 'sleeper', settings: settings(11), tradeDeadlineWeek: 13 },
      { platform: 'sleeper', settings: settings(11), tradeDeadlineWeek: 99 },
      { platform: 'manual', settings: settings(11), tradeDeadlineWeek: 13 },
    ]) expect(resolveLeagueTradeSettings(league as never).tradeDeadlineWeek ?? null).toBe(leagueDeadlineWeek(league))
  })
})

/* The league page's own reader is inside a large client component; these two lines are what it used to be missing. */
describe('the league page is told the deadline', () => {
  it('🛑 the open league carries its week to the Trades tab, the side rail and the home vitals', async () => {
    const source = (await import('node:fs')).readFileSync('app/league/[leagueId]/LeagueShell.tsx', 'utf8')
    expect(source).toMatch(/^\s*tradeDeadlineWeek: extra\?\.tradeDeadlineWeek,/m)
    expect(source).toMatch(/prismaLeagueToUserLeague\(league, \{[^}]*tradeDeadlineWeek: leagueDeadlineWeek\(league\)/)
  })
})
