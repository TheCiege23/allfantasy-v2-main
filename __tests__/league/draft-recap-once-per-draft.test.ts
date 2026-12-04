/**
 * 2026-11-29, area 8: no native league ever had a draft recap — `generateDraftRecapArtifact` had no caller. The draft
 * finalizer now writes one, and because it re-runs on many requests, only once per draft session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ existing: null as { id: string } | null, create: vi.fn(async () => ({ id: 'new', title: 'Sunday Night Redraft draft recap', summary: 'S' })), chat: vi.fn(async () => ({ id: 'm1' })) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftRecap: { findFirst: vi.fn(async () => h.existing), create: h.create, update: vi.fn() },
    draftSession: { findFirst: vi.fn(async () => ({ id: 'ds1' })) },
    league: { findUnique: vi.fn(async () => ({ userId: 'owner1' })) },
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

vi.mock('server-only', () => ({}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: h.chat }))

import { ensureDraftRecapArtifact } from '@/lib/league/format-artifact-service'
import { draftRecapChatText } from '@/lib/league/draftRecapChat'

beforeEach(() => { h.existing = null; h.create.mockClear(); h.chat.mockClear() })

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

  it('posts the new recap to the league chat once, keyed on the recap (owner, 2026-11-30)', async () => {
    await ensureDraftRecapArtifact('L1', 'ds1')
    expect(h.chat).toHaveBeenCalledTimes(1)
    expect(h.chat).toHaveBeenCalledWith('L1', 'owner1', expect.stringContaining('Sunday Night Redraft draft recap'), expect.objectContaining({
      type: 'host_announcement', idempotencyKey: 'draftrecap_new', metadata: expect.objectContaining({ contentType: 'draft_recap' }),
    }))
    h.existing = { id: 'new' }
    await ensureDraftRecapArtifact('L1', 'ds1')
    expect(h.chat).toHaveBeenCalledTimes(1)
  })

  it('the chat text carries the title, the summary and where to read the rest', () => {
    expect(draftRecapChatText({ title: 'T draft recap', summary: 'Best value: X.' })).toBe('📋 T draft recap\n\nBest value: X.\n\nThe full recap is on the League page, under League story.')
  })
})
