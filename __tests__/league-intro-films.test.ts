import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEAGUE_TYPE_MEDIA } from '@/lib/create-league-v2/theme'
import { getConceptIntroVideoUrl } from '@/lib/league-creation/concept-intro-videos'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { getLeagueTypeMedia } from '@/lib/league-media/leagueTypeMedia'
import { resolveSportLeagueIntro } from '@/lib/league-media/sportLeagueIntros'
import { SURVIVOR_LEAGUE_INTRO_VIDEO } from '@/lib/survivor/constants'

const root = (file: string) => path.join(process.cwd(), file)
const publicFile = (url: string) => root(`public${decodeURIComponent(url)}`)
const print = (url: string) => createHash('sha256').update(readFileSync(publicFile(url))).digest('hex')

/** Every word on screen goes through headline(), line() or label(). */
function wordsOf(film: 'survivor' | 'dynasty'): string {
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  return [...page.matchAll(/\b(?:headline|line|label)\('([^']+)'/g)].map((m) => m[1]).join(' | ')
}

describe('each address plays the film it is named after', () => {
  // The Guillotine film once sat at every one of these. It still ships at this address, so it is the control.
  const GUILLOTINE = '/media/draft-intros/snake-draft-intro.mp4'

  it.each([
    '/media/league-intros/redraft-league-intro.mp4',
    '/league-type-redraft-intro.mp4',
    LEAGUE_TYPE_MEDIA.redraft!.fallback!,
  ])('%s is the Redraft clip, not the Guillotine film', (url) => {
    expect(print(url)).toBe(print(getLeagueTypeMedia('redraft').introVideo))
    expect(print(url)).not.toBe(print(GUILLOTINE))
  })

  it('a baseball league plays baseball, not basketball, and not the create page cut without the words', () => {
    const film = resolveSportLeagueIntro({ sport: 'MLB', conceptKey: 'redraft' })!.video
    expect(print(film)).not.toBe(print('/media/create-league/sports/videos/Baseball.mp4'))
    expect(print(film)).not.toBe(print('/media/create-league/sports/videos/Basketball.mp4'))
  })

  it('both Survivor addresses play the same film', () => {
    expect(print(SURVIVOR_LEAGUE_INTRO_VIDEO)).toBe(print(getLeagueTypeMedia('survivor').introVideo))
  })
})

describe.each([
  ['survivor', '/league-type-survivor-intro.mp4'],
  ['dynasty', '/league-type-dynasty-intro.mp4'],
] as const)('the %s film', (concept, film) => {
  const poster = `/media/league-intros/${concept}-poster.jpg`

  it('is the clip every register names, with its own still', () => {
    const seed = LEAGUE_CREATE_OPTIONS_CATALOG_V1.concepts.find((c) => c.id === concept)
    expect(seed?.introVideoUrl).toBe(film)
    expect(seed?.introPosterUrl).toBe(poster)
    expect(getLeagueTypeMedia(concept).introVideo).toBe(film)
    expect(getConceptIntroVideoUrl(concept)).toBe(film)
    expect(LEAGUE_TYPE_MEDIA[concept]?.fallback).toBe(film)
  })

  it('ships at a sensible size', () => {
    for (const url of [film, poster]) {
      const { size } = statSync(publicFile(url))
      expect(size).toBeGreaterThan(20_000)
      expect(size).toBeLessThan(6_000_000)
    }
  })

  it('names no sport, no web address and no "AI": one film plays for every league', () => {
    const words = wordsOf(concept)
    expect(words.split(' | ').length).toBeGreaterThanOrEqual(14)
    expect(words).not.toMatch(/football|basketball|baseball|hockey|soccer|\bNFL\b|\bQB\b|touchdown/i)
    expect(words).not.toMatch(/\.(com|net|ai)\b|\bAI\b/i)
  })
})

describe('the Survivor film tells the real rules', () => {
  const words = wordsOf('survivor')

  it('sends the lowest-scoring tribe to a vote, keeps the top tribe safe, and merges the tribes', () => {
    expect(words).toContain('The top tribe each week | is safe')
    expect(words).toContain('The lowest-scoring tribe | votes someone out')
    expect(words).toContain('THE TRIBES | MERGE')
  })

  it('leaves out what a league can switch off', () => {
    expect(words).not.toMatch(/idol|exile|jury|last (team|tribe) standing|guillotine/i)
  })
})

describe('the Dynasty film tells the real rules', () => {
  const page = readFileSync(root('scripts/media/league-intros/dynasty.html'), 'utf8')

  it('keeps the whole roster and gives no number of rounds or years', () => {
    expect(wordsOf('dynasty')).toContain('Your full roster carries | over every season')
    expect(wordsOf('dynasty')).not.toMatch(/\d|\b(three|four|five) (rounds|years)/i)
  })

  it('stops the robot clip before its misspelled banners appear, at frame 80', () => {
    const [, start, speed, seconds] = page.match(/king\(t, (46) \+ t \* ([\d.]+), [^)]*?([\d.]+)\); glow\(HERO, 300/)!
    expect(Number(start) + Number(speed) * Number(seconds)).toBeLessThan(79)
  })
})
