/**
 * Drops as part of a trade (dynasty walkthrough item 6): a team that a trade would put over the roster limit names
 * its own drops — the proposer with the offer, every other team when it accepts — and they happen only when the
 * trade executes (lib/league-trade-engine/tradeDrops.ts).
 */
import { describe, expect, it, vi } from 'vitest'

const applyRedraftRosterMoves = vi.fn(async () => undefined)
const recordCommissionerDropRelease = vi.fn(async () => undefined)
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ applyRedraftRosterMoves: (...a: unknown[]) => applyRedraftRosterMoves(...(a as [])) }))
vi.mock('@/lib/waiver-wire/commissionerDropReleases', () => ({ recordCommissionerDropRelease: (...a: unknown[]) => recordCommissionerDropRelease(...(a as [])) }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  TradeDropsNeededError,
  applyTradeDropsInTransaction,
  normalizeDropIds,
  readTradeDrops,
  tradeDropCandidateIds,
  tradeDropsRefusal,
  withRosterDrops,
} from '@/lib/league-trade-engine/tradeDrops'
import { readTradeDropsNeeded } from '@/lib/league-trade-engine/tradeDropsClient'
import { tradeRosterLimitCheck, validateTradeAssets } from '@/lib/league-trade-engine/tradeValidationService'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { assertTradeFitsRosters } from '@/lib/league-trade-engine/tradeService'
import { buildEngineTestLeague, buildEngineTestRoster } from '@/lib/engine-testing/fixtures/enginePayloadBuilders'

/** 4 UTIL + 1 Super UTIL + 4 BN + 1 IR: 9 active spots. */
const NBA_SETTINGS = { roster: { config: { sections: [{ slots: { UTIL: 4, SUPER_UTIL: 1, BN: 4, IR: 1 } }] } } }
const players = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)
const playerData = (active: string[], onIr: string[] = []) => ({
  players: [...active, ...onIr],
  lineup_sections: { starters: active.slice(0, 5), bench: active.slice(5), ir: onIr },
})
const give = (from: string, to: string, player: string) => ({ itemType: 'player' as const, itemReference: player, fromRosterId: from, toRosterId: to, metadata: {} })

const league = buildEngineTestLeague({ sport: 'NBA', rosterSize: 10, settings: NBA_SETTINGS as never })
const settings = resolveLeagueTradeSettings(league)

describe('the roster-limit check credits a team’s drops', () => {
  // r1 sends two players for one: r2 goes from 9 to 10 active.
  const r1 = buildEngineTestRoster('r1', league.id, 'u1', playerData(players(6, 'a')))
  const r2 = buildEngineTestRoster('r2', league.id, 'u2', playerData(players(9, 'b'), ['hurt']))
  const items = [give('r1', 'r2', 'a1'), give('r1', 'r2', 'a2'), give('r2', 'r1', 'b1')]

  it('🛑 over by one without a drop; a named drop brings it back to the limit', () => {
    expect(tradeRosterLimitCheck(league, [r1, r2], items)).toMatchObject({ overRosterIds: ['r2'], overBy: { r2: 1 } })
    expect(tradeRosterLimitCheck(league, [r1, r2], items, { r2: ['b9'] })).toBeNull()
  })

  it('a drop frees nothing when the player is on IR, is being traded away anyway, or is not on the roster', () => {
    for (const drop of ['hurt', 'b1', 'nobody']) {
      expect(tradeRosterLimitCheck(league, [r1, r2], items, { r2: [drop] })).toMatchObject({ overBy: { r2: 1 } })
    }
  })

  it('a team’s drops count only for that team', () => {
    expect(tradeRosterLimitCheck(league, [r1, r2], items, { r1: ['a3'] })).toMatchObject({ overBy: { r2: 1 } })
  })
})

describe('at the offer, only the proposer’s own limit is checked', () => {
  it('🛑 an offer that puts the OTHER team over is no longer refused: that team drops when it accepts', () => {
    const proposer = buildEngineTestRoster('r1', league.id, 'u1', playerData(players(6, 'a')))
    const receiver = buildEngineTestRoster('r2', league.id, 'u2', playerData(players(9, 'b')))
    const v = validateTradeAssets({ league, settings, proposer, receiver, assets: [give('r1', 'r2', 'a1')], currentWeek: 3 })
    expect(v.ok).toBe(true)
  })

  it('a proposer it would put over is refused with how many it must drop; naming them lets the offer through', () => {
    const proposer = buildEngineTestRoster('r1', league.id, 'u1', playerData(players(9, 'a')))
    const receiver = buildEngineTestRoster('r2', league.id, 'u2', playerData(players(6, 'b')))
    const assets = [give('r2', 'r1', 'b1'), give('r2', 'r1', 'b2'), give('r1', 'r2', 'a1')]
    expect(validateTradeAssets({ league, settings, proposer, receiver, assets, currentWeek: 3 }))
      .toMatchObject({ ok: false, code: 'ROSTER_ILLEGAL', overBy: 1, limit: 9 })
    expect(validateTradeAssets({ league, settings, proposer, receiver, assets, currentWeek: 3, drops: { r1: ['a9'] } }).ok).toBe(true)
  })
})

describe('assertTradeFitsRosters at acceptance', () => {
  const r1 = buildEngineTestRoster('r1', league.id, 'u1', playerData(players(6, 'a')))
  const r2 = buildEngineTestRoster('r2', league.id, 'u2', playerData(players(9, 'b')))
  const items = [give('r1', 'r2', 'a1'), give('r1', 'r2', 'a2'), give('r2', 'r1', 'b1')]

  it('🛑 the accepting team over the limit is asked to choose its drops, from players it is not trading away', () => {
    let err: unknown
    try {
      assertTradeFitsRosters(league, [r1, r2], items, 'r2')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(TradeDropsNeededError)
    const e = err as TradeDropsNeededError
    expect(e.code).toBe('DROPS_NEEDED')
    expect(e.dropsNeeded).toBe(1)
    expect(e.limit).toBe(9)
    expect(e.candidateIds).not.toContain('b1')
    expect(e.candidateIds).toHaveLength(8)
    expect(e.message).toMatch(/Choose 1 player to drop/)
  })

  it('accepts once the accepting team has named enough drops', () => {
    expect(() => assertTradeFitsRosters(league, [r1, r2], items, 'r2', { r2: ['b9'] })).not.toThrow()
  })

  it('a team still to accept in a multi-team trade is not a refusal yet; one that already accepted is', () => {
    expect(() => assertTradeFitsRosters(league, [r1, r2], items, 'r1', {}, new Set(['r2']))).not.toThrow()
    expect(() => assertTradeFitsRosters(league, [r1, r2], items, 'r1')).toThrow(/That team has to make room first/)
  })

  it('at execution (no acting team) an over-limit team refuses the trade', () => {
    expect(() => assertTradeFitsRosters(league, [r1, r2], items)).toThrow(/roster limit \(9\)/)
    expect(() => assertTradeFitsRosters(league, [r1, r2], items, undefined, { r2: ['b9'] })).not.toThrow()
  })
})

describe('validating and storing a team’s drops', () => {
  const items = [give('r1', 'r2', 'a1'), give('r2', 'r1', 'b1')]
  const data = playerData(['b1', 'b2', 'b3'])

  it('a team may drop players on its roster that it is not trading away', () => {
    expect(tradeDropsRefusal({ rosterId: 'r2', playerData: data, dropIds: ['b2'], items })).toBeNull()
    expect(tradeDropsRefusal({ rosterId: 'r2', playerData: data, dropIds: ['b1'], items })).toMatch(/trading away/)
    expect(tradeDropsRefusal({ rosterId: 'r2', playerData: data, dropIds: ['a1'], items })).toMatch(/not on your roster/)
    expect(tradeDropCandidateIds('r2', data, items)).toEqual(['b2', 'b3'])
  })

  it('request ids are cleaned, and the stored map is read defensively', () => {
    expect(normalizeDropIds([' b2 ', 'b2', 7, null, {}, ''])).toEqual(['b2', '7'])
    expect(normalizeDropIds('b2')).toEqual([])
    expect(readTradeDrops({ tradeDrops: { r2: ['b2'], r3: 'x', r4: [] } })).toEqual({ r2: ['b2'] })
    expect(readTradeDrops(null)).toEqual({})
    expect(withRosterDrops({ r1: ['a3'] }, 'r2', ['b2'])).toEqual({ r1: ['a3'], r2: ['b2'] })
    expect(withRosterDrops({ r1: ['a3'], r2: ['b2'] }, 'r2', [])).toEqual({ r1: ['a3'] })
  })
})

describe('applyTradeDropsInTransaction', () => {
  it('🛑 drops the named players still on the roster, puts them on waivers, and skips one already gone', async () => {
    const rows: Record<string, unknown> = { r2: playerData(['b2', 'b3', 'a1']) }
    const tx = {
      roster: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => (where.id in rows ? { playerData: rows[where.id] } : null)),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: { playerData: unknown } }) => {
          rows[where.id] = data.playerData
        }),
      },
    }
    const out = await applyTradeDropsInTransaction(tx as never, { leagueId: 'L', drops: { r2: ['b2', 'gone'] }, now: new Date('2026-12-02T00:00:00Z') })
    expect(out).toEqual({ r2: ['b2'] })
    expect((rows.r2 as { players: string[] }).players).toEqual(['b3', 'a1'])
    expect(applyRedraftRosterMoves).toHaveBeenCalledWith(tx, expect.objectContaining({
      leagueId: 'L',
      moves: [{ playerId: 'b2', fromRosterId: 'r2', toRosterId: null }],
    }))
    expect(recordCommissionerDropRelease).toHaveBeenCalledWith(tx, 'L', { playerId: 'b2', rosterId: 'r2', at: '2026-12-02T00:00:00.000Z' })
  })

  it('no drops: nothing is read or written', async () => {
    const tx = { roster: { findFirst: vi.fn(), update: vi.fn() } }
    expect(await applyTradeDropsInTransaction(tx as never, { leagueId: 'L', drops: {} })).toEqual({})
    expect(tx.roster.findFirst).not.toHaveBeenCalled()
  })
})

describe('the screens read the drops-needed response', () => {
  it('parses it, and ignores any other refusal', () => {
    expect(readTradeDropsNeeded({
      code: 'DROPS_NEEDED',
      error: 'Choose 2 players to drop.',
      rosterId: 'r2',
      dropsNeeded: 2,
      rosterLimit: 9,
      candidates: [{ id: 'b2', name: 'B Two', position: 'PG', team: 'BOS' }, { id: 'b3' }, { name: 'no id' }],
    })).toEqual({
      message: 'Choose 2 players to drop.',
      rosterId: 'r2',
      dropsNeeded: 2,
      rosterLimit: 9,
      candidates: [{ id: 'b2', name: 'B Two', position: 'PG', team: 'BOS' }, { id: 'b3', name: 'b3', position: null, team: null }],
    })
    expect(readTradeDropsNeeded({ code: 'ROSTER_ILLEGAL', error: 'x' })).toBeNull()
    expect(readTradeDropsNeeded(null)).toBeNull()
  })
})
