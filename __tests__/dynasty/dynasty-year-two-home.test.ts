/**
 * Dynasty walkthrough, batch C (2026-12-01): a native dynasty league's Home after its first season ends.
 *  - The championship creates next season's `setup` shell, which moves `League.season` to the next year while
 *    the league still reads "complete". The offseason card took that as the season just played: "Year 2
 *    complete" the day Year 1 ended, no champion, the wrong rollover and kickoff year.
 *  - The new season's Home kept last season's record and rank on every team (`LeagueTeam`), because nothing on
 *    the dynasty path reset them (redraft renewal does).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildDynastyHomeDeck, type DynastyOffseasonInput } from '@/lib/core-app/dynastyLeagueHome'

// A native league that started in 2026, the day after its 2026 final: the year has moved to 2027.
const NATIVE_ROLLED = { season: 2027, sport: 'NFL', platform: 'manual', settings: {}, createdAt: null }
const offseason = (over: Partial<DynastyOffseasonInput> = {}): DynastyOffseasonInput => ({
  stage: 'complete',
  now: new Date('2027-01-10T12:00:00Z'),
  draftAt: null,
  draftLive: false,
  draftScheduled: false,
  keeperDeadlineAt: null,
  rolledOverAt: null,
  nextSeasonStartAt: null,
  ...over,
})
const RAFTERS = { pennants: [{ season: 2026, label: 'Taco Tuesday', mine: true }], openSeason: null, myTitles: 1 }

describe('the offseason card the day after the first final', () => {
  it('the season just played (2026) is complete, and 2027 is next, with its champion', () => {
    const deck = buildDynastyHomeDeck({ league: NATIVE_ROLLED, firstSeasonOnFile: 2026, rafters: RAFTERS, outlook: null, taxi: null, offseason: offseason({ completedSeason: 2026 }) })
    expect(deck.offseason).toMatchObject({ phase: 'season_complete', completedSeason: 2026, nextSeason: 2027, champion: { season: 2026, label: 'Taco Tuesday', mine: true } })
  })

  it('without the loader\'s answer it is what it always was (an imported league\'s year does not move early)', () => {
    const deck = buildDynastyHomeDeck({ league: NATIVE_ROLLED, firstSeasonOnFile: 2026, rafters: RAFTERS, outlook: null, taxi: null, offseason: offseason() })
    expect(deck.offseason).toMatchObject({ completedSeason: 2027, nextSeason: 2028 })
  })

  it('the loader reads the stored shell for the league\'s year to know the year has moved', () => {
    const src = readFileSync('lib/core-app/leagueHome.ts', 'utf8').replace(/\r\n/g, '\n')
    expect(src).toMatch(/^\s*\.findFirst\(\{ where: \{ leagueId: league\.id, status: 'setup', season \}, select: \{ id: true \} \}\)/m)
    expect(src).toMatch(/^\s*const completedSeason = over \? \(shellForSeason \? season - 1 : season\) : season - 1/m)
    expect(src).toMatch(/^\s*completedSeason,\n\s*\}/m)
  })
})
