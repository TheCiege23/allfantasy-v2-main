import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { seasonStage } from '@/lib/commissioner/weeklyChecklistService'

/**
 * Where an AllFantasy league is in its year (2026-12-05) — the one test behind both the Commissioner Hub's score and the
 * My Leagues health chip, so the two cannot disagree. "Before its first season" is told apart from "between seasons",
 * so a league that has never drafted is not told to get ready for "next" season.
 */
const row = (season: number, status: string | null, currentWeek: number) => ({ season, status, currentWeek })

describe('seasonStage', () => {
  it('in season: the latest season is running and has reached week 1', () => {
    expect(seasonStage([row(2026, 'active', 3)])).toBe('in_season')
    expect(seasonStage([row(2025, 'complete', 17), row(2026, 'in_season', 1)])).toBe('in_season')
    expect(seasonStage([row(2026, 'PLAYOFFS', 15)])).toBe('in_season')
  })

  it('before its first season: no season yet, or only one that has not started', () => {
    expect(seasonStage([])).toBe('before_first_season')
    expect(seasonStage([row(2026, 'pre_draft', 0)])).toBe('before_first_season')
    expect(seasonStage([row(2026, 'setup', 0)])).toBe('before_first_season')
    // Marked active by the draft, but week 1 has not been played.
    expect(seasonStage([row(2026, 'active', 0)])).toBe('before_first_season')
  })

  it('between seasons: a season has been played and the latest is not running', () => {
    expect(seasonStage([row(2025, 'complete', 17)])).toBe('between_seasons')
    expect(seasonStage([row(2025, 'final', 0)])).toBe('between_seasons')
    expect(seasonStage([row(2025, 'completed', 17), row(2026, 'pre_draft', 0)])).toBe('between_seasons')
  })

  it('the latest season decides, whatever order the rows come in', () => {
    expect(seasonStage([row(2026, 'active', 4), row(2025, 'complete', 17)])).toBe('in_season')
    expect(seasonStage([row(2026, 'scheduled', 0), row(2025, 'active', 9)])).toBe('between_seasons')
  })
})
