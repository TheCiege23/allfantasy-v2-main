/**
 * 2026-11-29, area 8: no native league ever had a draft recap — `generateDraftRecapArtifact` had no caller. The draft
 * finalizer now writes one, and because it re-runs on many requests, only once per draft session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ existing: null as { id: string } | null, create: vi.fn(async () => ({ id: 'new' })) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftRecap: { findFirst: vi.fn(async () => h.existing), create: h.create, update: vi.fn() },
    draftSession: { findFirst: vi.fn(async () => ({ id: 'ds1' })) },
  },
}))
vi.mock('@/lib/post-draft/PostDraftRecapService', () => ({
  buildDeterministicPostDraftRecap: vi.fn(async () => ({
    leagueName: 'Sunday Night Redraft',
    sport: 'NBA',
    sections: {
      leagueNarrativeRecap: 'Sunday Night Redraft completed a 13-round NBA draft with 208 picks.',
      bestWorstValueExplanation: 'Best value: Nova Lob (#40) returned 12.0 value points vs ADP for Mesa.',
    },
  })),
}))

import { ensureDraftRecapArtifact } from '@/lib/league/format-artifact-service'

beforeEach(() => { h.existing = null; h.create.mockClear() })

describe('the draft recap is written once per draft', () => {
  it('writes the recap, with the draft’s best value in its summary', async () => {
    expect(await ensureDraftRecapArtifact('L1', 'ds1')).toBe(true)
    expect(h.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      leagueId: 'L1', draftSessionId: 'ds1',
      summary: 'Sunday Night Redraft completed a 13-round NBA draft with 208 picks. Best value: Nova Lob (#40) returned 12.0 value points vs ADP for Mesa.',
    }) })
  })

  it('a later finalizer run for the same draft writes nothing', async () => {
    h.existing = { id: 'r1' }
    expect(await ensureDraftRecapArtifact('L1', 'ds1')).toBe(false)
    expect(h.create).not.toHaveBeenCalled()
  })
})
