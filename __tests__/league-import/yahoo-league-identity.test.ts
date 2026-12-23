import { describe, expect, it } from 'vitest'
import {
  isDatedYahooTeamKey,
  isPastedYahooTeamKey,
  parseYahooLeagueKey,
  undatedYahooLeagueKey,
} from '@/lib/league-import/yahoo/yahooLeagueIdentity'

describe('the two ways Yahoo names one league', () => {
  it('reads the league number out of either, and says which one means the same league for good', () => {
    expect(parseYahooLeagueKey('470.l.424242')).toEqual({ game: '470', number: '424242', dated: true })
    expect(parseYahooLeagueKey(' NFL.L.424242 ')).toEqual({ game: 'nfl', number: '424242', dated: false })
  })

  it('is not fooled by a team key, a bare number or nothing at all', () => {
    for (const key of ['470.l.424242.t.4', '424242', 'nfl.l.', '.l.5', 'nfl1.l.5', '', null, undefined]) {
      expect(parseYahooLeagueKey(key), String(key)).toBeNull()
    }
  })

  it("writes a league's undated key from its sport", () => {
    expect(undatedYahooLeagueKey('NFL', '424242')).toBe('nfl.l.424242')
    expect(undatedYahooLeagueKey(' NHL ', '5')).toBe('nhl.l.5')
  })
})

describe("whose key a team carries: Yahoo's, or a paste's", () => {
  it('tells them apart, and every other shape is neither', () => {
    expect([isDatedYahooTeamKey('470.l.424242.t.7'), isPastedYahooTeamKey('470.l.424242.t.7')]).toEqual([true, false])
    expect([isDatedYahooTeamKey('nfl.l.424242.t.7'), isPastedYahooTeamKey('nfl.l.424242.t.7')]).toEqual([false, true])
    // ESPN, Sleeper, Fantrax and a Yahoo LEAGUE key must never look like a team to rename.
    for (const key of ['7', '1359284500814647296', '470.l.424242', 'nfl.l.424242', '470.l.424242.t.', 'x470.l.5.t.1', '', null, undefined]) {
      expect([isDatedYahooTeamKey(key), isPastedYahooTeamKey(key)], String(key)).toEqual([false, false])
    }
  })
})
