import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * One Sleeper league is one row per manager who imported it. The commissioner's pick sits on the
 * commissioner's row, and every other manager opens their own (lib/league/leagueCustomSkinStore.ts).
 */
const h = vi.hoisted(() => ({ rows: [] as Array<Record<string, any>>, findMany: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findMany: h.findMany } } }))

import { getPickedLeagueSkin } from '@/lib/league/leagueCustomSkinStore'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY as KEY, LEAGUE_CUSTOM_SKINS } from '@/lib/league/leagueCustomSkin'

type Row = { id: string; userId: string; platform: string; platformLeagueId: string; season: number; settings: any; createdAt: number; teams: Array<{ isCommissioner: boolean; claimedByUserId: string | null }> }

/** Enough of Prisma's `where` to prove the query asks for the right rows, not just that it was called. */
function query({ where, select, orderBy, take }: any) {
  expect(orderBy).toEqual({ createdAt: 'asc' })
  return (h.rows as Row[])
    .filter((r) => r.id !== where.id.not)
    .filter((r) => (where.platform.mode === 'insensitive' ? r.platform.toLowerCase() === where.platform.equals.toLowerCase() : r.platform === where.platform.equals))
    .filter((r) => where.platformLeagueId.in.includes(r.platformLeagueId) && r.season === where.season)
    .filter((r) => where.OR.some((o: any) => r.settings?.[o.settings.path[0]] === o.settings.equals))
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, take)
    .map((r) => ({ userId: r.userId, settings: r.settings, teams: r.teams.filter((t) => t.isCommissioner === select.teams.where.isCommissioner) }))
}

const mine = { id: 'mine', platform: 'sleeper', platformLeagueId: '99', season: 2026, settings: {} }
const commishRow = (over: Partial<Row> = {}): Row => ({
  id: 'commish', userId: 'boss', platform: 'sleeper', platformLeagueId: '99', season: 2026, createdAt: 1,
  settings: { [KEY]: 'cyberpunk' }, teams: [{ isCommissioner: true, claimedByUserId: 'boss' }], ...over,
})

beforeEach(() => {
  h.rows = []
  h.findMany.mockReset().mockImplementation(async (args: unknown) => query(args))
})

describe('getPickedLeagueSkin', () => {
  it('a member who imported the league themselves sees the skin their commissioner picked', async () => {
    h.rows = [commishRow()]
    expect(await getPickedLeagueSkin(mine)).toBe('cyberpunk')
  })

  it('reaches every skin, whatever the case the platform was stored in', async () => {
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      h.rows = [commishRow({ platform: 'Sleeper', settings: { [KEY]: skin } })]
      expect(await getPickedLeagueSkin(mine)).toBe(skin)
    }
  })

  it('never takes a skin another manager put on their own copy', async () => {
    h.rows = [commishRow({ userId: 'member', teams: [{ isCommissioner: true, claimedByUserId: 'boss' }, { isCommissioner: false, claimedByUserId: 'member' }] })]
    expect(await getPickedLeagueSkin(mine)).toBeNull()
  })

  it('skips that copy and still finds the commissioner behind it', async () => {
    h.rows = [
      commishRow({ id: 'a', userId: 'member', createdAt: 0, settings: { [KEY]: 'noir' }, teams: [{ isCommissioner: false, claimedByUserId: 'member' }] }),
      commishRow(),
    ]
    expect(await getPickedLeagueSkin(mine)).toBe('cyberpunk')
  })

  it('does not cross into another league, another season or another platform', async () => {
    h.rows = [commishRow({ platformLeagueId: '100' }), commishRow({ season: 2025 }), commishRow({ platform: 'espn' })]
    expect(await getPickedLeagueSkin(mine)).toBeNull()
  })

  it('a pick on the copy that is open wins and costs no query', async () => {
    h.rows = [commishRow()]
    expect(await getPickedLeagueSkin({ ...mine, settings: { [KEY]: 'wild-west' } })).toBe('wild-west')
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it('an AllFantasy league has one row, so it never asks', async () => {
    for (const platform of ['manual', 'allfantasy', 'MANUAL']) expect(await getPickedLeagueSkin({ ...mine, platform })).toBeNull()
    expect(await getPickedLeagueSkin(null)).toBeNull()
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it('a database error is no skin, not a broken page', async () => {
    h.findMany.mockRejectedValue(new Error('db down'))
    expect(await getPickedLeagueSkin(mine)).toBeNull()
  })
})
