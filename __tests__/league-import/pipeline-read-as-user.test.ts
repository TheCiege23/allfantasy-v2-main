/**
 * @vitest-environment node
 *
 * `read_as_user_id` says whose credential a provider was read with, and the Yahoo claim repair
 * releases that account's own wrong claims on the strength of it. So the one thing it must never be
 * is somebody else's choice: the pipeline sets it, always, from the caller it was given.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const box = vi.hoisted(() => ({ normalized: {} as Record<string, unknown> }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: { findMany: vi.fn(async () => []) },
    deletedLeagueTombstone: { findUnique: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
  },
}))
vi.mock('@/lib/league-import/ImportNormalizationPipeline', () => ({
  runImportNormalizationPipeline: vi.fn(async () => box.normalized),
}))
vi.mock('@/lib/league-import/sleeper/SleeperLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchSleeperLeagueForImport: vi.fn(async () => ({ league: { league_id: 'sl-1', sport: 'nfl' } })),
}))
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchYahooLeagueForImport: vi.fn(async () => ({})),
}))

import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'

async function run(input: Parameters<typeof runImportedLeagueNormalizationPipeline>[0]) {
  const result = await runImportedLeagueNormalizationPipeline(input)
  if (!result.success) throw new Error(`pipeline refused: ${result.error}`)
  return result.normalized
}

beforeEach(() => {
  box.normalized = { league: { sport: 'NFL' }, viewer_source_team_id: '470.l.1.t.4' }
})

describe('who a provider read was made as', () => {
  it('is the account the pipeline was asked to read as', async () => {
    const normalized = await run({ provider: 'yahoo', sourceId: '470.l.1', userId: 'af-user-1' })

    expect(normalized.read_as_user_id).toBe('af-user-1')
  })

  it('🛑 overwrites a value that arrived with the normalized league', async () => {
    box.normalized = { league: { sport: 'NFL' }, viewer_source_team_id: '470.l.1.t.4', read_as_user_id: 'af-user-victim' }

    const normalized = await run({ provider: 'yahoo', sourceId: '470.l.1', userId: 'af-user-1' })

    expect(normalized.read_as_user_id).toBe('af-user-1')
  })

  it('is null for a read no account made, even if the normalized league claims one', async () => {
    box.normalized = { league: { sport: 'NFL' }, read_as_user_id: 'af-user-victim' }

    expect((await run({ provider: 'sleeper', sourceId: 'sl-1' })).read_as_user_id).toBeNull()

    box.normalized = { league: { sport: 'NFL' }, read_as_user_id: 'af-user-victim' }
    expect((await run('sl-1')).read_as_user_id).toBeNull()
  })

  it('treats a blank account id as no account', async () => {
    const normalized = await run({ provider: 'sleeper', sourceId: 'sl-1', userId: '   ' })

    expect(normalized.read_as_user_id).toBeNull()
  })
})
