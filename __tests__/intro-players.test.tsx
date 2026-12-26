// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DraftIntroVideoOverlay } from '@/components/draft/DraftIntroVideoOverlay'
import { ConceptIntroVideoOverlay } from '@/components/league/ConceptIntroVideoOverlay'
import { TournamentIntroVideoOverlay } from '@/components/tournament/TournamentIntroVideoOverlay'

const onDismiss = vi.fn()
const league = () => render(<ConceptIntroVideoOverlay open conceptLabel="Pirate" videoSrc="/film.mp4" onDismiss={onDismiss} />)
const draft = () => render(<DraftIntroVideoOverlay open draftTypeLabel="Snake Draft" videoSrc="/film.mp4" onDismiss={onDismiss} />)
const tournament = () => render(<TournamentIntroVideoOverlay leagueId="L1" tournamentId="T1" tournamentName="Winter Cup" />)
const seen = () => window.localStorage.getItem('af.tournamentIntroSeen.T1.L1')

beforeEach(() => {
  window.localStorage.clear()
  onDismiss.mockClear()
})
afterEach(cleanup)

/** jsdom loads no video, so the film's own size is handed to the player the way a browser would. */
function filmLoads(testId: string, width: number, height: number) {
  const video = screen.getByTestId(testId)
  Object.defineProperty(video, 'videoWidth', { value: width, configurable: true })
  Object.defineProperty(video, 'videoHeight', { value: height, configurable: true })
  fireEvent.loadedMetadata(video)
  return video
}

describe.each([
  ['league', 'concept-intro', league],
  ['draft room', 'draft-intro', draft],
  ['tournament', 'tournament-intro', tournament],
] as const)('the %s intro player', (_name, id, show) => {
  it('never lets the film grow taller than the screen, so Skip stays on it', () => {
    show()
    const frame = filmLoads(`${id}-video`, 1280, 720).parentElement!
    expect(frame.style.maxWidth).toContain('100dvh')
    // Skip and Close sit in their own row, outside the film's frame.
    expect(frame.contains(screen.getByTestId(`${id}-skip`))).toBe(false)
    expect(frame.contains(screen.getByTestId(`${id}-close`))).toBe(false)
  })

  it('takes the shape of an upright film instead of showing it as a thin strip', () => {
    show()
    const frame = screen.getByTestId(`${id}-video`).parentElement!
    expect(frame.style.maxWidth).toContain('1.7778')
    filmLoads(`${id}-video`, 464, 688)
    expect(frame.style.maxWidth).toContain('0.6744')
  })

  it('offers sound, and a finger-sized Skip and Close', () => {
    show()
    expect(screen.getByTestId(`${id}-unmute`)).toBeTruthy()
    expect(screen.getByTestId(`${id}-skip`).className).toContain('min-h-11')
    expect(screen.getByTestId(`${id}-close`).className).toContain('h-11 w-11')
  })
})

describe('the draft room intro', () => {
  it('says which draft it is, and sits above the draft room', () => {
    draft()
    const overlay = screen.getByRole('dialog', { name: 'Snake Draft draft intro video' })
    expect(overlay.textContent).toContain('Draft Room: Snake Draft')
    expect(overlay.className).toContain('z-[85]')
    expect(overlay.textContent).not.toMatch(/replay/i)
  })

  it.each([
    ['Skip', () => fireEvent.click(screen.getByTestId('draft-intro-skip'))],
    ['Close', () => fireEvent.click(screen.getByTestId('draft-intro-close'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['the end of the film', () => fireEvent.ended(screen.getByTestId('draft-intro-video'))],
    // A film that cannot play must never stand between a manager and a live draft.
    ['a film that will not load', () => fireEvent.error(screen.getByTestId('draft-intro-video'))],
  ])('closes on %s', (_how, leave) => {
    draft()
    leave()
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe('the tournament intro', () => {
  it('plays a film that ships', () => {
    tournament()
    const video = screen.getByTestId('tournament-intro-video')
    for (const attribute of ['src', 'poster']) {
      const url = video.getAttribute(attribute)!
      expect(existsSync(path.join(process.cwd(), 'public', decodeURIComponent(url))), url).toBe(true)
    }
    // Control: the address it used to name does not exist.
    expect(existsSync(path.join(process.cwd(), 'public/videos/tournament-intro.mp4'))).toBe(false)
  })

  it.each([
    ['Skip', () => fireEvent.click(screen.getByTestId('tournament-intro-skip'))],
    ['the end of the film', () => fireEvent.ended(screen.getByTestId('tournament-intro-video'))],
  ])('closes on %s and does not play again', (_how, leave) => {
    tournament()
    leave()
    expect(seen()).toBeTruthy()
    cleanup()
    tournament()
    expect(screen.queryByTestId('tournament-intro-overlay')).toBeNull()
  })

  it('does not count a film that failed to load as seen', () => {
    tournament()
    fireEvent.error(screen.getByTestId('tournament-intro-video'))
    expect(screen.queryByTestId('tournament-intro-overlay')).toBeNull()
    expect(seen()).toBeNull()
  })
})
