import { describe, expect, it } from 'vitest'
import {
  SCHEDULED_REDRAFT_SPORTS,
  startsAtScheduledTimeRegardlessOfAutostart as starts,
  startsAtScheduledTimeWhenAutostartOn as startsWithToggle,
} from '@/lib/draft/redraftScheduledStart'

const REDRAFT = {
  sport: 'NFL', leagueType: 'redraft', isDynasty: false, platform: 'allfantasy',
  survivorMode: false, guillotineMode: false, leagueVariant: null,
}

describe('startsAtScheduledTimeRegardlessOfAutostart', () => {
  it('is true for a native NFL redraft league', () => {
    expect(starts(REDRAFT)).toBe(true)
  })

  it.each(['NBA', 'NHL', 'MLB'])('is true for a native %s redraft league', (sport) => {
    expect(starts({ ...REDRAFT, sport })).toBe(true)
  })

  it.each(['NFL', 'NBA', 'NHL', 'MLB'])('is true for a native Classic Best Ball %s league', (sport) => {
    expect(starts({ ...REDRAFT, sport, leagueType: 'best_ball' })).toBe(true)
  })

  // Pirate Redraft is stored as leagueType 'pirate'; it was in no starter, so the room counted down to nothing.
  it.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER'])('is true for a native Pirate Redraft %s league', (sport) => {
    expect(starts({ ...REDRAFT, sport, leagueType: 'pirate', leagueVariant: 'pirate' })).toBe(true)
  })

  it('is true for Pirate Best Ball and false for an imported or dynasty-flagged Pirate league', () => {
    expect(starts({ ...REDRAFT, leagueType: 'best_ball', leagueVariant: 'pirate' })).toBe(true)
    expect(starts({ ...REDRAFT, leagueType: 'pirate', leagueVariant: 'pirate', platform: 'sleeper' })).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: 'pirate', leagueVariant: 'pirate', isDynasty: true })).toBe(false)
  })

  it('leaves Pirate Keeper to the Autostart switch, like any keeper league', () => {
    expect(starts({ ...REDRAFT, leagueType: 'keeper', leagueVariant: 'pirate' })).toBe(false)
  })

  it('is false for dynasty or imported best ball, and for Guilly + Best Ball', () => {
    expect(starts({ ...REDRAFT, leagueType: 'best_ball', isDynasty: true })).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: 'best_ball', platform: 'sleeper' })).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: 'guillotine', guillotineMode: true })).toBe(false)
  })

  it('treats a null platform as native, as the server does', () => {
    expect(starts({ ...REDRAFT, platform: null })).toBe(true)
  })

  it('is false for survivor and Guilly leagues, which still honour the toggle', () => {
    expect(starts({ ...REDRAFT, survivorMode: true })).toBe(false)
    expect(starts({ ...REDRAFT, guillotineMode: true })).toBe(false)
    expect(starts({ ...REDRAFT, leagueVariant: 'guillotine' })).toBe(false)
  })

  it('is false for dynasty and keeper leagues', () => {
    expect(starts({ ...REDRAFT, isDynasty: true })).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: 'dynasty' })).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: 'keeper' })).toBe(false)
  })

  it('is false for an imported league', () => {
    expect(starts({ ...REDRAFT, platform: 'sleeper' })).toBe(false)
    expect(starts({ ...REDRAFT, platform: 'espn' })).toBe(false)
  })

  it('is false for a sport no league is made in', () => {
    expect(starts({ ...REDRAFT, sport: 'CRICKET' })).toBe(false)
    expect(starts({ ...REDRAFT, sport: 'ncaab' })).toBe(false)
  })

  it('is false when the league data is missing, so the toggle stays visible', () => {
    expect(starts(null)).toBe(false)
    expect(starts(undefined)).toBe(false)
    expect(starts({ ...REDRAFT, leagueType: undefined })).toBe(false)
    expect(starts({ ...REDRAFT, isDynasty: undefined })).toBe(false)
    expect(starts({ ...REDRAFT, sport: undefined })).toBe(false)
  })

  it('covers every sport a native league is made in, college and soccer included', () => {
    expect([...SCHEDULED_REDRAFT_SPORTS].sort()).toEqual(['MLB', 'NBA', 'NCAAB', 'NCAAF', 'NFL', 'NHL', 'SOCCER'])
    for (const sport of ['NCAAB', 'NCAAF', 'SOCCER']) expect(starts({ ...REDRAFT, sport })).toBe(true)
  })
})

describe('startsAtScheduledTimeWhenAutostartOn', () => {
  const KEEPER = { ...REDRAFT, leagueType: 'keeper' }

  it.each(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER'])('is true for a native %s keeper league and for Pirate Keeper', (sport) => {
    expect(startsWithToggle({ ...KEEPER, sport })).toBe(true)
    expect(startsWithToggle({ ...KEEPER, sport, leagueVariant: 'pirate' })).toBe(true)
  })

  it('reads the type whatever its case, and a null platform as native', () => {
    expect(startsWithToggle({ ...KEEPER, leagueType: 'Keeper' })).toBe(true)
    expect(startsWithToggle({ ...KEEPER, platform: null })).toBe(true)
  })

  it('is false for the types another starter already owns', () => {
    expect(startsWithToggle(REDRAFT)).toBe(false)
    expect(startsWithToggle({ ...REDRAFT, leagueType: 'pirate', leagueVariant: 'pirate' })).toBe(false)
    expect(startsWithToggle({ ...REDRAFT, leagueType: 'best_ball' })).toBe(false)
    expect(startsWithToggle({ ...KEEPER, isDynasty: true })).toBe(false)
    expect(startsWithToggle({ ...REDRAFT, leagueType: 'dynasty', isDynasty: true })).toBe(false)
  })

  it('is false for imported, Survivor and Guilly keeper leagues, and for no league', () => {
    expect(startsWithToggle({ ...KEEPER, platform: 'sleeper' })).toBe(false)
    expect(startsWithToggle({ ...KEEPER, survivorMode: true })).toBe(false)
    expect(startsWithToggle({ ...KEEPER, guillotineMode: true })).toBe(false)
    expect(startsWithToggle({ ...KEEPER, leagueVariant: 'guillotine' })).toBe(false)
    expect(startsWithToggle(null)).toBe(false)
    expect(startsWithToggle(undefined)).toBe(false)
  })
})
