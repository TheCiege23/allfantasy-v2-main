/**
 * The Hall of Fame row on the Chop page (components/guillotine/GuillotineHallOfFame.tsx): closed, loads when
 * opened, and says so plainly when there is nothing on record yet.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GuillotineHallOfFame, HallOfFameBody, hallOfFameRecords } from '@/components/guillotine/GuillotineHallOfFame'
import { buildHallOfFame } from '@/lib/guillotine/hallOfFame'

const names = new Map([['a', 'Ann'], ['b', 'Bo']])
const full = buildHallOfFame({
  names,
  seasons: [
    {
      season: 2025,
      finished: true,
      champion: { ownerKey: 'a', pointsFor: 300 },
      weeks: [
        { ownerKey: 'a', period: 1, score: 100, chopped: false },
        { ownerKey: 'b', period: 1, score: 140, chopped: false },
        { ownerKey: 'a', period: 2, score: 90, chopped: false },
        { ownerKey: 'b', period: 2, score: 89, chopped: true },
      ],
    },
  ],
  comebacks: [{ ownerKey: 'b', season: 2025, week: 4 }],
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Hall of Fame', () => {
  it('record rows read in plain words', () => {
    const rows = hallOfFameRecords(full)
    expect(rows.map((r) => r.testId)).toEqual(['hof-longest', 'hof-closest', 'hof-collapse'])
    expect(rows[1]!.detail).toBe('By 1.0 pts · 90.0 vs 89.0, week 2 2025')
    expect(rows[2]!.detail).toBe('140.0 in week 1, then 89.0 and chopped in week 2 2025')
  })

  it('draws champions, records and comebacks', () => {
    render(<HallOfFameBody data={full} />)
    expect(screen.getByTestId('hof-champions-list').textContent).toContain('Ann')
    expect(screen.getByTestId('hof-closest').textContent).toContain('Ann')
    expect(screen.getByTestId('hof-comebacks-list').textContent).toContain('Bo')
  })

  it('an empty league says so', () => {
    render(<HallOfFameBody data={buildHallOfFame({ seasons: [] })} />)
    expect(screen.getByTestId('hof-empty')).toBeTruthy()
  })

  it('🛑 asks for its data only when opened, from the summary route', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ hallOfFame: full }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<GuillotineHallOfFame leagueId="L 1" />)
    expect(fetchMock).not.toHaveBeenCalled()
    const details = screen.getByTestId('guillotine-hall-of-fame') as HTMLDetailsElement
    details.open = true
    fireEvent(details, new Event('toggle'))
    await waitFor(() => expect(screen.getByTestId('hof-champions-list')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledWith('/api/leagues/L%201/guillotine/summary?view=hall_of_fame', { cache: 'no-store' })
  })
})
