/**
 * `League.settings.guillotine_mode` has two owners (2026-12-15). lib/guillotine/wipeout.ts stores the Guilly variant
 * there (`'wipeout'`; anything else is a chop). lib/league/nativeFormatPatch.ts wrote a BOOLEAN to the same key, and
 * `confirmLeagueType` merges that patch — so confirming a Wipeout league's type turned it into a Chop league.
 *
 * Here: a league that stays Guilly keeps `'wipeout'`; a real change away from Guilly still clears it; a Chop league
 * is written exactly as before. And an IDP league keeps `leagueVariant: 'idp'` when the same format is re-confirmed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn(), lock: vi.fn() }))
vi.mock('@/lib/league/structuralSettingsLock', () => ({ structuralSettingsLockReason: h.lock }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ upsertSalaryCapConfig: vi.fn(async () => ({})) }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: h.findUnique, update: h.update } } }))

import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { confirmLeagueType } from '@/lib/career/leagueTypeConfirmation'
import { readGuillotineMode } from '@/lib/guillotine/wipeout'

const WIPEOUT = { inviteCode: 'KEEP', league_type: 'guillotine', guillotineMode: true, guillotine_mode: 'wipeout' }

describe('the format patch', () => {
  it('🛑 a Wipeout league that stays Guilly keeps its mode', () => {
    const patch = nativeFormatPatch('guillotine', WIPEOUT)
    expect(patch.settings.guillotine_mode).toBe('wipeout')
    expect(readGuillotineMode(patch.settings)).toBe('wipeout')
    // Everything else the patch owns is still written.
    expect(patch).toMatchObject({ guillotineMode: true, leagueVariant: 'guillotine', settings: { inviteCode: 'KEEP', league_type: 'guillotine', guillotineMode: true } })
  })

  it('a real change away from Guilly still clears it', () => {
    for (const next of ['redraft', 'dynasty', 'survivor', 'best_ball']) {
      const patch = nativeFormatPatch(next, WIPEOUT)
      expect(patch.settings.guillotine_mode, next).toBe(false)
      expect(patch.guillotineMode, next).toBe(false)
      expect(readGuillotineMode(patch.settings), next).toBe('chop')
    }
  })

  it('a Chop league is written exactly as before', () => {
    expect(nativeFormatPatch('guillotine', {}).settings.guillotine_mode).toBe(true)
    expect(nativeFormatPatch('guillotine', { guillotine_mode: true }).settings.guillotine_mode).toBe(true)
    expect(nativeFormatPatch('guillotine', { guillotine_mode: false }).settings.guillotine_mode).toBe(true)
    expect(nativeFormatPatch('guillotine', { guillotine_mode: 'chop' }).settings.guillotine_mode).toBe(true)
    expect(nativeFormatPatch('redraft', { guillotine_mode: true }).settings.guillotine_mode).toBe(false)
  })

  it('an IDP league keeps its variant when the format is unchanged, and only then', () => {
    // Same format: the modifier the wizard stored stays.
    expect(nativeFormatPatch('guillotine', {}, { leagueType: 'guillotine', leagueVariant: 'idp' }).leagueVariant).toBe('idp')
    expect(nativeFormatPatch('dynasty', {}, { leagueType: 'dynasty', leagueVariant: 'DYNASTY_IDP' }).leagueVariant).toBe('DYNASTY_IDP')
    // A real format change, a non-IDP variant, or a caller that does not say what is stored: the format, as before.
    expect(nativeFormatPatch('redraft', {}, { leagueType: 'guillotine', leagueVariant: 'idp' }).leagueVariant).toBe('redraft')
    expect(nativeFormatPatch('guillotine', {}, { leagueType: 'guillotine', leagueVariant: null }).leagueVariant).toBe('guillotine')
    expect(nativeFormatPatch('guillotine', {}, { leagueType: 'guillotine', leagueVariant: 'zombie' }).leagueVariant).toBe('guillotine')
    expect(nativeFormatPatch('guillotine', {}).leagueVariant).toBe('guillotine')
  })
})

describe('confirming the league type', () => {
  const league = (over: Record<string, unknown> = {}) => ({
    id: 'L1', name: 'Wipeout Test', season: 2026, platform: 'manual', leagueType: 'guillotine', leagueVariant: 'guillotine',
    isDynasty: false, guillotineMode: true, survivorMode: false, bestBallMode: false, settings: WIPEOUT, ...over,
  })
  const written = () => h.update.mock.calls[0]![0].data as { leagueVariant?: string; guillotineMode?: boolean; leagueType?: string; settings: Record<string, unknown> }

  beforeEach(() => {
    h.findUnique.mockReset()
    h.update.mockReset()
    h.lock.mockReset()
    h.update.mockResolvedValue({})
    h.lock.mockResolvedValue(null)
  })

  it('🛑 confirming a Wipeout league as Guilly leaves it a Wipeout league', async () => {
    h.findUnique.mockResolvedValue(league())
    expect((await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })).ok).toBe(true)
    expect(written().settings.guillotine_mode).toBe('wipeout')
    expect(readGuillotineMode(written().settings)).toBe('wipeout')
    expect(written()).toMatchObject({ leagueType: 'guillotine', guillotineMode: true, settings: { inviteCode: 'KEEP', leagueTypeConfirmation: { type: 'guillotine' } } })
  })

  it('the same through the combined Survivor + Guilly label, which is stored as Guilly', async () => {
    h.findUnique.mockResolvedValue(league())
    expect((await confirmLeagueType({ leagueId: 'L1', type: 'survivor_guillotine', userId: 'u1' })).ok).toBe(true)
    expect(written().settings.guillotine_mode).toBe('wipeout')
  })

  it('confirming it as redraft clears the Guilly state', async () => {
    h.findUnique.mockResolvedValue(league())
    expect((await confirmLeagueType({ leagueId: 'L1', type: 'redraft', userId: 'u1' })).ok).toBe(true)
    expect(written()).toMatchObject({ leagueType: 'redraft', leagueVariant: 'redraft', guillotineMode: false, settings: { guillotine_mode: false, guillotineMode: false, league_type: 'redraft' } })
  })

  it('a Chop league is confirmed exactly as before', async () => {
    h.findUnique.mockResolvedValue(league({ settings: { inviteCode: 'KEEP', guillotine_mode: true } }))
    expect((await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })).ok).toBe(true)
    expect(written()).toMatchObject({ leagueType: 'guillotine', leagueVariant: 'guillotine', guillotineMode: true, settings: { guillotine_mode: true } })
  })

  it('an IDP Guilly league keeps `leagueVariant: idp`, and that is no runtime change, so it works after the draft too', async () => {
    h.findUnique.mockResolvedValue(league({ leagueVariant: 'idp' }))
    h.lock.mockResolvedValue('after the draft has started')
    expect((await confirmLeagueType({ leagueId: 'L1', type: 'guillotine', userId: 'u1' })).ok).toBe(true)
    expect(written().leagueVariant).toBe('idp')
    expect(written().settings.guillotine_mode).toBe('wipeout')
    expect(h.lock).not.toHaveBeenCalled()
  })

  it('a real format change is still refused after the draft', async () => {
    h.findUnique.mockResolvedValue(league({ leagueVariant: 'idp' }))
    h.lock.mockResolvedValue('after the draft has started')
    expect(await confirmLeagueType({ leagueId: 'L1', type: 'redraft', userId: 'u1' })).toEqual({ ok: false, reason: 'structure-locked' })
    expect(h.update).not.toHaveBeenCalled()
  })
})
