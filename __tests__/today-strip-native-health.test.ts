// @vitest-environment node
/**
 * The home's Health tile and native leagues (owner's ask 2026-11-30: "the league health meter"). Measured on production
 * that day: every imported league had synced within minutes (1,062 of them), and all 33 native leagues had a null
 * `lastSyncedAt` — a league built here has no provider to sync from. The strip asked "has it synced?" first, so a
 * user whose leagues are native always saw "Health — Unknown". The engine already treats a native league as current
 * (2026-11-15); the strip's own gate never let one through, and never passed `platform` for the engine to see.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ health: vi.fn() }))
vi.mock('@/lib/core-app/currentWeek', () => ({ resolveCurrentWeek: vi.fn(async () => ({ seasonYear: 2026, week: 13 })) }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  sportsGame: { findMany: vi.fn(async () => []) },
  leagueTeam: { findMany: vi.fn(async () => []) },
  weeklyMatchup: { findMany: vi.fn(async () => []) },
} }))
vi.mock('@/lib/commissioner-hub/commissionerHubHealth', () => ({ getCommissionerHubHealthForUser: m.health }))

import { getTodayStrip, leagueDataIsCurrent } from '@/lib/core-app/todayStrip'

const NOW = new Date('2026-11-30T16:00:00Z')
beforeEach(() => {
  m.health.mockReset()
  m.health.mockImplementation(async (_u: string, leagues: Array<{ id: string }>) =>
    leagues.map((l) => ({ leagueId: l.id, source: 'database', dataConfidence: 'high', healthScore: 82, overallStatus: 'healthy' })))
})

describe('which leagues count as read', () => {
  it('an imported league once it has synced; a native league always', () => {
    expect(leagueDataIsCurrent({ platform: 'sleeper', lastSyncedAt: null })).toBe(false)
    expect(leagueDataIsCurrent({ platform: 'sleeper', lastSyncedAt: NOW })).toBe(true)
    expect(leagueDataIsCurrent({ platform: 'manual', lastSyncedAt: null })).toBe(true)
    expect(leagueDataIsCurrent({ platform: 'allfantasy', lastSyncedAt: null })).toBe(true)
  })
  it('a caller that did not pass the platform does not make a league current', () => {
    expect(leagueDataIsCurrent({ lastSyncedAt: null })).toBe(false)
    expect(leagueDataIsCurrent({ platform: null, lastSyncedAt: null })).toBe(false)
    expect(leagueDataIsCurrent({ platform: '  ', lastSyncedAt: null })).toBe(false)
  })
})

describe('the Health tile', () => {
  it('scores a native league, and hands the engine its platform', async () => {
    const strip = await getTodayStrip('U', [{ id: 'N', name: 'Built Here', sport: 'NFL', platform: 'manual', lastSyncedAt: null }], NOW)
    expect(strip.health).toEqual({ available: true, data: { score: 82, label: 'healthy', leaguesCounted: 1 } })
    expect(m.health).toHaveBeenCalledWith('U', [expect.objectContaining({ id: 'N', platform: 'manual' })])
  })
  it('CONTROL: an imported league that never synced still reads Unknown, without asking the engine', async () => {
    const strip = await getTodayStrip('U', [{ id: 'S', name: 'Imported', sport: 'NFL', platform: 'sleeper', lastSyncedAt: null }], NOW)
    expect(strip.health.available).toBe(false)
    expect(m.health).not.toHaveBeenCalled()
  })
  it('both home callers pass the platform', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('app/core/(shell)/[[...screen]]/page.tsx', 'utf8')
    const calls = page.split('getTodayStrip(').slice(1).map((c) => c.slice(0, 900))
    expect(calls).toHaveLength(2)
    for (const c of calls) expect(c).toMatch(/platform: \(l as \{ platform\?: string \| null \}\)\.platform \?\? null,/)
  })
})
