/**
 * A Guilly season on the platform event ledger (Guilly audit, 2026-12-15): chops, player releases, undone chops and
 * re-entries. The payloads are checked against the real catalog, so an event the ledger would refuse fails here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ emit: vi.fn(), updateMany: vi.fn() }))
vi.mock('@/lib/events', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/events')>()), getPlatformEvents: () => ({ emit: h.emit }) }))
vi.mock('@/lib/prisma', () => ({ prisma: { redraftRosterPlayer: { updateMany: h.updateMany } } }))
vi.mock('@/lib/guillotine/choppedReleases', () => ({ recordChoppedReleases: vi.fn() }))

import { EVENT, EVENT_SCHEMA_VERSION, InMemoryEventSchemaRegistry, registerPlatformEventSchemas, type EventType } from '@/lib/events'
import { summarizeEvent } from '@/lib/events/projections/auditFeed'
import { recordRostersReleased, recordTeamsEliminated, recordTeamsReinstated } from '@/lib/guillotine/guillotineLedger'
import { releaseNativeChoppedPlayers } from '@/lib/guillotine/nativeChopRelease'

const registry = new InMemoryEventSchemaRegistry()
registerPlatformEventSchemas(registry)
const emitted = () => h.emit.mock.calls.map(([type, args]) => ({ type: type as EventType, ...args }))

beforeEach(() => {
  h.emit.mockReset().mockResolvedValue(null)
  h.updateMany.mockReset().mockResolvedValue({ count: 14 })
})

describe('the Guilly event ledger', () => {
  it('🛑 one event per chopped team, per team back in, and one per release, all valid', async () => {
    await recordTeamsEliminated({ leagueId: 'L', week: 9, rosterIds: ['rr1', 'rr2'], byCommissioner: false })
    await recordTeamsReinstated({ leagueId: 'L', week: 9, rosterIds: ['rr1'], via: 'undo' })
    await recordRostersReleased({ leagueId: 'L', week: 9, rosterIds: ['rr1', 'rr2'], playerCount: 28 })
    expect(emitted().map((e) => e.type)).toEqual([EVENT.TEAM_ELIMINATED, EVENT.TEAM_ELIMINATED, EVENT.TEAM_REINSTATED, EVENT.ROSTER_RELEASED])
    for (const e of emitted()) {
      expect(registry.validate(e.type, EVENT_SCHEMA_VERSION[e.type], e.payload).ok).toBe(true)
      expect(e).toMatchObject({ leagueId: 'L', leagueConcept: 'guillotine', period: { kind: 'week', index: 9 } })
    }
  })

  it('reads as words in the league activity feed', async () => {
    await recordTeamsEliminated({ leagueId: 'L', week: 9, rosterIds: ['rr1'], byCommissioner: false })
    expect(summarizeEvent(emitted()[0] as never)).toBe('Team eliminated (week 9)')
  })

  it('🛑 a ledger that is down never stops the chop', async () => {
    h.emit.mockRejectedValue(new Error('ledger down'))
    await expect(recordTeamsEliminated({ leagueId: 'L', week: 9, rosterIds: ['rr1'], byCommissioner: false })).resolves.toBeUndefined()
  })

  it('a release reports the players it dropped, and a resumed one with none left reports nothing', async () => {
    const release = () => releaseNativeChoppedPlayers({ leagueId: 'L', guillotineSeasonId: 'g', week: 9, redraftRosterIds: ['rr1'], now: new Date() })
    await release()
    expect(emitted()).toHaveLength(1)
    expect(emitted()[0]!.payload).toMatchObject({ rosterIds: ['rr1'], playerCount: 14 })
    h.updateMany.mockResolvedValue({ count: 0 })
    await release()
    expect(emitted()).toHaveLength(1)
  })
})
