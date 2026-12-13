import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

/**
 * Work order 2026-12-12 §3.2: the comparison drawer is no longer in every page's first download.
 * It is not mounted until the first open, and then it opens with the payload it was given.
 */
vi.mock('@/components/player-comparison-ui/PlayerComparisonDrawer', () => ({
  PlayerComparisonDrawer: ({ open, initialPayload }: { open: boolean; initialPayload: unknown }) =>
    open ? <div data-testid="drawer">{JSON.stringify(initialPayload)}</div> : <div data-testid="drawer-closed" />,
}))

import { PlayerComparisonUIProvider, usePlayerComparisonUI } from '@/components/player-comparison-ui/PlayerComparisonUIProvider'

let api: ReturnType<typeof usePlayerComparisonUI> | null = null
function Grab() {
  api = usePlayerComparisonUI()
  return null
}

describe('PlayerComparisonUIProvider', () => {
  it('mounts no drawer until the first open, then opens it with the payload', async () => {
    render(
      <PlayerComparisonUIProvider>
        <Grab />
      </PlayerComparisonUIProvider>,
    )
    expect(screen.queryByTestId('drawer')).toBeNull()
    expect(screen.queryByTestId('drawer-closed')).toBeNull()
    act(() => api!.openComparison({ playerIds: ['a', 'b'] } as never))
    expect(await screen.findByTestId('drawer')).toHaveTextContent('"a"')
    act(() => api!.closeComparison())
    expect(await screen.findByTestId('drawer-closed')).toBeInTheDocument()
  })
})
