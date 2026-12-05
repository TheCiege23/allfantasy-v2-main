// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * /commissioner-os/league-health is retired (simplify plan Phase 3, 2026-12-05): one League Health, on the
 * Commissioner Hub. Old links and bookmarks land on the Hub's League health fold for the league Commissioner OS had
 * selected, or on the list of leagues when none is selected.
 */

const m = vi.hoisted(() => ({
  active: vi.fn(async (): Promise<string | null> => 'L 1'),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`)
  }),
}))
vi.mock('next/navigation', () => ({ redirect: m.redirect }))
vi.mock('@/lib/commissioner-ui/resolveActiveLeagueId', () => ({ resolveActiveLeagueId: m.active }))

import LeagueHealthPage from '@/app/commissioner-os/league-health/page'

beforeEach(() => vi.clearAllMocks())

describe('the retired Commissioner OS League Health page', () => {
  it('sends the selected league to its league page Commissioner Hub, where League health sits', async () => {
    await expect(LeagueHealthPage()).rejects.toThrow('REDIRECT /league/L%201?view=commissioner')
  })

  it('with no league selected (or a failed read), sends to the leagues you run', async () => {
    m.active.mockResolvedValueOnce(null)
    await expect(LeagueHealthPage()).rejects.toThrow('REDIRECT /core/commissioner')
    m.active.mockRejectedValueOnce(new Error('db down'))
    await expect(LeagueHealthPage()).rejects.toThrow(/^REDIRECT \/core\/commissioner$/)
  })
})
