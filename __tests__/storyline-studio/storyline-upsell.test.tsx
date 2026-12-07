import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StorylineStudio } from '@/components/core-app/commissioner/StorylineStudio'

/**
 * One upgrade ask per page (simplify rule 9, owner 2026-12-05). On the league page's Commissioner Hub the
 * Automations lock is that ask, so Storyline Studio says what it is without a second "Get AF Commissioner"
 * button. Everywhere else (the /core Commissioner Hub) it keeps its button, at the 44px touch floor.
 */
describe('Storyline Studio upsell: a button, or a note on a page that already asks', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ entitled: false, upgradePath: '/pricing?plan=commissioner' }), { status: 200 })),
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('asks with "Get AF Commissioner" by default', async () => {
    render(<StorylineStudio leagueId="lg1" />)
    const box = await screen.findByTestId('storyline-studio-upsell')
    expect(box.getAttribute('data-upsell')).toBe('button')
    const cta = screen.getByTestId('storyline-studio-upsell-cta')
    expect(cta.textContent).toBe('Get AF Commissioner')
    expect(cta.getAttribute('href')).toBe('/pricing?plan=commissioner')
  })

  it('upsell="note" keeps the two lines and drops the button', async () => {
    render(<StorylineStudio leagueId="lg1" upsell="note" />)
    const box = await screen.findByTestId('storyline-studio-upsell')
    expect(box.getAttribute('data-upsell')).toBe('note')
    expect(box.textContent).toContain('Storyline Studio is part of AF Commissioner.')
    expect(screen.queryByTestId('storyline-studio-upsell-cta')).toBeNull()
    expect(screen.queryByText('Get AF Commissioner')).toBeNull()
    expect(box.querySelector('a, button')).toBeNull()
  })

  it('the league page hub passes the note; the /core hub keeps the button', () => {
    const hub = readFileSync(resolve(__dirname, '../../components/league-settings/hub/LeagueSettingsHub.tsx'), 'utf8')
    expect(hub).toMatch(/<StorylineStudio leagueId=\{leagueId\} upsell="note" \/>/)
    const core = readFileSync(resolve(__dirname, '../../components/core-app/screens/CommissionerHub.tsx'), 'utf8')
    expect(core).toMatch(/<StorylineStudio key=\{league\.id\} leagueId=\{league\.id\} \/>/)
  })

  it('both upgrade buttons sit at the 44px touch floor', () => {
    const lock = readFileSync(resolve(__dirname, '../../components/core-app/af-core-lock.css'), 'utf8')
    expect(lock).toMatch(/\.af-core-lock-cta \{[^}]*min-height: 44px;/)
    const ss = readFileSync(resolve(__dirname, '../../components/core-app/af-commish-hub.css'), 'utf8')
    expect(ss).toMatch(/\.af-ss-upsell-btn \{[^}]*min-height: 44px;/)
  })
})
