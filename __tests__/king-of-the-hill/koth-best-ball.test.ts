/**
 * King of the Hill with best ball lineups (lib/king-of-the-hill/bestBall.ts): one rule changes, how lineups are set.
 *
 *   - Scoring's own test (`lineupSetsItself`) says yes only when the rule and the lineup flag agree, in a King of
 *     the Hill league. A flag alone, such as an imported Sleeper league's, changes nothing.
 *   - It is never read as a Classic Best Ball league: waivers and trades stay open. The players a dethroned King
 *     loses go to waivers, so a league that read as draft-only would strand them.
 */
import { describe, expect, it } from 'vitest'
import { resolveBestBallLeagueState } from '@/lib/bestball/bestBallLeagueState'
import { bestBallTradesClosed } from '@/lib/bestball/bestBallTradeTabs'
import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { isBestBallKingOfTheHill, kothBestBallSwitch } from '@/lib/king-of-the-hill/bestBall'
import { KOTH_DEFAULT_RULES, kingOfTheHillRuleLines, normalizeKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { resolveBestBallRosterPolicy } from '@/lib/waiver-wire/season-phase-gate'
import { leagueIsBestBall } from '@/lib/redraft/scoringEngine'

const league = (over: Record<string, unknown> = {}, rule = true, flag: unknown = true) => ({
  platform: 'allfantasy', sport: 'NFL', leagueType: 'redraft', leagueVariant: 'king_of_the_hill', isDynasty: false,
  bestBallMode: false, guillotineMode: false, bbWaiversEnabled: false, bbFaEnabled: false, status: 'in_season', lifecycleState: 'in_season',
  settings: {
    ...(flag === 'absent' ? {} : { best_ball: flag }),
    conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, bestBall: rule } },
    conceptRules: { concept: 'redraft', aliasTags: ['king_of_the_hill'] },
  },
  ...over,
})

describe('which leagues it is', () => {
  it.each(['redraft', 'keeper'])('a King of the Hill %s league with the rule and the flag', (leagueType) => {
    expect(isBestBallKingOfTheHill(league({ leagueType }))).toBe(true)
    expect(lineupSetsItself(league({ leagueType }))).toBe(true)
    expect(leagueIsBestBall(league({ leagueType }))).toBe(true)
    expect(isBestBallLeagueRow(league({ leagueType }))).toBe(true)
  })

  it('🛑 one half without the other changes nothing', () => {
    expect(lineupSetsItself(league({}, false, true)), 'flag only').toBe(false)
    expect(lineupSetsItself(league({}, false, 1)), 'an import’s own flag').toBe(false)
    expect(lineupSetsItself(league({}, true, 'absent')), 'rule only').toBe(false)
    expect(lineupSetsItself(league({}, true, false)), 'rule with the flag off').toBe(false)
  })

  it('a league that is not King of the Hill any more is not one, whatever its old rules say', () => {
    const settings = { best_ball: true, conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, bestBall: true } }, conceptRules: { concept: 'dynasty', aliasTags: [] } }
    expect(lineupSetsItself({ leagueType: 'dynasty', leagueVariant: 'dynasty', settings })).toBe(false)
  })

  it('is off unless it is really switched on', () => {
    expect(KOTH_DEFAULT_RULES.bestBall).toBe(false)
    for (const value of [undefined, null, 'true', 1, {}]) expect(normalizeKingOfTheHillRules({ bestBall: value }).bestBall, String(value)).toBe(false)
  })
})

describe('what stays the same', () => {
  it('🛑 waivers and trades stay open: it is not a draft-only Best Ball league', () => {
    expect(resolveBestBallLeagueState(league())).toEqual({
      shape: 'king_of_the_hill', lineupSetsItself: true, scoringPeriod: 'weekly', competition: 'head_to_head',
      transactions: { waivers: null, freeAgency: null, trades: null },
    })
    expect(resolveBestBallRosterPolicy(league())).toBeNull()
    expect(bestBallTradesClosed(league())).toBe(false)
    // The commissioner's tools: no lineups to chase, but moves are still expected.
    expect(commissionerActivityRules(league() as never)).toMatchObject({ inSeason: true, lineupsExpected: false, tradesDisabled: false, waiversDisabled: false, inactivityExpected: true })
    // A Classic Best Ball league is still draft-only.
    const classic = league({ leagueType: 'best_ball', leagueVariant: null, bestBallMode: true, settings: {} })
    expect(resolveBestBallLeagueState(classic)).toMatchObject({ shape: 'classic', transactions: { waivers: false, trades: false } })
    expect(commissionerActivityRules(classic as never)).toMatchObject({ tradesDisabled: true, waiversDisabled: true })
  })

  it('the season in words says it once, and only when it is on', () => {
    const plain = kingOfTheHillRuleLines(KOTH_DEFAULT_RULES)
    const bestBall = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES, bestBall: true })
    expect(plain.join(' ')).not.toMatch(/best ball/i)
    expect(bestBall.filter((line) => !plain.includes(line))).toEqual(['Best ball lineups: nobody sets a lineup. Each week every team is scored on its best possible one.'])
    expect(bestBall.length).toBe(plain.length + 1)
  })
})

describe('when it can be switched', () => {
  it.each([['setup', 'open'], ['pre_draft', 'open'], ['drafting', 'locked'], ['in_season', 'locked'], ['complete', 'locked']])('%s: %s', (stage, expected) => {
    expect(kothBestBallSwitch({ platform: 'allfantasy', status: stage, lifecycleState: stage })).toBe(expected)
  })
  it('an imported league is not offered it, and a league with no known stage is locked', () => {
    expect(kothBestBallSwitch({ platform: 'sleeper', status: 'pre_draft', lifecycleState: 'pre_draft' })).toBe('not_offered')
    expect(kothBestBallSwitch({ platform: 'allfantasy', status: null, lifecycleState: null })).toBe('locked')
  })
})
