/**
 * 2026-11-29, area 7 (Chimmy): a draft type or pick timer changed in Settings updated the LeagueSettings row and the
 * draft session, but not `settings.draft_type` / `draft_timer_seconds` — which the draft-room config reads first, and
 * through it the league rules Chimmy and the AI are grounded on. So they kept the creation-time type and clock.
 */
import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: vi.fn(async () => ({ sport: 'NFL', leagueVariant: null, settings: h.settings })) } } }))

import { draftSettingsJsonCopies } from '@/lib/league/league-settings-draft-sync'
import { getDraftConfigForLeague } from '@/lib/draft-defaults/DraftRoomConfigResolver'

const configAfter = async (created: Record<string, unknown>, copies: Record<string, unknown>) => {
  h.settings = { ...created, ...copies }
  return getDraftConfigForLeague('L')
}

describe('a draft type or timer saved in Settings reaches the draft config the rules are read from', () => {
  const created = { draft_type: 'snake', draft_timer_seconds: 90, draft_rounds: 15 }

  it('control: without the copies, the config keeps the creation type', async () => {
    expect((await configAfter(created, {}))!.draft_type).toBe('snake')
  })

  it('snake → linear, and → auction', async () => {
    const linear = draftSettingsJsonCopies({ draftType: 'linear' }, { draftType: true, timer: false })
    expect((await configAfter(created, linear))!.draft_type).toBe('linear')
    const auction = draftSettingsJsonCopies({ draftType: 'auction' }, { draftType: true, timer: false })
    expect((await configAfter(created, auction))!.draft_type).toBe('auction')
  })

  it('third-round reversal is a snake with the reversal on', async () => {
    const rr = draftSettingsJsonCopies({ draftType: '3rd_reversal' }, { draftType: true, timer: false })
    const cfg = (await configAfter(created, rr))!
    expect([cfg.draft_type, cfg.third_round_reversal]).toEqual(['snake', true])
  })

  it('the pick timer follows the saved custom value; an untouched field is not written', async () => {
    const t = draftSettingsJsonCopies({ draftType: 'snake', pickTimerPreset: 'custom', pickTimerCustomValue: 45 }, { draftType: false, timer: true })
    expect(t).not.toHaveProperty('draft_type')
    expect((await configAfter(created, t))!.timer_seconds).toBe(t.draft_timer_seconds)
    expect(t.draft_timer_seconds).not.toBe(90)
  })
})
