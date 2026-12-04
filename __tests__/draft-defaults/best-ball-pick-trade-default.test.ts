/**
 * Pick trading defaults OFF in a Classic Best Ball draft (owner, 2026-12-04: best ball audit section 4 item 2, "yes,
 * default off"). Classic Best Ball never trades players, so the draft room offering pick trades by default made it
 * look like a trading league. The commissioner's own switch still wins in both directions.
 *
 * Every server gate (trade proposals, the trade builder, the trade AI route, the live-sync payload, the rules
 * explainer) reads `getDraftUISettingsForLeague`, so pinning the resolver pins them all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.hoisted(() => vi.fn())
const update = vi.hoisted(() => vi.fn().mockResolvedValue({}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique, update } } }))

import { defaultPickTradeEnabled, getDraftUISettingsForLeague, updateDraftUISettings } from '@/lib/draft-defaults/DraftUISettingsResolver'

/* A league created in AllFantasy as Classic Best Ball. */
const CLASSIC = { platform: 'allfantasy', sport: 'NFL', bestBallMode: true, leagueType: 'best_ball', leagueVariant: null, guillotineMode: false, settings: {} }
const REDRAFT = { platform: 'allfantasy', sport: 'NFL', bestBallMode: false, leagueType: 'redraft', leagueVariant: null, guillotineMode: false, settings: {} }
const GUILLY_BB = { platform: 'allfantasy', sport: 'NFL', bestBallMode: false, leagueType: 'guillotine', leagueVariant: 'guillotine', guillotineMode: true, settings: { best_ball: true } }
const IMPORTED_BB = { platform: 'sleeper', sport: 'NFL', bestBallMode: true, leagueType: 'best_ball', leagueVariant: null, guillotineMode: false, settings: { best_ball: 1 } }

const read = async (row: Record<string, unknown>) => {
  findUnique.mockResolvedValueOnce(row)
  return (await getDraftUISettingsForLeague('lg1')).pickTradeEnabled
}

beforeEach(() => {
  findUnique.mockReset()
  update.mockReset().mockResolvedValue({})
})

describe('the default', () => {
  it('a Classic Best Ball draft does not offer pick trades unless the commissioner turns them on', async () => {
    expect(await read(CLASSIC)).toBe(false)
  })

  it('the commissioner’s switch wins: on stays on', async () => {
    expect(await read({ ...CLASSIC, settings: { draft_pick_trade_enabled: true } })).toBe(true)
  })

  it('every other league keeps pick trading on (positive control)', async () => {
    expect(await read(REDRAFT)).toBe(true)
    expect(await read({ ...REDRAFT, platform: null })).toBe(true)
  })

  it('Guilly + Best Ball follows the guillotine rules, not Classic’s', async () => {
    expect(await read(GUILLY_BB)).toBe(true)
  })

  it('an imported best ball league is the platform’s to decide, as with its other trades', async () => {
    expect(await read(IMPORTED_BB)).toBe(true)
  })

  it('an imported best ball league made official on AllFantasy runs as Classic, so it is off too', async () => {
    const official = { ...IMPORTED_BB, settings: { best_ball: 1, switching: { official: { at: '2026-11-01T00:00:00.000Z', byUserId: 'u1' }, teams: {} } } }
    expect(await read(official)).toBe(false)
    expect(defaultPickTradeEnabled(official)).toBe(false)
  })

  it('a turned-off redraft league stays off', async () => {
    expect(await read({ ...REDRAFT, settings: { draft_pick_trade_enabled: false } })).toBe(false)
  })

  it('a missing league reads the general default, not Classic’s', async () => {
    expect(await read(null as never)).toBe(true)
  })

  it('reads the columns the best ball rule needs — `platform` above all, or every import would read as native', async () => {
    await read(CLASSIC)
    expect(findUnique.mock.calls[0]?.[0]?.select).toMatchObject({
      settings: true, platform: true, bestBallMode: true, leagueType: true, leagueVariant: true, guillotineMode: true,
    })
  })
})

describe('saving draft settings', () => {
  it('an unrelated save in a Classic Best Ball league still answers off, and writes no pick trade key', async () => {
    findUnique.mockResolvedValueOnce(CLASSIC)
    const out = await updateDraftUISettings('lg1', { autoPickEnabled: true })
    expect(out.pickTradeEnabled).toBe(false)
    const written = update.mock.calls[0]?.[0]?.data?.settings as Record<string, unknown>
    expect(written).not.toHaveProperty('draft_pick_trade_enabled')
  })

  it('the commissioner turning it on is saved and answered', async () => {
    findUnique.mockResolvedValueOnce(CLASSIC)
    const out = await updateDraftUISettings('lg1', { pickTradeEnabled: true })
    expect(out.pickTradeEnabled).toBe(true)
    expect(update.mock.calls[0]?.[0]?.data?.settings).toMatchObject({ draft_pick_trade_enabled: true })
  })
})
