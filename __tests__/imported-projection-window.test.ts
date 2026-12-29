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

it('starts a slice a quarter further in each time it comes round, so a cut-off run does not always drop the same leagues', () => {
  const ids = Array.from({ length: 400 }, (_, i) => 'league-' + String(i).padStart(3, '0'))
  const lapMs = 2 * 14_400_000 // 400 leagues are two slices
  const firstQuarters = new Set<string>()
  for (let lap = 0; lap < 4; lap++) {
    const page = importedProjectionWindow(ids, [], lap * lapMs)
    expect([...page].sort()).toEqual(ids.slice(0, 200))
    page.slice(0, 50).forEach(id => firstQuarters.add(id))
  }
  expect(firstQuarters.size).toBe(200)
})
