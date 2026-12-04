/**
 * ONE keeper deadline in the app (2026-12-03). The draft settings carried a second, commissioner-only
 * "Keeper deadline (ISO)" stored on the draft session (`keeperConfig.deadline`), and the draft room's
 * keeper lock read it. Now the league keeper deadline (the keeper window's, else the commissioner's
 * League.keeperSelectionDeadline) is the only one: the keepers GET reports it, a draft settings save
 * drops the old one, and the draft settings screen no longer offers it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  window: vi.fn(),
  league: vi.fn(),
  draftFind: vi.fn(),
  draftUpdate: vi.fn(),
  rosters: vi.fn(async () => []),
  snapshot: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    keeperSelectionSession: { findFirst: m.window },
    league: { findUnique: m.league },
    draftSession: { findFirst: m.draftFind, update: m.draftUpdate },
    roster: { findMany: m.rosters },
  },
}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({
  canAccessLeagueDraft: async () => true,
  getCurrentUserRosterIdForLeague: async () => 'r1',
}))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSessionSnapshot: m.snapshot }))

import { isKeeperDeadlinePassed, leagueKeeperDeadline } from '@/lib/keeper/keeperDeadline'
import { updateSessionVariant } from '@/lib/draft-defaults/DraftVariantSettingsHub'

const PAST = new Date('2020-08-20T23:59:00.000Z')
const FUTURE = new Date('2099-08-20T23:59:00.000Z')

beforeEach(() => {
  m.window.mockReset()
  m.league.mockReset()
  m.draftFind.mockReset()
  m.draftUpdate.mockReset()
  m.snapshot.mockReset()
})

describe('leagueKeeperDeadline', () => {
  it("is the keeper window's deadline when the league has a window", async () => {
    m.window.mockResolvedValue({ deadline: FUTURE })
    m.league.mockResolvedValue({ keeperSelectionDeadline: PAST })
    expect(await leagueKeeperDeadline('L1')).toEqual(FUTURE)
    expect(m.league).not.toHaveBeenCalled()
  })

  it("is the commissioner's league setting when there is no window, and null with neither", async () => {
    m.window.mockResolvedValue(null)
    m.league.mockResolvedValue({ keeperSelectionDeadline: PAST })
    expect(await leagueKeeperDeadline('L1')).toEqual(PAST)
    m.league.mockResolvedValue({ keeperSelectionDeadline: null })
    expect(await leagueKeeperDeadline('L1')).toBeNull()
  })

  it('locks only once a deadline has passed', () => {
    expect(isKeeperDeadlinePassed(PAST)).toBe(true)
    expect(isKeeperDeadlinePassed(FUTURE)).toBe(false)
    expect(isKeeperDeadlinePassed(null)).toBe(false)
  })
})

describe('GET /draft/keepers reports the league keeper deadline, not the draft session one', () => {
  const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
  const get = async () => {
    const { GET } = await import('@/app/api/leagues/[leagueId]/draft/keepers/route')
    return (await GET(new Request('http://localhost/api/leagues/L1/draft/keepers') as never, ctx)).json()
  }

  it('a stale draft session deadline in the past does not lock; the league one decides', async () => {
    m.snapshot.mockResolvedValue({ status: 'pre_draft', keeper: { config: { maxKeepers: 2, deadline: PAST.toISOString() }, selections: [], locks: [] } })
    m.draftFind.mockResolvedValue({ status: 'pre_draft' })
    m.window.mockResolvedValue({ deadline: FUTURE })
    const open = await get()
    expect(open).toMatchObject({ deadlineLocked: false, config: { maxKeepers: 2, deadline: FUTURE.toISOString() } })

    m.window.mockResolvedValue({ deadline: PAST })
    expect(await get()).toMatchObject({ deadlineLocked: true, config: { deadline: PAST.toISOString() } })
  })

  it('no league deadline: not locked, and no deadline reported', async () => {
    m.snapshot.mockResolvedValue({ status: 'pre_draft', keeper: { config: { maxKeepers: 1, deadline: PAST.toISOString() }, selections: [], locks: [] } })
    m.draftFind.mockResolvedValue({ status: 'pre_draft' })
    m.window.mockResolvedValue(null)
    m.league.mockResolvedValue({ keeperSelectionDeadline: null })
    expect(await get()).toMatchObject({ deadlineLocked: false, config: { deadline: null } })
  })
})

describe('the draft settings no longer keep their own keeper deadline', () => {
  it('a save drops a stored draft-session deadline and keeps the rest of the keeper config', async () => {
    m.draftFind.mockResolvedValue({
      id: 'd1',
      status: 'pre_draft',
      rounds: 15,
      draftType: 'snake',
      draftModeLabel: null,
      keeperConfig: { maxKeepers: 1, deadline: '2026-08-15T23:59:00.000Z', autoPlacement: { at: 'x', placed: 2, flagged: [] } },
    })
    await updateSessionVariant('L1', { keeperConfig: { maxKeepers: 3, deadline: '2030-01-01T00:00:00.000Z', maxKeepersPerPosition: { QB: 1 } } })
    const written = m.draftUpdate.mock.calls[0][0].data.keeperConfig
    expect(written).toEqual({ maxKeepers: 3, maxKeepersPerPosition: { QB: 1 }, autoPlacement: { at: 'x', placed: 2, flagged: [] } })
    expect(written).not.toHaveProperty('deadline')
  })

  it('the draft settings screen has no keeper deadline input', () => {
    const src = readFileSync(join(process.cwd(), 'components/app/settings/DraftSettingsPanel.tsx'), 'utf8')
    expect(src).not.toMatch(/commissioner-draft-keeper-deadline-input/)
    expect(src).not.toMatch(/Keeper deadline/)
    expect(src).toMatch(/commissioner-draft-keeper-max-input/)
  })

  it('the hand-entry keeper writers are gone; only the read and the auto-place remain', async () => {
    const mod = await import('@/app/api/leagues/[leagueId]/draft/keepers/route')
    expect(Object.keys(mod)).not.toContain('POST')
    expect(typeof mod.GET).toBe('function')
    const { existsSync } = await import('node:fs')
    const dir = join(process.cwd(), 'app/api/leagues/[leagueId]/draft/keepers')
    expect(existsSync(join(dir, 'remove'))).toBe(false)
    expect(existsSync(join(dir, 'config'))).toBe(false)
    expect(existsSync(join(dir, 'auto-place/route.ts'))).toBe(true)
  })
})
