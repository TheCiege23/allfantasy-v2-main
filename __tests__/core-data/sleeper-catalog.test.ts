import { it, expect, vi, beforeEach } from 'vitest'
import { sleeperImportLabels } from '@/lib/league-import/adapters/sleeper/playerCatalog'

const db = vi.hoisted(() => ({ nba: vi.fn(), nfl: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsPlayer: { findMany: db.nba } } }))
vi.mock('@/lib/sleeper-client', () => ({ getAllPlayers: db.nfl }))
beforeEach(() => vi.resetAllMocks())

it('keeps colliding basketball and football IDs separate on import', async () => {
  const ids = new Set(['1466'])
  db.nfl.mockResolvedValue({ '1466': { full_name: 'Football Player', position: 'TE' } })
  db.nba.mockResolvedValue([{ sleeperId: '1466', name: 'Basketball Player', position: 'C' }])
  expect((await sleeperImportLabels('nba', ids))['1466'].name).toBe('Basketball Player')
  expect(db.nba.mock.calls[0][0].where).toMatchObject({ sport: 'NBA', source: 'sleeper', sleeperId: { in: ['1466'] } })
  expect(db.nfl).not.toHaveBeenCalled()
  expect((await sleeperImportLabels('NFL', ids))['1466'].name).toBe('Football Player')
})

it('never substitutes football on a missing, conflicting or unknown sport lookup', async () => {
  const ids = new Set(['1','2'])
  db.nba.mockResolvedValue([{ sleeperId: '1', name: 'One' }, { sleeperId: '1', name: 'Another' }])
  expect(await sleeperImportLabels('NBA', ids)).toEqual({})
  expect(await sleeperImportLabels('other', ids)).toEqual({})
  expect(db.nfl).not.toHaveBeenCalled()
})
