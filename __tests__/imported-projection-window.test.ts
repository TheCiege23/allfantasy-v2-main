import { expect, it } from 'vitest'
import { importedProjectionWindow } from '@/lib/intelligence/projections/importedProjectionWindow'

it('covers 1,155 historical leagues in six four-hour passes and always includes attempted leagues', () => {
  const ids = Array.from({ length: 1155 }, (_, i) => 'league-' + i)
  const seen = new Set<string>()
  for (let tick = 0; tick < 6; tick++) {
    const page = importedProjectionWindow([...(tick % 2 ? ids : [...ids].reverse()), null, ids[0]],
      ['live', ids[0], 'live'], tick * 14_400_000)
    expect(page.slice(0, 2)).toEqual(['live', ids[0]])
    expect(new Set(page).size).toBe(page.length)
    expect(page.length).toBeLessThanOrEqual(202)
    page.forEach(id => seen.add(id))
  }
  expect(seen).toEqual(new Set(['live', ...ids]))
  expect(importedProjectionWindow([], [], 0)).toEqual([])
})
