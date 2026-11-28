import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getDraftCrestUrl,
  getLeagueCrestUrl,
  getSportCrestUrl,
} from '@/lib/league-media/leagueCrest'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER']
const LEAGUE_TYPES = [
  'redraft', 'dynasty', 'keeper', 'best_ball', 'devy', 'c2c', 'guillotine', 'survivor',
  'survivor_guillotine', 'zombie', 'big_brother', 'king_of_the_hill', 'pirate', 'tournament',
  'salary_cap', 'idp',
]
const DRAFT_TYPES = ['snake', 'linear', 'auction', 'rookie', 'supplemental', 'mock', 'offline', 'auto']

const onDisk = (url: string) => existsSync(join(process.cwd(), 'public', url))

describe('league crests', () => {
  it('maps sport + league type to a crest path', () => {
    expect(getLeagueCrestUrl('dynasty', 'NFL')).toBe('/crests/leagues/nfl/dynasty.webp')
    expect(getLeagueCrestUrl('bestball', 'nba')).toBe('/crests/leagues/nba/best_ball.webp')
    expect(getLeagueCrestUrl('merged_devy_c2c', 'NCAAF')).toBe('/crests/leagues/ncaaf/c2c.webp')
    expect(getLeagueCrestUrl('koth', 'MLB')).toBe('/crests/leagues/mlb/king_of_the_hill.webp')
  })

  it('returns null for an unknown sport or league type, so callers keep their fallback', () => {
    expect(getLeagueCrestUrl('dynasty', 'CRICKET')).toBeNull()
    expect(getLeagueCrestUrl('dynasty', null)).toBeNull()
    expect(getLeagueCrestUrl('not_a_format', 'NFL')).toBeNull()
  })

  it('maps draft types, folding third-round reversal into snake', () => {
    expect(getDraftCrestUrl('auction', 'NFL')).toBe('/crests/drafts/nfl/auction.webp')
    expect(getDraftCrestUrl('third_round_reversal', 'NHL')).toBe('/crests/drafts/nhl/snake.webp')
    expect(getDraftCrestUrl('nope', 'NFL')).toBeNull()
  })

  it('has a file on disk for every sport, league type and draft type it can return', () => {
    for (const sport of SPORTS) {
      expect(onDisk(getSportCrestUrl(sport)!)).toBe(true)
      for (const t of LEAGUE_TYPES) expect(onDisk(getLeagueCrestUrl(t, sport)!), `${sport}/${t}`).toBe(true)
      for (const t of DRAFT_TYPES) expect(onDisk(getDraftCrestUrl(t, sport)!), `${sport}/${t}`).toBe(true)
    }
  })
})
