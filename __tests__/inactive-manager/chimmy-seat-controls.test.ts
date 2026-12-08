/**
 * Step 4c (owner, 2026-11-29): Chimmy Intelligence seats. "Assign the personality either by dropdown or randomizer",
 * and "toggle CI sending and receiving trades, making waiver moves, etc." — the personality can be Random (rolled
 * once and kept), and a Chimmy team's roster moves and lineups can each be switched off.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const m = vi.hoisted(() => {
  const state = { settings: {} as Record<string, unknown>, platform: 'allfantasy', ownerHasPlan: true, owner: { email: 'someone@example.com', username: 'someone' } as { email: string; username: string } | null }
  const tx = {
    $queryRaw: vi.fn(async () => []),
    league: {
      findUnique: vi.fn(async () => ({ settings: state.settings })),
      update: vi.fn(async ({ data }: { data: { settings: Record<string, unknown> } }) => { state.settings = data.settings; return {} }),
    },
  }
  return {
    state,
    tx,
    prisma: {
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      league: { findUnique: vi.fn(async () => ({ platform: state.platform, settings: state.settings, userId: 'league-owner' })) },
      roster: { findFirst: vi.fn() },
      appUser: { findUnique: vi.fn(async () => state.owner) },
    },
    elevated: vi.fn(async () => true),
    log: vi.fn(async () => ({ id: 'a' })),
    resolveForUser: vi.fn(async () => ({ hasAccess: state.ownerHasPlan })),
  }
})
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/server/services/permissionService', () => ({ isElevatedCommissioner: m.elevated }))
vi.mock('@/server/services/auditService', () => ({ logAction: m.log }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: class {
    resolveForUser = m.resolveForUser
  },
}))
vi.mock('@/lib/commissioner-hub/managerHealth', () => ({ getLeagueManagerHealth: vi.fn() }))
vi.mock('@/lib/roster-lineup-engine/lineupLockService', () => ({ resolveFullLineupLockContext: vi.fn() }))
vi.mock('@/lib/roster-lineup-engine/lineupService', () => ({ persistRosterLineupWithEngine: vi.fn() }))
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({ getNormalizedPlayerData: vi.fn() }))

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ACTIONS_ACTION,
  applyChimmyAutopilot,
  setChimmyActions,
  setChimmyAutopilot,
  setChimmyPersonality,
} from '@/lib/inactive-manager/inactiveManagerService'
import { autopilotMakesWaiverMoves, managedSetsLineups, readManagedLineups } from '@/lib/inactive-manager/inactiveManagerMode'
import { MANAGER_PERSONALITY_OPTIONS, RANDOM_PERSONALITY, resolvePersonalityChoice } from '@/lib/inactive-manager/managerProfile'

const entry = (id: string) => ((m.state.settings.af_managed_lineups ?? {}) as Record<string, Record<string, unknown>>)[id]
const IDS = MANAGER_PERSONALITY_OPTIONS.map((o) => o.id) as string[]

beforeEach(() => {
  vi.clearAllMocks()
  m.state.settings = { other: 1 }
  m.state.platform = 'allfantasy'
  m.state.ownerHasPlan = true
  m.prisma.appUser.findUnique.mockImplementation(async () => m.state.owner)
  m.elevated.mockResolvedValue(true)
  m.prisma.roster.findFirst.mockResolvedValue({ id: 'r1' })
})

describe('a personality chosen at random', () => {
  it('a listed id is kept; "random" rolls one of the list; anything else is refused', () => {
    expect(resolvePersonalityChoice('ZERO_RB')).toBe('ZERO_RB')
    expect(resolvePersonalityChoice(RANDOM_PERSONALITY, () => 0)).toBe(IDS[0])
    expect(resolvePersonalityChoice(RANDOM_PERSONALITY, () => 0.9999)).toBe(IDS[IDS.length - 1])
    expect(IDS).toContain(resolvePersonalityChoice(RANDOM_PERSONALITY))
    expect(resolvePersonalityChoice('TANK')).toBeNull()
    expect(resolvePersonalityChoice(undefined)).toBeNull()
  })

  it('handing a team to Chimmy with Random saves ONE real personality, so the team keeps one manager', async () => {
    await applyChimmyAutopilot('L', 'commish', 'r1', 'win_now', { personality: RANDOM_PERSONALITY })
    const saved = (entry('r1').autopilot as { personality?: string }).personality
    expect(IDS).toContain(saved)
    expect(saved).not.toBe(RANDOM_PERSONALITY)
  })

  it('changing a running team to Random saves and returns the personality rolled', async () => {
    await setChimmyAutopilot('L', 'commish', 'r1', 'win_now')
    const out = await setChimmyPersonality('L', 'commish', 'r1', RANDOM_PERSONALITY)
    expect(out.ok).toBe(true)
    const rolled = (out as { personality: string }).personality
    expect(IDS).toContain(rolled)
    expect((entry('r1').autopilot as { personality?: string }).personality).toBe(rolled)
  })
})

describe('what a Chimmy team may do', () => {
  it('roster moves and lineups are on by default, for old and new teams alike', async () => {
    await setChimmyAutopilot('L', 'commish', 'r1', 'win_now')
    const e = readManagedLineups(m.state.settings).r1
    expect(e.autopilot).not.toHaveProperty('waivers')
    expect(autopilotMakesWaiverMoves(e)).toBe(true)
    expect(managedSetsLineups(e)).toBe(true)
  })

  it('the commissioner switches roster moves off, then lineups; both survive a style change', async () => {
    await setChimmyAutopilot('L', 'commish', 'r1', 'win_now')
    expect(await setChimmyActions('L', 'commish', 'r1', { waivers: false })).toEqual({ ok: true, waivers: false, lineups: true, counterOffers: true })
    expect(await setChimmyActions('L', 'commish', 'r1', { lineups: false })).toEqual({ ok: true, waivers: false, lineups: false, counterOffers: true })
    expect(m.log).toHaveBeenCalledWith(expect.objectContaining({ actionType: ACTIONS_ACTION, metadata: { rosterId: 'r1', lineups: false } }))
    await setChimmyAutopilot('L', 'commish', 'r1', 'rebuild')
    const e = readManagedLineups(m.state.settings).r1
    expect(e.autopilot).toMatchObject({ style: 'rebuild', waivers: false, lineups: false })
    expect(await setChimmyActions('L', 'commish', 'r1', { counterOffers: false }))
      .toMatchObject({ ok: true, waivers: false, lineups: false, counterOffers: false })
    expect(readManagedLineups(m.state.settings).r1?.autopilot).toMatchObject({ counterOffers: false })
    expect(autopilotMakesWaiverMoves(e)).toBe(false)
    expect(managedSetsLineups(e)).toBe(false)
  })

  it('refuses a non-commissioner, an empty change, and a team Chimmy is not running', async () => {
    await setChimmyAutopilot('L', 'commish', 'r1', 'win_now')
    expect(await setChimmyActions('L', 'commish', 'r1', {})).toMatchObject({ ok: false, status: 400 })
    expect(await setChimmyActions('L', 'commish', 'r9', { waivers: false })).toMatchObject({ ok: false, status: 409 })
    m.elevated.mockResolvedValueOnce(false)
    expect(await setChimmyActions('L', 'member', 'r1', { waivers: false })).toMatchObject({ ok: false, status: 403 })
  })

  it('a team in lineup-only mode (no Chimmy) always gets its lineup set and makes no roster moves', () => {
    const lineupOnly = { since: 'x', byUserId: 'c' }
    expect(managedSetsLineups(lineupOnly)).toBe(true)
    expect(autopilotMakesWaiverMoves(lineupOnly)).toBe(false)
  })
})

describe('the hourly Chimmy run honours the switches', () => {
  const src = readFileSync(resolve(process.cwd(), 'lib/inactive-manager/inactiveManagerService.ts'), 'utf8')
  it('lineups: a team with lineups off is skipped as lineups_off', () => {
    expect(src).toMatch(/if \(!managedSetsLineups\(managedEntries\[id\]\)\) \{\s*skip\('lineups_off'\)/)
  })
  it('roster moves: only teams with waiver moves on run', () => {
    expect(src).toMatch(/const running = onAutopilot\.filter\(\(id\) => autopilotMakesWaiverMoves\(managed\[id\]\)\)/)
  })
})
