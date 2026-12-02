/**
 * NFL 3RR/7RR pass (2026-11-29): Draft home said "Snake Draft" for a league reversing at round 7 — the reversal
 * round (step 4b) was nowhere on the card. It now says "Snake Draft · 7RR" (and "· 3RR" for the older 3RR flag).
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))

import { formatDraftTypeLabel, leagueReversalRound } from '@/app/league/[leagueId]/tabs/DraftTab'

describe('Draft home draft-type label', () => {
  it('names the reversal round', () => {
    expect(formatDraftTypeLabel('snake', leagueReversalRound({ draft_reversal_round: 7 }))).toBe('Snake Draft · 7RR')
    expect(formatDraftTypeLabel('snake', leagueReversalRound({ draft_third_round_reversal: true }))).toBe('Snake Draft · 3RR')
    expect(formatDraftTypeLabel(undefined, leagueReversalRound({ draft_reversal_round: 5 }))).toBe('Snake Draft · 5RR')
  })
  it('no reversal, or not a snake: as before', () => {
    expect(formatDraftTypeLabel('snake', leagueReversalRound({}))).toBe('Snake Draft')
    expect(formatDraftTypeLabel('linear', leagueReversalRound({ draft_reversal_round: 7 }))).toBe('Linear Draft')
    expect(formatDraftTypeLabel('auction', leagueReversalRound({ draft_reversal_round: 7 }))).toBe('Auction Draft')
    expect(leagueReversalRound({ draft_reversal_round: 1 })).toBeNull()
  })
})

import { buildDraftGroups } from '@/lib/league-settings-hub/hubModel'
import { hubText } from '@/lib/league-settings-hub/hubI18n'

describe('League Setup › Draft Type with a reversal round', () => {
  const typeRow = (draftType: string, snap: Record<string, unknown>) =>
    buildDraftGroups({ settings: { draftType }, settingsSnapshot: snap }).flatMap((g) => g.rows).find((r) => r.key === 'type')!
  it('a 7RR league reads "Snake · 7RR" (and in Spanish)', () => {
    expect(typeRow('snake', { draft_reversal_round: 7 }).value).toBe('Snake · 7RR')
    expect(typeRow('3rd_reversal', { draft_reversal_round: 7 }).value).toBe('Snake · 7RR')
    expect(hubText('es', 'Snake · 7RR')).toBe('Serpiente · 7RR')
  })
  it('3RR and plain types read as before', () => {
    expect(typeRow('3rd_reversal', { draft_reversal_round: 3 }).value).toBe('3rd Round Reversal')
    expect(typeRow('snake', {}).value).toBe('Snake')
    expect(typeRow('linear', { draft_reversal_round: 7 }).value).toBe('Linear')
  })
})
