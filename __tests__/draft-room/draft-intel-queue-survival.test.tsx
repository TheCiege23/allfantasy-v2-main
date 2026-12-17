import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DraftIntelQueuePanel } from '@/components/app/draft-room/DraftIntelQueuePanel'
import { QueuePanel } from '@/components/app/draft-room/QueuePanel'
import { buildSurvivalEstimator } from '@/lib/draft-room/draftPulse'
import type { DraftIntelQueueEntry } from '@/lib/draft-intelligence/types'

const survival = buildSurvivalEstimator([{ adp: 60 }, { adp: 95 }, { adp: 130 }], { startOverall: 100, picksBefore: 6 })
const entry = (over: Partial<DraftIntelQueueEntry> = {}): DraftIntelQueueEntry => ({
  rank: 1, playerName: 'Jahmyr Gibbs', position: 'RB', team: 'DET', playerId: null, reason: 'Fills RB2', survival: survival(60), ...over,
})
const panel = (queue: DraftIntelQueueEntry[], leftAtLabel: string | null = '9.10') =>
  render(<DraftIntelQueuePanel loading={false} headline={null} picksUntilUser={6} onClock={false} queue={queue} leftAtLabel={leftAtLabel} canDraft={false} />)

describe('one player, one chance, everywhere in the room', () => {
  it('🛑 the Chimmy suggestion and the queue row show the same words', () => {
    panel([entry()])
    const suggestion = screen.getByTestId('draft-intel-entry-availability-1').textContent
    render(
      <QueuePanel
        queue={[{ playerName: 'Jahmyr Gibbs', position: 'RB', team: 'DET', playerId: null, adp: 60 } as never]}
        leftAtPick={{ overall: 106, label: '9.10', survival }}
        canDraft={false} onRemove={vi.fn()} onReorder={vi.fn()} onDraftFromQueue={vi.fn()}
        autoPickFromQueue={false} onAutoPickFromQueueChange={vi.fn()} awayMode={false} onAwayModeChange={vi.fn()}
      />,
    )
    expect(suggestion).toMatch(/^\d{1,2}% left @ 9\.10$/)
    expect(screen.getByTestId('queue-left-at').textContent).toBe(suggestion)
  })

  it('shows no percentage without ADP or without a next pick', () => {
    const { unmount } = panel([entry({ survival: null })])
    expect(screen.queryByTestId('draft-intel-entry-availability-1')).toBeNull()
    unmount()
    panel([entry()], null)
    expect(screen.queryByTestId('draft-intel-entry-availability-1')).toBeNull()
  })

  it('says Taken for a drafted player, never a chance', () => {
    panel([entry({ isTaken: true })])
    expect(screen.getByTestId('draft-intel-entry-availability-1').textContent).toBe('Taken')
  })
})
