import { structuralSettingsLockReason } from '@/lib/league/structuralSettingsLock'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/league/structuralSettingsLock', () => ({ structuralSettingsLockReason: vi.fn().mockResolvedValue(null) }))

const h = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn(), upsertCap: vi.fn() }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ upsertSalaryCapConfig: h.upsertCap }))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findUnique: h.findUnique, update: h.update } },
}))

import {
  leagueTypeState,
  confirmLeagueType,
  pendingTypeConfirmations,
} from '@/lib/career/leagueTypeConfirmation'

const league = (over: Record<string, unknown> = {}) => ({
  id: 'L1', name: 'KBI Smoke Black', leagueType: 'redraft',
  isDynasty: false, guillotineMode: false, settings: null, ...over,
})

beforeEach(() => {
  h.findUnique.mockReset(); h.update.mockReset(); h.upsertCap.mockReset()
  h.upsertCap.mockResolvedValue({})
  h.findUnique.mockResolvedValue(league())
  h.update.mockResolvedValue({})
})

describe('rankableType is the only field a ranking may read', () => {
  it('is null until a human confirms, even with a confident suggestion', () => {
    // An unconfirmed specialty league scores as ordinary — understated rather
    // than inflated, which is the right direction to be wrong in.
    return leagueTypeState('L1').then((s) => {
      expect(s?.suggestion.suggested).toBe('tournament')
      expect(s?.rankableType).toBeNull()
    })
  })

  it('is populated once confirmed', async () => {
    h.findUnique.mockResolvedValue(league({
      settings: {
        leagueTypeConfirmation: {
          type: 'tournament', confirmedByUserId: 'u1',
          confirmedAt: '2026-08-19T00:00:00Z', suggestedAtConfirmation: 'tournament', buyIn: 20,
        },
      },
    }))
    const s = await leagueTypeState('L1')
    expect(s?.rankableType).toBe('tournament')
    expect(s?.confirmation?.buyIn).toBe(20)
  })

  it('ignores a malformed confirmation rather than trusting it', async () => {
    h.findUnique.mockResolvedValue(league({ settings: { leagueTypeConfirmation: { type: 'tournament' } } }))
    // No confirmedByUserId — we cannot say a human did this.
    expect((await leagueTypeState('L1'))?.rankableType).toBeNull()
  })
})

describe('confirming', () => {
  // Imported leagues confirmed as Salary Cap had no cap config, so every cap feature was off.
  it('a Salary Cap confirmation creates the league cap config, after the league is written', async () => {
    const out = await confirmLeagueType({ leagueId: 'L1', type: 'salary_cap', userId: 'u1' })
    expect(out.ok).toBe(true)
    // Empty input: sport defaults on create, and nothing a commissioner set is ever overwritten.
    expect(h.upsertCap).toHaveBeenCalledWith('L1', {})
    expect(h.upsertCap.mock.invocationCallOrder[0]).toBeGreaterThan(h.update.mock.invocationCallOrder[0])
  })

  it('no cap config for any other type, or when the confirmation itself fails', async () => {
    await confirmLeagueType({ leagueId: 'L1', type: 'dynasty', userId: 'u1' })
    expect(h.upsertCap).not.toHaveBeenCalled()
    h.update.mockRejectedValueOnce(new Error('db down'))
    const failed = await confirmLeagueType({ leagueId: 'L1', type: 'salary_cap', userId: 'u1' })
    expect(failed).toEqual({ ok: false, reason: 'write-failed' })
    expect(h.upsertCap).not.toHaveBeenCalled()
  })

  it('a cap config failure does not undo the confirmation', async () => {
    h.upsertCap.mockRejectedValueOnce(new Error('cap table down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await confirmLeagueType({ leagueId: 'L1', type: 'salary_cap', userId: 'u1' })
    warn.mockRestore()
    expect(out.ok).toBe(true)
  })

  it('records who decided and when', async () => {
    h.findUnique.mockResolvedValue(league())
    await confirmLeagueType({ leagueId: 'L1', type: 'tournament', userId: 'u1' })
    const written = h.update.mock.calls[0][0].data.settings.leagueTypeConfirmation
    expect(written.type).toBe('tournament')
    expect(written.confirmedByUserId).toBe('u1')
    expect(written.confirmedAt).toBeTruthy()
  })

  it('keeps what the suggester proposed, so disagreement stays visible', async () => {
    // The human said zombie; we had suggested tournament. Both are recorded.
    await confirmLeagueType({ leagueId: 'L1', type: 'zombie', userId: 'u1' })
    const w = h.update.mock.calls[0][0].data.settings.leagueTypeConfirmation
    expect(w.type).toBe('zombie')
    expect(w.suggestedAtConfirmation).toBe('tournament')
  })

  it('preserves the rest of the settings blob', async () => {
    h.findUnique.mockResolvedValue(league({ settings: { scoring: { ppr: 1 }, keep: true } }))
    await confirmLeagueType({ leagueId: 'L1', type: 'zombie', userId: 'u1' })
    const s = h.update.mock.calls[0][0].data.settings
    expect(s.scoring).toEqual({ ppr: 1 })
    expect(s.keep).toBe(true)
  })

  it("an imported league's stored concept follows the confirmation", async () => {
    const rules = { concept: 'redraft', version: 1, extensions: { importSource: 'sleeper' } }
    h.findUnique.mockResolvedValue(league({ platform: 'sleeper', settings: { conceptRules: rules } }))
    await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })
    expect(h.update.mock.calls[0][0].data.settings.conceptRules).toEqual({ ...rules, concept: 'guillotine' })
    // A label over another format stores its base, exactly as the column does.
    h.update.mockClear()
    await confirmLeagueType({ leagueId: 'L1', type: 'pirate', baseFormat: 'dynasty', userId: 'u1' })
    expect(h.update.mock.calls[0][0].data.leagueType).toBe('dynasty')
    expect(h.update.mock.calls[0][0].data.settings.conceptRules.concept).toBe('dynasty')
  })

  it('does not invent a concept block on an imported league that has none', async () => {
    h.findUnique.mockResolvedValue(league({ platform: 'sleeper', settings: { keep: true } }))
    await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })
    expect(h.update.mock.calls[0][0].data.settings).not.toHaveProperty('conceptRules')
  })

  it('rejects a type that is not a real format', async () => {
    const r = await confirmLeagueType({ leagueId: 'L1', type: 'best_ball_xyz', userId: 'u1' })
    expect(r).toEqual({ ok: false, reason: 'invalid-type' })
    expect(h.update).not.toHaveBeenCalled()
  })

  it('takes the buy-in from the caller, not from the league name', async () => {
    // "$20" in a title is good enough to prefill a prompt, not to award money
    // credit on its own.
    await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1', buyIn: 30 })
    expect(h.update.mock.calls[0][0].data.settings.leagueTypeConfirmation.buyIn).toBe(30)
    h.update.mockClear()
    await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })
    expect(h.update.mock.calls[0][0].data.settings.leagueTypeConfirmation.buyIn).toBeNull()
  })

  it('reports a missing league instead of writing', async () => {
    h.findUnique.mockResolvedValue(null)
    expect(await confirmLeagueType({ leagueId: 'nope', type: 'zombie', userId: 'u1' }))
      .toEqual({ ok: false, reason: 'not-found' })
  })
})

describe('confirming a Pirate league (user decision 2026-09-16)', () => {
  it('refuses Pirate without a dynasty/redraft answer, and writes nothing', async () => {
    for (const baseFormat of [undefined, null, '', 'keeper', 'DYNASTY', 1]) {
      const r = await confirmLeagueType({ leagueId: 'L1', type: 'pirate', userId: 'u1', baseFormat })
      expect(r).toEqual({ ok: false, reason: 'invalid-base-format' })
    }
    expect(h.update).not.toHaveBeenCalled()
  })

  it.each(['dynasty', 'redraft'] as const)('stores the %s answer and writes it — not "pirate" — to the column', async (base) => {
    const r = await confirmLeagueType({ leagueId: 'L1', type: 'pirate', userId: 'u1', baseFormat: base })
    const data = h.update.mock.calls[0][0].data
    expect(data.settings.leagueTypeConfirmation.type).toBe('pirate')
    expect(data.settings.leagueTypeConfirmation.baseFormat).toBe(base)
    // The column holds the base the ~40 column readers understand; the
    // specialty lives in the confirmation, which readFormatRules reads first.
    expect(data.leagueType).toBe(base)
    expect(r.ok).toBe(true)
  })

  it('reads the stored answer back on the state', async () => {
    h.findUnique.mockResolvedValue(league({
      leagueType: 'redraft',
      settings: {
        leagueTypeConfirmation: {
          type: 'pirate', confirmedByUserId: 'u1', confirmedAt: '2026-09-16T00:00:00Z',
          suggestedAtConfirmation: null, buyIn: null, baseFormat: 'redraft',
        },
      },
    }))
    const s = await leagueTypeState('L1')
    expect(s?.confirmation?.type).toBe('pirate')
    expect(s?.confirmation?.baseFormat).toBe('redraft')
  })

  it('ignores a baseFormat sent with any other type and stores null', async () => {
    await confirmLeagueType({ leagueId: 'L1', type: 'redraft', userId: 'u1', baseFormat: 'dynasty' })
    const w = h.update.mock.calls[0][0].data.settings.leagueTypeConfirmation
    expect(w.type).toBe('redraft')
    expect(w.baseFormat).toBeNull()
  })

  it('reports no base for an older confirmation that never had the field', async () => {
    h.findUnique.mockResolvedValue(league({
      settings: { leagueTypeConfirmation: { type: 'zombie', confirmedByUserId: 'u1' } },
    }))
    expect((await leagueTypeState('L1'))?.confirmation?.baseFormat).toBeNull()
  })
})

describe('confirming an EFL league (user decision 2026-09-16)', () => {
  it('accepts EFL, records it as EFL, and writes the dynasty column', async () => {
    const r = await confirmLeagueType({ leagueId: 'L1', type: 'efl', userId: 'u1' })
    expect(r.ok).toBe(true)
    const data = h.update.mock.calls[0][0].data
    expect(data.settings.leagueTypeConfirmation.type).toBe('efl')
    expect(data.settings.leagueTypeConfirmation.baseFormat).toBeNull()
    // A label over dynasty: every `leagueType === 'dynasty'` reader keeps working.
    expect(data.leagueType).toBe('dynasty')
  })

  it('does NOT attach the EFL Commissioner OS template pin', async () => {
    h.findUnique.mockResolvedValue(league({ settings: { conceptRules: { concept: 'dynasty' } } }))
    await confirmLeagueType({ leagueId: 'L1', type: 'efl', userId: 'u1' })
    const s = h.update.mock.calls[0][0].data.settings
    expect(s.conceptRules).toEqual({ concept: 'dynasty' })
    expect(JSON.stringify(s)).not.toContain('commissionerTemplate')
  })

  it('writes every other concept to the column unchanged', async () => {
    for (const type of ['devy', 'c2c', 'zombie', 'dynasty', 'redraft', 'guillotine', 'survivor', 'keeper']) {
      h.update.mockClear()
      await confirmLeagueType({ leagueId: 'L1', type, userId: 'u1' })
      expect(h.update.mock.calls[0][0].data.leagueType).toBe(type)
    }
  })
})

describe('confirming a Survivor Guilly league (user decision 2026-09-16)', () => {
  it('records it as one format and writes its guillotine chassis to the column', async () => {
    const r = await confirmLeagueType({ leagueId: 'L1', type: 'survivor_guillotine', userId: 'u1' })
    expect(r.ok).toBe(true)
    const data = h.update.mock.calls[0][0].data
    expect(data.settings.leagueTypeConfirmation.type).toBe('survivor_guillotine')
    expect(data.settings.leagueTypeConfirmation.baseFormat).toBeNull()
    expect(data.leagueType).toBe('guillotine')
  })

  it('never writes a specialty id to the column', async () => {
    const cases = [
      { type: 'pirate', baseFormat: 'dynasty' },
      { type: 'pirate', baseFormat: 'redraft' },
      { type: 'efl' },
      { type: 'survivor_guillotine' },
    ]
    for (const c of cases) {
      h.update.mockClear()
      await confirmLeagueType({ leagueId: 'L1', userId: 'u1', ...c })
      expect(['dynasty', 'redraft', 'guillotine']).toContain(h.update.mock.calls[0][0].data.leagueType)
    }
  })
})

describe('what to actually ask about', () => {
  it('asks about a suspected specialty league', async () => {
    h.findUnique.mockResolvedValue(league())
    expect((await pendingTypeConfirmations(['L1'])).length).toBe(1)
  })

  it('does not ask about a plain redraft league', async () => {
    h.findUnique.mockResolvedValue(league({ name: 'Parbur' }))
    expect(await pendingTypeConfirmations(['L1'])).toEqual([])
  })

  it('does not ask about a chat league', async () => {
    h.findUnique.mockResolvedValue(league({ name: 'KBI Commish Chat' }))
    expect(await pendingTypeConfirmations(['L1'])).toEqual([])
  })

  it('stops asking once confirmed', async () => {
    h.findUnique.mockResolvedValue(league({
      settings: { leagueTypeConfirmation: { type: 'tournament', confirmedByUserId: 'u1' } },
    }))
    expect(await pendingTypeConfirmations(['L1'])).toEqual([])
  })
})

it('converts a native Guilly league to redraft in the format confirmation path', async () => {
  h.findUnique.mockResolvedValue(league({ platform: 'manual', guillotineMode: true, leagueVariant: 'guillotine', settings: { inviteCode: 'KEEP', guillotine_mode: true } }))
  await confirmLeagueType({ leagueId: 'L1', type: 'redraft', userId: 'u1' })
  expect(h.update.mock.calls[0][0].data).toMatchObject({ leagueType: 'redraft', leagueVariant: 'redraft', guillotineMode: false, isDynasty: false,
    settings: { inviteCode: 'KEEP', guillotine_mode: false, leagueTypeConfirmation: { type: 'redraft' } } })
})

it('refuses a runtime flag change after drafting even when the saved type already says redraft', async () => {
  h.findUnique.mockResolvedValue(league({ platform: 'manual', guillotineMode: true, leagueVariant: 'guillotine' }))
  vi.mocked(structuralSettingsLockReason).mockResolvedValueOnce('after the draft has started')
  expect(await confirmLeagueType({ leagueId: 'L1', type: 'redraft', userId: 'u1' })).toEqual({ ok: false, reason: 'structure-locked' })
  expect(h.update).not.toHaveBeenCalled()
})
