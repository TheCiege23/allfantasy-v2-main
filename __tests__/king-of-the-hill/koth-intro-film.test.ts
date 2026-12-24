/**
 * The King of the Hill intro is one film for every league, so its words are checked against the rules they
 * state. If a default or a limit changes, this fails until the film is made again
 * (scripts/media/king-of-the-hill-intro/render.mjs).
 */
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { LEAGUE_TYPE_MEDIA } from '@/lib/create-league-v2/theme'
import { KOTH_CREATE_SPORTS, kothStartingBonus } from '@/lib/king-of-the-hill/creation'
import { KOTH_DROP_COUNT_MAX } from '@/lib/king-of-the-hill/rules'
import { getConceptIntroVideoUrl } from '@/lib/league-creation/concept-intro-videos'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { getLeagueTypeMedia } from '@/lib/league-media/leagueTypeMedia'
import { firstEntryIntroKinds } from '@/lib/league/post-create-welcome'

const root = (file: string) => path.join(process.cwd(), file)
const FILM = '/media/league-intros/king-of-the-hill.mp4'

describe('the King of the Hill intro film', () => {
  const scene = readFileSync(root('scripts/media/king-of-the-hill-intro/scene.html'), 'utf8')

  it('names no number for the bonus, because every sport starts on its own, and says a commissioner can change it', () => {
    expect(new Set(KOTH_CREATE_SPORTS.map(kothStartingBonus)).size).toBeGreaterThan(1)
    expect(scene).toContain("headline('BONUS'")
    expect(scene).not.toMatch(/(headline|line)\('[^']*\+\d/)
    expect(scene).toContain('commissioner can change it.')
  })

  it('states the most players a King can lose', () => {
    expect(scene).toContain(`'Up to ${KOTH_DROP_COUNT_MAX} top scorers hit waivers,'`)
  })

  it('is the clip every register names for the format', () => {
    const concept = LEAGUE_CREATE_OPTIONS_CATALOG_V1.concepts.find((c) => c.id === 'king_of_the_hill')
    expect(concept?.introVideoUrl).toBe(FILM)
    expect(getLeagueTypeMedia('king_of_the_hill').introVideo).toBe(FILM)
    expect(getConceptIntroVideoUrl('king_of_the_hill')).toBe(FILM)
    expect(LEAGUE_TYPE_MEDIA.king_of_the_hill?.fallback).toBe(FILM)
  })

  it.each(['redraft', 'keeper'])('has no other first-entry intro ahead of it in a new %s league', (leagueType) => {
    expect(firstEntryIntroKinds({ leagueType, leagueVariant: 'king_of_the_hill' })).toEqual([])
  })

  it.each([FILM, concept('introPosterUrl'), LEAGUE_TYPE_MEDIA.king_of_the_hill!.video])('%s ships and is a sensible size', (url) => {
    const { size } = statSync(root(`public${decodeURIComponent(url)}`))
    expect(size).toBeGreaterThan(20_000)
    expect(size).toBeLessThan(6_000_000)
  })
})

function concept(key: 'introPosterUrl') {
  return LEAGUE_CREATE_OPTIONS_CATALOG_V1.concepts.find((c) => c.id === 'king_of_the_hill')![key]
}
