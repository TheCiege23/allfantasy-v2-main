import { describe, expect, it } from 'vitest'
import { buildWeeklyReport, reportTsv, weeklyOverview, weeklyRecap } from '@/lib/tournament/weeklyReport'
import type { StandingsBoard } from '@/lib/tournament/standingsBoard'

describe('weekly tournament report', () => {
  const row = { displayName: 'Manager', externalRosterId: '3', unmatched: false, standing: 'in', conferenceRank: 1, wins: 2, losses: 1, ties: 0, pointsFor: 450, pointsAgainst: 415 }
  const board = { name: 'Cup', roundNumber: 1, conferences: [
    { name: 'Black', leagues: [{ name: 'League A', leagueId: 'a', rows: [row, { ...row, displayName: 'Missing', externalRosterId: '4' }] }] },
    { name: 'Gold', leagues: [{ name: 'League B', leagueId: 'b', rows: [{ ...row, displayName: '=formula\tname' }, { ...row, unmatched: true, displayName: 'Unmatched' }] }] },
  ] } as unknown as StandingsBoard
  const report = buildWeeklyReport(board, 2026, 2, [{ id: 'a', platformLeagueId: 'source-a' }, { id: 'b', platformLeagueId: 'source-b' }], [
    { leagueId: 'source-a', rosterId: '3', pointsFor: 0, updatedAt: '2026-09-19' },
    { leagueId: 'source-b', rosterId: '3', pointsFor: 170.25, updatedAt: '2026-09-19' },
  ])
  it('joins by league AND roster, ranks every conference using weekly rather than season points', () => {
    expect(report.sheets[0].rows).toHaveLength(5)
    expect(report.sheets[1].rows[1]).toEqual([1, '=formula\tname', 'League B', 'Gold', 170.25])
    expect(report.sheets[1].rows).toHaveLength(3)
    expect(report.sheets[0].rows[1][7]).toBe(0)
    expect(report.sheets[0].rows[2][7]).toBe('')
    expect(report.sheets[0].rows[4][3]).toBe('Needs team link')
    expect(report.sheets[0].rows[4][7]).toBe('')
    expect(report.sheets[2].rows[1]).toEqual(['Black', 'League A', 2, 1, 1])
  })
  it('includes every tied league high score and identifies each side of the cut', () => {
    const bubbleBoard = { ...board, conferences: [
      { ...board.conferences[0], qualifyingCount: 1, leagues: [
        { ...board.conferences[0].leagues[0], rows: [
          { ...row, displayName: 'Defender', standing: 'bubble' },
          { ...row, displayName: 'Challenger', externalRosterId: '4', conferenceRank: 2, standing: 'bubble' },
        ] },
        { ...board.conferences[0].leagues[0], name: 'No score', leagueId: 'c', rows: [row] },
      ] },
    ] } as StandingsBoard
    const result = buildWeeklyReport(bubbleBoard, 2026, 2, [{ id: 'a', platformLeagueId: 'source-a' }], [
      { leagueId: 'source-a', rosterId: '3', pointsFor: 103, updatedAt: '2026-09-19' },
      { leagueId: 'source-a', rosterId: '4', pointsFor: 103, updatedAt: '2026-09-19' },
    ])
    expect(result.sheets[0].rows[1].slice(10)).toEqual(['Inside cut · at risk', 415])
    expect(result.sheets[0].rows[2].slice(10)).toEqual(['Outside cut · can advance', 415])
    expect(result.sheets.find(sheet => sheet.name === 'Weekly group leaders')?.rows.slice(1)).toEqual([
      ['League', 'Black', 'League A', 'Challenger', 103],
      ['League', 'Black', 'League A', 'Defender', 103],
      ['Conference', 'Black', 'League A', 'Challenger', 103],
      ['Conference', 'Black', 'League A', 'Defender', 103],
    ])
    expect(weeklyRecap(result)).toContain('Defender (League A, Black) — Inside cut · at risk')
    expect(weeklyRecap(result)).toContain('Challenger (League A, Black) — Outside cut · can advance')
  })
  it('makes clipboard text safe for spreadsheet cells', () => {
    const text = reportTsv(report)
    expect(text).toContain("'=formula name")
    expect(text).not.toContain('=formula\tname')
    expect(text).toContain('not historical standings')
  })
  it('summarizes all leagues and discloses incomplete weekly results in the recap', () => {
    expect(weeklyOverview(report)).toMatchObject({ managers: 4, leagues: 2, aboveCut: 3, needsLink: 1, missingScores: 2, missingLeagues: 2 })
    const recap = weeklyRecap(report)
    expect(recap).toContain('Cup · 2026 Week 2')
    expect(recap).toContain('170.25 points')
    expect(recap).toContain('Partial results: 2 manager scores missing')
    expect(recap).toContain('not historical standings')
  })
})
