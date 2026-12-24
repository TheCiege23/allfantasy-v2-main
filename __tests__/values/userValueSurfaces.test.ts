// @vitest-environment node
/**
 * "Does this manager have a league that starts defenders or kickers?" — asked on every home open. It read each
 * league's full settings twice, one league after another: 11 s for a 98-league account (2026-12-24).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'
import { resolveUserValueSurfaces } from '@/lib/values/valueSurfaceEligibility'

const plain = { roster_positions: ['QB', 'RB'], scoring_settings: { rec: 1 } }
const kicker = { roster_positions: ['QB', 'K'], scoring_settings: { rec: 1 } }
const idp = { roster_positions: ['QB', 'LB'], scoring_settings: { rec: 1, idp_tkl_solo: 1.5 } }

function db(settings: unknown[]) {
  const reads = { settings: 0, rows: 0 }
  const ids = settings.map((_, i) => `L${i}`)
  const row = (id: string) => ({ id, settings: settings[ids.indexOf(id)] })
  const league = {
    findMany: vi.fn(async ({ where, select }: { where: { id?: { in: string[] } }; select: { settings?: boolean } }) => {
      if (!select.settings) return []
      reads.settings += 1
      reads.rows += where.id!.in.length
      return where.id!.in.map(row)
    }),
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => { reads.settings += 1; reads.rows += 1; return row(where.id) }),
    findFirst: vi.fn(async () => null),
  }
  const client = { league, leagueTeam: { findMany: vi.fn(async () => ids.map((leagueId) => ({ leagueId }))) } }
  return { client: client as unknown as PrismaClient, reads, league }
}

beforeEach(() => setSharedReadCacheForTests(true))
afterEach(() => setSharedReadCacheForTests(false))

describe('resolveUserValueSurfaces', () => {
  it('reads a 98-league account in a handful of queries, each league once', async () => {
    const { client, reads } = db(Array(98).fill(plain))
    expect(await resolveUserValueSurfaces(client, 'u1')).toEqual({ hasIdp: false, hasKicker: false, eligible: false })
    expect(reads.rows).toBe(98)
    expect(reads.settings).toBeLessThanOrEqual(5)
  })

  it('finds both answers wherever they are, and stops once it has them', async () => {
    const early = db([kicker, idp, ...Array(96).fill(plain)])
    expect(await resolveUserValueSurfaces(early.client, 'u1')).toEqual({ hasIdp: true, hasKicker: true, eligible: true })
    expect(early.reads.settings).toBe(1)
    const late = db([...Array(97).fill(plain), idp])
    expect(await resolveUserValueSurfaces(late.client, 'u2')).toEqual({ hasIdp: true, hasKicker: false, eligible: true })
  })

  it('answers the next open from memory, per manager', async () => {
    const { client, reads } = db([kicker])
    await resolveUserValueSurfaces(client, 'u1')
    await resolveUserValueSurfaces(client, 'u1')
    expect(reads.settings).toBe(1)
    await resolveUserValueSurfaces(client, 'u2')
    expect(reads.settings).toBe(2)
  })

  it('a failed read shows nothing and is asked again, not remembered as "no"', async () => {
    const { client, league } = db([kicker])
    league.findMany.mockRejectedValueOnce(new Error('down'))
    expect((await resolveUserValueSurfaces(client, 'u1')).eligible).toBe(false)
    expect((await resolveUserValueSurfaces(client, 'u1')).hasKicker).toBe(true)
  })
})
