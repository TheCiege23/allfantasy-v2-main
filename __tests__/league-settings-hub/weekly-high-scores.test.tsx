/**
 * Record Book, "Weekly high scores": a weekly score, never a season total.
 *
 * The list used to prefer the record-book engine's `highest_score` rows whenever the engine had run.
 * Those are `SeasonResult.pointsFor`, a team's points for a whole season (lib/record-book-engine/
 * RecordDetector.ts), so a league that had finished a season read "1650.40" under "Weekly high scores"
 * with a season and no week. The list now reads the league's final weekly results only.
 *
 * Two layers: the pure choice (recordBookModel.weeklyHighScores), and the page container with fetch
 * stubbed, where the engine DOES have rows and they must not appear or even be requested.
 */
import React from 'react'
import { cleanup, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'
import { weeklyHighScores } from '@/lib/league-settings-hub/recordBookModel'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

describe('weeklyHighScores (the choice)', () => {
  const teamRows = [
    { rank: 1, teamName: 'Ghost Protocol', season: 2025, week: 7, points: 182.35 },
    { rank: 2, teamName: 'Blitz Brigade', season: 2026, week: 2, points: 171.5 },
  ]

  it('is loading until the read answers, and failed when it could not be read', () => {
    expect(weeklyHighScores(undefined)).toEqual({ rows: undefined, seasons: null })
    expect(weeklyHighScores(null)).toEqual({ rows: null, seasons: null })
  })

  it('shows each final weekly result with its season, its week and two decimals', () => {
    expect(weeklyHighScores({ teamRows, teamSeasons: [2026, 2025] })).toEqual({
      rows: [
        { rank: 1, holder: 'Ghost Protocol', season: 2025, week: 7, value: '182.35' },
        { rank: 2, holder: 'Blitz Brigade', season: 2026, week: 2, value: '171.50' },
      ],
      seasons: [2026, 2025],
    })
  })

  it('is an empty list, with no seasons note, when no week is final yet', () => {
    expect(weeklyHighScores({ teamRows: [], teamSeasons: [2026] })).toEqual({ rows: [], seasons: null })
    expect(weeklyHighScores({})).toEqual({ rows: [], seasons: null })
  })

  it('leaves out a row that names no week: a number with no week is not a weekly score', () => {
    const out = weeklyHighScores({
      teamRows: [
        { rank: 1, teamName: 'Season Total FC', season: 2025, week: 0, points: 1650.4 },
        { rank: 2, teamName: 'Ghost Protocol', season: 2025, week: 7, points: 182.35 },
      ],
      teamSeasons: [2025],
    })
    expect(out.rows).toEqual([{ rank: 1, holder: 'Ghost Protocol', season: 2025, week: 7, value: '182.35' }])
  })
})

describe('the Record Book page (container, fetch stubbed)', () => {
  type Call = { url: string; method: string }
  let calls: Call[] = []
  /** What the weekly-results read answers; null = that endpoint is down. */
  let weekly: Record<string, unknown> | null = null

  // The engine HAS run for this league: two finished seasons, each season's points leader.
  const ENGINE_RECORDS = {
    leagueId: 'L1',
    records: [
      { holderId: 'u1', value: 1650.4, season: 2025, rank: 1 },
      { holderId: 'u2', value: 1588.12, season: 2024, rank: 2 },
    ],
  }

  beforeEach(() => {
    calls = []
    weekly = {
      seasons: [],
      rows: [],
      teamSeasons: [2026, 2025],
      teamRows: [
        { rank: 1, teamName: 'Ghost Protocol', season: 2025, week: 7, points: 182.35 },
        { rank: 2, teamName: 'Blitz Brigade', season: 2026, week: 2, points: 171.5 },
      ],
    }
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ url, method })
      const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (url.startsWith('/api/league/settings?')) {
        return ok({ canEdit: false, settingsSnapshot: {}, league: { id: 'L1', name: 'Kingdom North', sport: 'NFL', season: 2026, teamCount: 12 }, settings: {} })
      }
      if (url.includes('/record-book')) return ok(ENGINE_RECORDS)
      if (url.includes('/player-high-scores')) return weekly ? ok(weekly) : new Response('{}', { status: 500 })
      return new Response('{}', { status: 404 })
    }))
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const league = { id: 'L1', name: 'Kingdom North', avatarUrl: null, logoUrl: null, platform: 'allfantasy', sport: 'NFL', season: 2026, leagueSize: 12, leagueType: 'redraft', leagueVariant: null, isDynasty: false, bestBallMode: false, guillotineMode: false, settings: {} }
  const inline = { canInline: () => false, render: () => null }
  const open = () => render(<LeagueSettingsHub league={league as never} userId="u1" isHeadCommissioner={false} initialTab="record" onOpenEditor={() => {}} inlineEditor={inline} />)
  /** The "All-Time High Scores" card, by its own id: it is a fold in one layout and an open card in the other. */
  const highs = () => {
    const card = document.getElementById('af-lsh-highs')
    if (!card) throw new Error('the All-Time High Scores card is not on the page yet')
    return within(card)
  }

  it('lists weekly results with their week, and none of the engine’s season totals', async () => {
    open()
    await waitFor(() => expect(highs().getByText('182.35')).toBeTruthy())
    expect(highs().getByText('171.50')).toBeTruthy()
    expect(highs().getByText('Ghost Protocol')).toBeTruthy()
    // "2025 Wk 7": the week is what makes it a weekly score.
    expect(highs().getByText((text) => text.replace(/ /g, ' ') === '2025 Wk 7')).toBeTruthy()
    expect(highs().queryByText('1650.40')).toBeNull()
    expect(highs().queryByText('1588.12')).toBeNull()
    expect(highs().queryByText('Former manager')).toBeNull()
  })

  it('does not ask the record-book engine for scores at all', async () => {
    open()
    await waitFor(() => expect(calls.some((c) => c.url.includes('/player-high-scores'))).toBe(true))
    await waitFor(() => expect(highs().getByText('182.35')).toBeTruthy())
    expect(calls.filter((c) => c.url.includes('/record-book'))).toEqual([])
  })

  it('says no week is final yet, instead of showing season totals, when there are no weekly results', async () => {
    weekly = { seasons: [], rows: [], teamSeasons: [], teamRows: [] }
    open()
    await waitFor(() => expect(highs().getByText('High scores are recorded after each completed week.')).toBeTruthy())
    expect(highs().queryByText('1650.40')).toBeNull()
  })

  it('shows the same note, not season totals, when the weekly-results read fails', async () => {
    weekly = null
    open()
    await waitFor(() => expect(highs().getByText('High scores are recorded after each completed week.')).toBeTruthy())
    expect(highs().queryByText('1650.40')).toBeNull()
    expect(highs().queryByText('1588.12')).toBeNull()
  })
})
