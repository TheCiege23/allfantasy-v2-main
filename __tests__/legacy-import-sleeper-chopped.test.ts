// @vitest-environment node
/**
 * Sleeper `settings.type === 3` is Chopped (native guillotine). The legacy importer filed it as
 * 'draft_only', which `isResultRow` excludes from career results — so every Chopped season vanished
 * from rankings while its survival evidence was imported anyway.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { detectSpecialtyFormat } from '@/lib/legacy-import'

const league = (name: string, settings: Record<string, unknown>) => ({ name, settings }) as never

describe('legacy detectSpecialtyFormat — Sleeper type 3', () => {
  it('maps a Chopped league to guillotine, whatever its name', () => {
    expect(detectSpecialtyFormat(league('🪓 Elimination Station 2', { type: 3 }))).toBe('guillotine')
    expect(detectSpecialtyFormat(league('Mock Draft Legends', { type: 3 }))).toBe('guillotine')
    expect(detectSpecialtyFormat(league('Sunday Chop', { type: '3' }))).toBe('guillotine')
  })

  it('never returns draft_only for type 3', () => {
    expect(detectSpecialtyFormat(league('Draft Only Fun', { type: 3 }))).not.toBe('draft_only')
  })

  it('beats a survivor name — the platform type wins', () => {
    expect(detectSpecialtyFormat(league('🪓 Sole Survivor Part 2', { type: 3 }))).toBe('guillotine')
    expect(detectSpecialtyFormat(league('Survivor Classic', { type: 0 }))).toBe('survivor')
  })

  it('leaves other types alone', () => {
    expect(detectSpecialtyFormat(league('Plain League', { type: 0 }))).toBe('standard')
    expect(detectSpecialtyFormat(league('Draft Only Fun', { type: 0 }))).toBe('draft_only')
    expect(detectSpecialtyFormat(league('Plain League', { type: 2, best_ball: 1 }))).toBe('bestball')
  })
})
