// @vitest-environment jsdom
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZombieIntroModal } from '@/components/zombie/ZombieIntroModal'
import { LEAGUE_TYPE_MEDIA } from '@/lib/create-league-v2/theme'
import { getConceptIntroVideoUrl } from '@/lib/league-creation/concept-intro-videos'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { getLeagueTypeMedia } from '@/lib/league-media/leagueTypeMedia'
import { zombieExperienceDefaults } from '@/lib/zombie/zombieExperience'

const FILM = '/league-type-zombie-intro.mp4'
const POSTER = '/media/league-intros/zombie-poster.jpg'
const root = (file: string) => path.join(process.cwd(), file)
const concept = LEAGUE_CREATE_OPTIONS_CATALOG_V1.concepts.find((c) => c.id === 'zombie')

describe('the Zombie League intro film', () => {
  const scene = readFileSync(root('scripts/media/zombie-intro/scene.html'), 'utf8')
  // Every word on screen goes through headline() or line().
  const words = [...scene.matchAll(/\b(?:headline|line)\('([^']+)'/g)].map((m) => m[1])
  const script = words.join(' | ')

  it('finds the words it checks', () => {
    expect(words).toContain('THE OUTBREAK')
    expect(words).toContain('WHISPERER')
    expect(words.length).toBeGreaterThanOrEqual(17)
  })

  it('names no number, because Simple and Enhanced need different numbers of serums', () => {
    expect(zombieExperienceDefaults('simple').serumReviveCount).not.toBe(zombieExperienceDefaults('enhanced').serumReviveCount)
    expect(script).not.toMatch(/\d|\b(one|two|three)\b/i)
  })

  it('leaves out what Simple leagues do not have', () => {
    expect(zombieExperienceDefaults('simple')).toMatchObject({ weaponTopTwoActive: false, ambushCountPerWeek: 0 })
    expect(script).not.toMatch(/weapon|ambush|bash|maul/i)
  })

  it('calls the Zombie loss a default, because a league can switch it off', () => {
    expect(readFileSync(root('lib/zombie/ZombieLeagueConfig.ts'), 'utf8')).toContain('infectionLossToZombie: input.infectionLossToZombie ?? true')
    expect(script).toContain('By default, a loss to a | Zombie turns you too')
  })

  it('promises no title and no elimination: the format has neither', () => {
    expect(script).toContain('NO PLAYOFFS')
    expect(script).not.toMatch(/champion|eliminat|guillotine|trophy/i)
  })

  it('is the clip every register names, with its own still', () => {
    expect(concept?.introVideoUrl).toBe(FILM)
    expect(concept?.introPosterUrl).toBe(POSTER)
    expect(getLeagueTypeMedia('zombie').introVideo).toBe(FILM)
    expect(getConceptIntroVideoUrl('zombie')).toBe(FILM)
    expect(LEAGUE_TYPE_MEDIA.zombie?.fallback).toBe(FILM)
  })

  it.each([FILM, POSTER])('%s ships and is a sensible size', (url) => {
    const { size } = statSync(root(`public${url}`))
    expect(size).toBeGreaterThan(20_000)
    expect(size).toBeLessThan(6_000_000)
  })
})

describe('ZombieIntroModal', () => {
  const onClose = vi.fn()
  const show = () => render(<ZombieIntroModal leagueId="L1" userId="U1" leagueName="Graveyard Shift" enabled onClose={onClose} />)
  const seen = () => window.localStorage.getItem('af_zombie_intro_seen_L1_U1')

  beforeEach(() => {
    window.localStorage.clear()
    onClose.mockClear()
  })
  afterEach(cleanup)

  it('plays the film and offers sound', () => {
    show()
    expect(screen.getByTestId('concept-intro-video').getAttribute('src')).toBe(FILM)
    expect(screen.getByTestId('concept-intro-video').getAttribute('poster')).toBe(POSTER)
    expect(screen.getByTestId('concept-intro-unmute')).toBeTruthy()
    // The zombie home has no replay button, so the player must not promise one.
    expect(screen.getByTestId('concept-intro-overlay').textContent).not.toMatch(/replay/i)
  })

  it.each([
    ['Skip', () => fireEvent.click(screen.getByTestId('concept-intro-skip'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['the end of the film', () => fireEvent.ended(screen.getByTestId('concept-intro-video'))],
  ])('closes on %s and does not play again', (_how, leave) => {
    show()
    leave()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(seen()).toBe('1')
    cleanup()
    show()
    expect(screen.queryByTestId('concept-intro-overlay')).toBeNull()
  })

  it('does not count a film that failed to load as seen', () => {
    show()
    fireEvent.error(screen.getByTestId('concept-intro-video'))
    expect(screen.queryByTestId('concept-intro-overlay')).toBeNull()
    expect(seen()).toBeNull()
  })
})
