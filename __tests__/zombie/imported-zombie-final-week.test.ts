import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getZombieSeasonSchedule, importedZombieFinalWeek } from '@/lib/zombie/zombieSeasonSchedule'

/**
 * An imported league's outbreak runs its own regular season, never past the Zombie schedule a native league of
 * the sport plays. Until 2026-12-13 the cap was `seasonLength`, a hand-kept number 1-5 weeks short in five sports.
 */
const SPORTS = [
  { sport: 'NFL', weeks: 18 },
  { sport: 'NBA', weeks: 25 },
  { sport: 'MLB', weeks: 27 },
  { sport: 'NHL', weeks: 28 },
  { sport: 'NCAAF', weeks: 15 },
  { sport: 'NCAAB', weeks: 18 },
  { sport: 'SOCCER', weeks: 38 },
]

describe('importedZombieFinalWeek', () => {
  it.each(SPORTS)('$sport: a league with no playoffs runs the whole Zombie schedule ($weeks weeks)', ({ sport, weeks }) => {
    expect(getZombieSeasonSchedule(sport).totalWeeks).toBe(weeks)
    expect(importedZombieFinalWeek(sport, { totalWeeks: 60, playoffStartWeek: 61 })).toBe(weeks)
  })

  it('stops the week before the imported playoffs start', () => {
    expect(importedZombieFinalWeek('NBA', { totalWeeks: 25, playoffStartWeek: 21 })).toBe(20)
  })

  it("never runs past the imported league's own season", () => {
    expect(importedZombieFinalWeek('NHL', { totalWeeks: 22, playoffStartWeek: 23 })).toBe(22)
  })
})

/*
 * The in-place conversion copies the provider schedule through this week, and the takeover refuses any matchup
 * after its own final week. If the two computed it differently, every takeover would be refused. Code lines
 * only (comments skipped), so prose that names either function cannot satisfy or trip the check.
 */
describe('both import paths use it', () => {
  const codeLines = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8')
    .split(/\r?\n/).filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))

  it.each(['lib/zombie/importedTakeover.ts', 'lib/league/convertImportedLeagueInPlace.ts'])('%s', (file) => {
    const lines = codeLines(file)
    expect(lines.filter(line => /importedZombieFinalWeek\(/.test(line))).toHaveLength(1)
    expect(lines.filter(line => /\.seasonLength\b/.test(line))).toEqual([])
  })
})
