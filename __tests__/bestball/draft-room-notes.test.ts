/**
 * Best ball audit item F: the draft room's best ball notes, said beside the room's one pick. Pins the rules
 * (`bestBallDraftNotes`), the league lookup with its template fallback (`bestBallNotesForLeague`), and that the
 * template rows have one home (`lib/bestball/sportTemplates.ts`, which the seed now reads).
 */
import { describe, expect, it, vi } from 'vitest'
import type { BestBallSportTemplate } from '@prisma/client'
import { bestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'
import { bestBallNotesForLeague } from '@/lib/bestball/draftRoomNotes'
import { BEST_BALL_TEMPLATE_ROWS, builtInBestBallTemplate, resolveBestBallTemplate } from '@/lib/bestball/sportTemplates'

const NFL = builtInBestBallTemplate('NFL', 'private_league')!
const NFL_SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'K', ...Array(9).fill('BN')]
const NO_K_SLOTS = NFL_SLOTS.filter((s) => s !== 'K')

const p = (pos: string, n = 1) => Array.from({ length: n }, () => ({ pos }))
const avail = (name: string, pos: string, adp?: number) => ({ playerId: name, name, pos, adp })

describe('bestBallDraftNotes', () => {
  it('at the first pick, lists every depth target in template order and says nothing urgent', () => {
    const n = bestBallDraftNotes({ roster: [], available: [avail('A', 'RB', 1)], template: NFL, rosterSlots: NFL_SLOTS })
    expect(n.short).toBe('QB 0 of 2, RB 0 of 4, WR 0 of 5, TE 0 of 2, K 0 of 1')
    expect(n.urgent).toBeNull()
  })

  it('drops a target for a position the league has no seat for (no K slot, no kicker target)', () => {
    const n = bestBallDraftNotes({ roster: [], available: [], template: NFL, rosterSlots: NO_K_SLOTS })
    expect(n.short).toBe('QB 0 of 2, RB 0 of 4, WR 0 of 5, TE 0 of 2')
  })

  it('keeps a target the league seats through a shared slot (MLB relievers in P slots)', () => {
    const MLB = builtInBestBallTemplate('MLB', 'standard')!
    const n = bestBallDraftNotes({ roster: [], available: [], template: MLB, rosterSlots: ['C', 'OF', 'OF', 'OF', 'SP', 'P', 'P'] })
    expect(n.short).toContain('RP 0 of 3')
  })

  it('counts what is drafted and says null once every target is met', () => {
    const roster = [...p('QB', 2), ...p('RB', 4), ...p('WR', 5), ...p('TE', 2), ...p('K')]
    expect(bestBallDraftNotes({ roster, available: [], template: NFL, rosterSlots: NFL_SLOTS }).short).toBeNull()
    const partial = bestBallDraftNotes({ roster: [...p('QB', 2), ...p('RB', 1), ...p('WR', 5), ...p('TE', 2), ...p('K')], available: [], template: NFL, rosterSlots: NFL_SLOTS })
    expect(partial.short).toBe('RB 1 of 4')
  })

  it('🛑 says a position must be taken now only when the picks left cannot cover every empty one', () => {
    // 18 picks, 16 made, no TE and no K: two picks for two empty positions.
    const roster = [...p('QB', 3), ...p('RB', 6), ...p('WR', 7)]
    const available = [avail('Tight End One', 'TE', 40), avail('Tight End Two', 'TE', 90), avail('Kicker One', 'K', 150)]
    const n = bestBallDraftNotes({ roster, available, template: NFL, rosterSlots: NFL_SLOTS })
    // K is the scarcer of the two on this board, so it leads.
    expect(n.urgent).toBe('Only 2 picks left and no TE or K yet. Take a K now: Kicker One is the top one left (ADP 150).')
    // One pick earlier there are three picks for two empty positions: not urgent yet.
    expect(bestBallDraftNotes({ roster: roster.slice(1), available, template: NFL, rosterSlots: NFL_SLOTS }).urgent).toBeNull()
  })

  it('says so when nobody at an empty position is left on the board', () => {
    const roster = [...p('QB', 3), ...p('RB', 6), ...p('WR', 7), ...p('K')]
    const n = bestBallDraftNotes({ roster, available: [avail('Runner', 'RB', 30)], template: NFL, rosterSlots: NFL_SLOTS })
    expect(n.urgent).toBe('Only 1 pick left and no TE yet. None are left on the board.')
  })

  it('reads the league roster size over the template one', () => {
    const roster = [...p('QB', 3), ...p('RB', 6), ...p('WR', 7)]
    // A 20-round draft: four picks left for two empty positions, nothing urgent.
    expect(bestBallDraftNotes({ roster, available: [], template: NFL, rosterSlots: NFL_SLOTS, rosterSize: 20 }).urgent).toBeNull()
  })
})

describe('bestBallNotesForLeague', () => {
  const base = { roster: [], available: [{ name: 'A', position: 'RB', team: 'KC', adp: 3 }], rosterSlots: NFL_SLOTS, totalRounds: 18 }
  const bestBallLeague = { sport: 'NFL', bestBallMode: true, leagueVariant: null, leagueType: 'best_ball', settings: {} }

  it('is null outside a best ball league, and with no league', async () => {
    const templateRow = vi.fn(async () => null)
    expect(await bestBallNotesForLeague({ ...base, leagueId: 'L1' }, { league: async () => ({ sport: 'NFL', leagueType: 'redraft', bestBallMode: false, settings: {} }), templateRow })).toBeNull()
    expect(await bestBallNotesForLeague({ ...base, leagueId: null }, { league: async () => bestBallLeague, templateRow })).toBeNull()
    expect(templateRow).not.toHaveBeenCalled()
  })

  it('🛑 an empty template table still gives notes: the built-in template answers', async () => {
    const templateRow = vi.fn(async () => null)
    const n = await bestBallNotesForLeague({ ...base, leagueId: 'L1' }, { league: async () => bestBallLeague, templateRow })
    expect(templateRow).toHaveBeenCalledWith('NFL', 'private_league')
    expect(n?.short).toBe('QB 0 of 2, RB 0 of 4, WR 0 of 5, TE 0 of 2, K 0 of 1')
  })

  it('a row in the table wins over the built-in one', async () => {
    const custom: BestBallSportTemplate = { ...NFL, id: 'db', depthRequirements: { QB: 3, RB: 6 } }
    const n = await bestBallNotesForLeague({ ...base, leagueId: 'L1' }, { league: async () => bestBallLeague, templateRow: async () => custom })
    expect(n?.short).toBe('QB 0 of 3, RB 0 of 6')
  })

  it('a sport with only a standard template reads it', async () => {
    const templateRow = vi.fn(async () => null)
    const n = await bestBallNotesForLeague(
      { ...base, leagueId: 'L1', rosterSlots: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL'] },
      { league: async () => ({ ...bestBallLeague, sport: 'NBA' }), templateRow },
    )
    expect(templateRow).toHaveBeenCalledWith('NBA', 'standard')
    expect(n?.short).toBe('PG 0 of 2, SG 0 of 2, SF 0 of 2, PF 0 of 2, C 0 of 2')
  })

  it('counts picks left from the draft rounds, else from the draftable slots (IR and taxi are not drafted)', async () => {
    const roster = [...['QB', 'QB', 'QB'], ...Array(6).fill('RB'), ...Array(7).fill('WR')].map((position) => ({ position }))
    const deps = { league: async () => bestBallLeague, templateRow: async () => null }
    // 20 rounds: four picks for two empty positions.
    expect((await bestBallNotesForLeague({ ...base, roster, leagueId: 'L1', totalRounds: 20 }, deps))?.urgent).toBeNull()
    // No round count: 18 draftable slots (the two IR seats do not count), so two picks for two empty positions.
    const urgent = (await bestBallNotesForLeague({ ...base, roster, leagueId: 'L1', totalRounds: null, rosterSlots: [...NFL_SLOTS, 'IR', 'IR'] }, deps))?.urgent
    expect(urgent).toMatch(/^Only 2 picks left and no TE or K yet\./)
  })

  it('never throws: a failed league read is no notes', async () => {
    const n = await bestBallNotesForLeague({ ...base, leagueId: 'L1' }, { league: async () => { throw new Error('db down') }, templateRow: async () => null })
    expect(n).toBeNull()
  })

  it('a failed template read falls back to the built-in template', async () => {
    const n = await bestBallNotesForLeague({ ...base, leagueId: 'L1' }, { league: async () => bestBallLeague, templateRow: async () => { throw new Error('no table') } })
    expect(n?.short).toContain('QB 0 of 2')
  })
})

describe('best ball templates have one home', () => {
  it('every seeded sport has a built-in template, and an unknown pair has none', async () => {
    for (const r of BEST_BALL_TEMPLATE_ROWS) expect(builtInBestBallTemplate(r.sport, r.variant)?.depthRequirements).toEqual(r.depthRequirements)
    expect(builtInBestBallTemplate('NFL', 'nope')).toBeNull()
    expect(await resolveBestBallTemplate('NBA', 'private_league', async () => null)).toBeNull()
  })

  it('the seed writes these rows rather than its own copy', async () => {
    const upsert = vi.fn(async () => ({}))
    const { seedBestBallTemplates } = await import('@/prisma/seed/bestBallTemplates')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await seedBestBallTemplates({ bestBallSportTemplate: { upsert } } as never)
    expect(upsert).toHaveBeenCalledTimes(BEST_BALL_TEMPLATE_ROWS.length)
    expect((upsert.mock.calls[0] as unknown as [{ create: { depthRequirements: unknown } }])[0].create.depthRequirements).toEqual(BEST_BALL_TEMPLATE_ROWS[0]!.depthRequirements)
  })
})
