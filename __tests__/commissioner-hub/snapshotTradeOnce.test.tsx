/**
 * @vitest-environment jsdom
 *
 * A flagged trade is a card on "Needs you now", with the button that opens it. The pictures under it add the value
 * chart and nothing else: until 2027-01-01 they repeated the whole card in a "Trade to review" panel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { CommissionerSnapshot } from '@/components/core-app/commissioner/CommissionerSnapshot'
import { commissionerSnapshotData } from '@/lib/core-app/commissioner/snapshotData'
import type { CommissionerHubData } from '@/lib/core-app/commissionerHub'
import type { TaskCard } from '@/lib/core-app/commissioner/tasks'

const flag = (id: string, comparison?: TaskCard['comparison']): TaskCard => ({
  id: `review:trade-flag:${id}`, severity: 'bad', source: 'review', title: `Review flagged trade · ${id}`, detail: 'A lopsided value gap.',
  due: null, action: { label: 'Open review', href: `/flag/${id}`, external: false }, ...(comparison ? { comparison } : {}),
})
const values = { amounts: [{ label: 'Ann received', value: 6000 }, { label: 'Bob received', value: 2000 }], measuredAt: '2026-11-13T00:00:00.000Z' }
const snapshot = (decision: TaskCard | null) =>
  render(<CommissionerSnapshot leagueId="L1" leagueTab latestDay="2027-01-01" decision={decision} roto={false} native />)

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('a flagged trade under the to-do list', () => {
  it('🛑 is only its value chart: no second card, no second button', () => {
    snapshot(flag('Ann / Bob', values))
    expect(screen.getByRole('heading', { name: 'Trade value by side' })).toBeTruthy()
    expect(screen.getByText('Review flagged trade · Ann / Bob')).toBeTruthy()
    expect(screen.queryByText('Trade to review')).toBeNull()
    expect(screen.queryByText('Needs commissioner review')).toBeNull()
    expect(screen.queryByText('A lopsided value gap.')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Open review' })).toBeNull()
  })

  it('one with no values to draw leaves the place to competitive balance', () => {
    snapshot(flag('Ann / Bob'))
    expect(screen.queryByText('Review flagged trade · Ann / Bob')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Competitive balance' })).toBeTruthy()
  })

  it('the first flagged trade that has values is the one drawn', () => {
    const data = {
      tasks: { cards: [flag('first')], overflow: [flag('second', values)] },
      league: { native: false }, charts: { balance: null }, formatCards: [],
    } as unknown as CommissionerHubData
    expect(commissionerSnapshotData(data, new Date('2027-01-01')).decision?.id).toBe('review:trade-flag:second')
  })
})
