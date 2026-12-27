import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getDraftCrestUrl,
  getLeagueCrestUrl,
  getLeagueCrestUrlFor,
  getSportCrestUrl,
} from '@/lib/league-media/leagueCrest'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER']
const LEAGUE_TYPES = [
  'redraft', 'dynasty', 'keeper', 'best_ball', 'devy', 'c2c', 'guillotine', 'survivor',
  'survivor_guillotine', 'zombie', 'big_brother', 'king_of_the_hill', 'pirate', 'tournament',
  'salary_cap', 'idp', 'merged_devy', 'efl',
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

  it('gives EFL its own crest from the stored `efl` concept and the EFL Dynasty spellings', () => {
    expect(getLeagueCrestUrl('efl', 'NFL')).toBe('/crests/leagues/nfl/efl.webp')
    expect(getLeagueCrestUrl('efl_dynasty', 'NFL')).toBe('/crests/leagues/nfl/efl.webp')
    expect(getLeagueCrestUrl('merged-devy', 'NBA')).toBe('/crests/leagues/nba/merged_devy.webp')
  })

  it('uses the confirmed concept over the base-format column for EFL, Pirate and Survivor Guilly', () => {
    const confirmed = (type: string) => ({ leagueTypeConfirmation: { type } })
    expect(getLeagueCrestUrl('dynasty', 'NFL', confirmed('efl'))).toBe('/crests/leagues/nfl/efl.webp')
    expect(getLeagueCrestUrl('redraft', 'NFL', confirmed('pirate'))).toBe('/crests/leagues/nfl/pirate.webp')
    expect(getLeagueCrestUrl('guillotine', 'NBA', confirmed('survivor_guillotine'))).toBe(
      '/crests/leagues/nba/survivor_guillotine.webp',
    )
    const eflPin = {
      conceptRules: { extensions: { commissionerTemplate: { id: 'efl_promotion_relegation_dynasty', version: '1.1.0' } } },
    }
    expect(getLeagueCrestUrl('dynasty', 'NFL', eflPin)).toBe('/crests/leagues/nfl/efl.webp')
    // No confirmation and no pin: the column decides, as before.
    expect(getLeagueCrestUrl('dynasty', 'NFL', {})).toBe('/crests/leagues/nfl/dynasty.webp')
  })

  it('gives a Survivor Guilly league made here its own crest: its type says Redraft and only its variant names it', () => {
    for (const sport of SPORTS) {
      expect(getLeagueCrestUrl('redraft', sport, {}, 'survivor_guillotine')).toBe(
        `/crests/leagues/${sport.toLowerCase()}/survivor_guillotine.webp`,
      )
    }
    const made = { sport: 'NBA', leagueType: 'redraft', leagueVariant: 'survivor_guillotine', settings: {} }
    expect(getLeagueCrestUrlFor(made)).toBe('/crests/leagues/nba/survivor_guillotine.webp')
    // Any other variant leaves the type to decide.
    expect(getLeagueCrestUrlFor({ ...made, leagueVariant: 'standard' })).toBe('/crests/leagues/nba/redraft.webp')
    expect(getLeagueCrestUrl('redraft', 'NBA', {}, null)).toBe('/crests/leagues/nba/redraft.webp')
  })

  /* A caller that leaves the variant out gets the Redraft crest without a word. */
  it('is handed the variant by every screen that reads its own leagues', () => {
    const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')
    for (const file of [
      'app/core/(shell)/[[...screen]]/page.tsx',
      'app/league/[leagueId]/page.tsx',
      'app/dashboard/components/LeagueTypeIcon.tsx',
    ]) {
      const calls = source(file).match(/getLeagueCrestUrl\(.*$/gm) ?? []
      expect(calls.length, file).toBeGreaterThan(0)
      for (const call of calls) expect(call, file).toContain('leagueVariant')
    }
    expect(source('lib/core-app/waiversBoard.ts')).toMatch(/leagueType: true,\s+(\/\/.*\s+)?leagueVariant: true,/)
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

describe('leagueImageUrl', () => {
  it("keeps the league's own art and falls back to its crest when there is none", async () => {
    const { leagueImageUrl, managerArtUrl } = await import('@/lib/core-app/leagueArt')
    expect(leagueImageUrl({ logoUrl: 'https://x.test/logo.png', sport: 'NFL', leagueType: 'dynasty' })).toBe(
      'https://x.test/logo.png',
    )
    expect(leagueImageUrl({ sport: 'NFL', leagueType: 'dynasty' })).toBe('/crests/leagues/nfl/dynasty.webp')
    expect(leagueImageUrl({ sport: 'NBA', leagueType: null })).toBe('/crests/leagues/nba/redraft.webp')
    expect(
      leagueImageUrl({ sport: 'NFL', leagueType: 'dynasty', settings: { leagueTypeConfirmation: { type: 'efl' } } }),
    ).toBe('/crests/leagues/nfl/efl.webp')
    // No known sport: no crest, so the monogram stays the last fallback.
    expect(leagueImageUrl({ sport: 'CRICKET', leagueType: 'dynasty' })).toBeNull()
    // Managers never get a league crest.
    expect(managerArtUrl({ avatarUrl: null, platform: 'sleeper' })).toBeNull()
  })
})
