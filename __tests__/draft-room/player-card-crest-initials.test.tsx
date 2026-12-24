/**
 * Player card row: the crest badge sits over the avatar's bottom-right corner, which is where the
 * second initial of a player with no photo is drawn. With real school crests on college prospects
 * (none of whom has a photo) "TY" read as "T" and a crest. With a crest, the initials move up and
 * left, clear of it; with none they stay centred.
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DraftPlayerCard } from '@/components/app/draft-room/DraftPlayerCard'
import { PlayerAvatar } from '@/components/app/draft-room/PlayerAvatar'
import { normalizeDraftPlayer } from '@/lib/draft-sports-models/normalize-draft-player'

afterEach(cleanup)

const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

function rowInitials(extra: Record<string, unknown> = {}) {
  const { container } = render(
    <ul>
      <DraftPlayerCard name="Tounde Yessoufou" position="G" team="St. John's Red Storm" draftSport="NBA"
        variant="row" testId="c0" {...extra} />
    </ul>,
  )
  const initials = container.querySelector('[data-testid$="-initials"]')
  expect(initials?.textContent).toBe('TY')
  return classes(initials)
}

describe('player card row with a crest', () => {
  it('moves the initials up and left of the crest badge', () => {
    const got = rowInitials()
    expect(got).toContain('-left-1')
    expect(got).toContain('-top-1')
    // Still positioned relative to its own spot: the offset classes do nothing without it.
    expect(got).toContain('relative')
  })

  it('moves them a little further on the larger redraft row, whose badge is larger', () => {
    const got = rowInitials({ presentationVariant: 'redraft_snake' })
    expect(got).toContain('-left-[5px]')
    expect(got).toContain('-top-[5px]')
    expect(got).not.toContain('-left-1')
  })

  it('leaves them centred when the row has no crest to draw', () => {
    // No team and no logo address at all. (A bare `team: null` is not that: the display model fills
    // in a placeholder logo, which the row draws as a badge like any other.)
    const player = normalizeDraftPlayer({ name: 'Tounde Yessoufou', position: 'G', team: null }, 'NBA')
    const display = { ...player.display, assets: { ...player.display.assets, teamLogoUrl: null } }
    const got = rowInitials({ team: null, display })
    expect(got.some((c) => c.startsWith('-left') || c.startsWith('-top'))).toBe(false)
  })
})

describe('PlayerAvatar', () => {
  it('keeps its initials centred unless a caller asks otherwise', () => {
    const { container } = render(<PlayerAvatar headshotUrl={null} displayName="Braylon Mullins" />)
    const got = classes(container.querySelector('[data-testid$="-initials"]'))
    expect(got).toEqual(['relative', 'font-bold', 'text-white/90'])
  })

  it('applies the classes a caller passes for the initials', () => {
    const { container } = render(<PlayerAvatar headshotUrl={null} displayName="Braylon Mullins" initialsClassName="-left-1 -top-1" />)
    const got = classes(container.querySelector('[data-testid$="-initials"]'))
    expect(got).toContain('-left-1')
    expect(got).toContain('-top-1')
  })
})
