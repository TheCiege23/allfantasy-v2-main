/**
 * Pick trading in Pirate drafts (owner, 2026-12-24: "turn on pick trading in Pirate drafts").
 *
 * It was forced off for every Pirate League, and both commissioner switches (the draft room's and the settings
 * hub's) saved nothing. Now the draft room trades picks like any other league, the switch is the commissioner's,
 * and a trade on the Trades screen still never carries a pick. The whole draft, on a real database, is
 * `pirate-draft-pick-trade-db.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.hoisted(() => vi.fn())
const update = vi.hoisted(() => vi.fn().mockResolvedValue({}))
const noTournament = vi.hoisted(() => ({ findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique, update }, legacyTournamentLeague: noTournament, legacyTournamentParticipant: noTournament, tournamentLeague: noTournament,
    redraftLeagueExtendedSettings: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}))
vi.mock('next-auth', async (load) => ({ ...(await load<Record<string, unknown>>()), getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: async () => ({ ok: true }) }))

import { GET as getTradeSettings } from '@/app/api/redraft/trade-settings/route'
import { getDraftUISettingsForLeague, readPickTradeEnabled, updateDraftUISettings } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { buildGeneralGroups, DRAFT_ROOM_PICK_TRADING_FIELD, type HubRow } from '@/lib/league-settings-hub/hubModel'
import { isDraftPickTradingAllowed } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { computeUpcomingOwnedPicks, keeperPickCheck } from '@/lib/live-draft-engine/draftPickTradeInventory'
import { PIRATE_PICKS_DRAFT_ROOM_ONLY } from '@/lib/pirate/rules'
import { isDraftPickTradingAllowedForLeague } from '@/lib/tournament-mode/safety'

/** The three ways a Pirate League is stored: Pirate Redraft under its own type, the others as a variant of the base. */
const base = { platform: 'allfantasy', sport: 'NFL', bestBallMode: false, guillotineMode: false, settings: {} as Record<string, unknown> }
const REDRAFT = { ...base, leagueType: 'pirate', leagueVariant: null as string | null }
const KEEPER = { ...base, leagueType: 'keeper', leagueVariant: 'pirate' as string | null }
const BEST_BALL = { ...base, leagueType: 'best_ball', leagueVariant: 'pirate' as string | null, bestBallMode: true }
const PIRATE = [['Pirate Redraft', REDRAFT], ['Pirate Keeper', KEEPER]] as const

const read = async (row: Record<string, unknown>) => {
  findUnique.mockResolvedValueOnce(row)
  return (await getDraftUISettingsForLeague('lg1')).pickTradeEnabled
}

beforeEach(() => {
  findUnique.mockReset()
  update.mockReset().mockResolvedValue({})
})

describe('the Pirate draft room', () => {
  it.each(PIRATE)('%s trades picks unless the commissioner turns it off', async (_name, league) => {
    expect(await read(league)).toBe(true)
    expect(await read({ ...league, settings: { draft_pick_trade_enabled: false } })).toBe(false)
  })

  it.each(PIRATE)('%s with "Disable trading" starts with it off, and the switch still turns it on', async (_name, league) => {
    const settings = { pirate: { tradePolicy: 'disabled' } }
    expect(await read({ ...league, settings })).toBe(false)
    expect(await read({ ...league, settings: { ...settings, draft_pick_trade_enabled: true } })).toBe(true)
  })

  it.each(['protected_only', 'open'])('the %s trade rule leaves pick trading on', async (tradePolicy) => {
    expect(await read({ ...REDRAFT, settings: { pirate: { tradePolicy } } })).toBe(true)
  })

  it('Pirate Best Ball starts off, as every Best Ball draft does, and the switch turns it on', async () => {
    expect(await read(BEST_BALL)).toBe(false)
    expect(await read({ ...BEST_BALL, settings: { draft_pick_trade_enabled: true } })).toBe(true)
  })

  it.each([true, false])('the commissioner’s switch is saved and answered: %s', async (on) => {
    findUnique.mockResolvedValueOnce(REDRAFT)
    expect((await updateDraftUISettings('lg1', { pickTradeEnabled: on })).pickTradeEnabled).toBe(on)
    expect(update.mock.calls[0]?.[0]?.data?.settings).toMatchObject({ draft_pick_trade_enabled: on })
  })

  it('an unrelated save keeps it on and writes no switch', async () => {
    findUnique.mockResolvedValueOnce(REDRAFT)
    expect((await updateDraftUISettings('lg1', { autoPickEnabled: true })).pickTradeEnabled).toBe(true)
    expect(update.mock.calls[0]?.[0]?.data?.settings).not.toHaveProperty('draft_pick_trade_enabled')
  })

  it('the league-level check lets a Pirate League through', async () => {
    findUnique.mockResolvedValue({ leagueType: 'pirate', leagueVariant: null, leagueSettings: null, settings: {}, tournamentLeague: null })
    expect(await isDraftPickTradingAllowedForLeague('lg1')).toBe(true)
  })
})

describe('the Trades screen', () => {
  it.each(PIRATE)('%s still never trades a pick there, whatever the switch says', (_name, league) => {
    expect(isDraftPickTradingAllowed({ ...league, draftPickTrading: true })).toBe(false)
  })

  it.each([...PIRATE.map(([name, league]) => [name, league, false] as const), ['a redraft league', { ...REDRAFT, leagueType: 'redraft' }, true] as const])(
    'its "Pick trading" label is true to that for %s',
    async (_name, league, on) => {
      findUnique.mockResolvedValueOnce({ ...league, draftPickTrading: true, userId: 'u2', teams: [] })
      const res = await getTradeSettings(new NextRequest('http://127.0.0.1/api/redraft/trade-settings?leagueId=lg1'))
      expect((await res.json()).settings.draftPickTrading).toBe(on)
    },
  )

  it('the refusal says where picks do trade', () => {
    expect(PIRATE_PICKS_DRAFT_ROOM_ONLY).toBe('In Pirate leagues, draft picks can only be traded in the draft room.')
  })
})

describe('the switch in League Settings → Trade Rules', () => {
  const row = (league: Record<string, unknown>, kind: 'pirate' | 'keeper' | 'best_ball' | 'redraft'): HubRow =>
    buildGeneralGroups({ league: { sport: 'NFL', draftPickTrading: true, ...league }, settings: {}, settingsSnapshot: {} } as never, kind)
      .flatMap((g) => g.rows)
      .find((r) => r.key === 'pickTrading')!

  it.each([['pirate', REDRAFT], ['keeper', KEEPER], ['best_ball', BEST_BALL]] as const)('a %s Pirate League shows and saves the draft room’s switch', (kind, league) => {
    for (const on of [true, false]) {
      const stored = { ...league, settings: { draft_pick_trade_enabled: on } }
      const shown = row({ draftRoomPickTrading: readPickTradeEnabled(stored) }, kind)
      expect(shown).toMatchObject({ label: 'Pick Trading in the Draft Room', value: on ? 'Yes' : 'No', toggle: { field: DRAFT_ROOM_PICK_TRADING_FIELD, on } })
    }
  })

  it('every other league keeps its own switch', () => {
    expect(row({}, 'redraft')).toMatchObject({ label: 'Allow Draft Pick Trading', toggle: { field: 'draftPickTrading', on: true } })
  })
})

describe('a pick that holds a keeper', () => {
  const slotOrder = [
    { slot: 1, rosterId: 'ra', displayName: 'A' },
    { slot: 2, rosterId: 'rb', displayName: 'B' },
  ]
  const picks = (ownerRosterId: string, keeperSelections: unknown, tradedPicks: unknown[] = []) =>
    computeUpcomingOwnedPicks({
      totalPicks: 6, pickedOverall: new Set(), teamCount: 2, draftType: 'snake', thirdRoundReversal: false,
      slotOrder, tradedPicks: tradedPicks as never, ownerRosterId, keeperSelections,
    }).map((p) => p.round)

  it('is left out of the picks a team can trade; the rest stay', () => {
    expect(picks('ra', [])).toEqual([1, 2, 3])
    expect(picks('ra', [{ rosterId: 'ra', roundCost: 2 }])).toEqual([1, 3])
    expect(picks('rb', [{ rosterId: 'ra', roundCost: 2 }])).toEqual([1, 2, 3])
  })

  it('counts on the pick that came from another team, when the keeper sits there', () => {
    const traded = [{ round: 3, originalRosterId: 'rb', previousOwnerName: 'B', newRosterId: 'ra', newOwnerName: 'A' }]
    expect(picks('ra', [{ rosterId: 'ra', roundCost: 3, pickSlot: 2 }], traded)).toEqual([1, 2, 3])
    const held = keeperPickCheck([{ rosterId: 'ra', roundCost: 3, pickSlot: 2 }], slotOrder)
    expect([held(3, 'rb'), held(3, 'ra'), held(2, 'rb'), held(3, undefined)]).toEqual([true, false, false, false])
  })

  it.each([null, undefined, 'x', {}])('a draft with no keepers (%s) holds nothing', (none) => {
    expect(keeperPickCheck(none, slotOrder)(1, 'ra')).toBe(false)
  })
})

describe('the draft room’s pick-trading windows in light mode', () => {
  // They open beside DraftRoomShell, outside its `af-draft-dark`, so light mode recoloured their text to dark on dark.
  it.each([
    ['the trade window', 'components/app/draft-room/DraftRoomPageClient.tsx', 'draft-trade-panel-overlay'],
    ['Draft settings', 'components/app/draft-room/DraftRoomSettingsModal.tsx', 'draft-room-settings-modal'],
  ])('%s stays dark in every mode', (_name, file, testId) => {
    const source = readFileSync(file, 'utf8')
    const at = source.indexOf(`data-testid="${testId}"`)
    expect(at).toBeGreaterThan(0)
    expect(source.slice(source.lastIndexOf('<div', at), at)).toMatch(/className="af-draft-dark fixed inset-0/)
  })
})
