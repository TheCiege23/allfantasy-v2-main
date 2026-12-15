import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LanguageFallbackBoundary } from '@/components/i18n/LanguageProviderClient'
import { PlayerPanel } from '@/components/app/draft-room/PlayerPanel'

it('renders a virtualized desktop pool immediately when the first render already has players', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320)
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1200)
  const clientHeight = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320)
  const clientWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200)
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const players = Array.from({ length: 256 }, (_, i) => ({
    id: String(i + 1), name: 'Player ' + (1000 + i), position: 'WR', team: 'MIN', adp: i + 1,
  }))
  try {
    render(<LanguageFallbackBoundary>
      <PlayerPanel sport="NFL" players={players} draftedNames={new Set()} canDraft
        onMakePick={vi.fn()} onAddToQueue={vi.fn()} poolLayout="sleeper_table" />
    </LanguageFallbackBoundary>)
    const table = screen.getByTestId('sleeper-pool-table')
    await waitFor(() => expect(table.textContent).toContain('Player 1000'))
    expect(table.querySelectorAll('[data-index]').length).toBeLessThan(players.length)
  } finally {
    height.mockRestore()
    width.mockRestore()
    clientHeight.mockRestore()
    clientWidth.mockRestore()
    vi.unstubAllGlobals()
  }
})
