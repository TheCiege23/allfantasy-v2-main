import { describe, expect, it } from 'vitest'
import { decidedParityIds, setParityDecision, type ParityDecision } from '@/lib/core-app/commissioner/parityWorkflow'
import { DEFAULT_WORKBOOK_LAYOUT, parseWorkbookLayout } from '@/lib/core-app/commissioner/connectedWorkspace'
import { workbookRange, workbookRows } from '@/lib/core-app/commissioner/roadToGloryWorkbook'
import { comparePositionScores, normalizeReplayPosition } from '@/lib/core-app/commissioner/positionReplay'
import { verifiedYahooTrade } from '@/lib/integrity/completedYahooTrades'
import { buildIntegrityCoverage } from '@/lib/integrity/coverage'
import { storyPressure } from '@/lib/storyline-studio/storyPressure'
import type { StoryData } from '@/lib/storyline-studio/types'

describe('Commissioner Hub release hardening', () => {
  it('keeps each proposal decision instead of declining the entire season', () => {
    const decline: ParityDecision = { id: 'first', evidenceSeason: 2025, targetSeason: 2027, actorUserId: 'owner', state: 'declined' }
    const before = setParityDecision({}, decline)
    expect(decidedParityIds(before).has('second')).toBe(false)
    expect([...decidedParityIds(setParityDecision(before, { ...decline, id: 'second', state: 'applied' }))]).toEqual(['first', 'second'])
  })

  it('maps an existing workbook tab and still excludes other leagues', () => {
    const layout = parseWorkbookLayout({ tab: "Road's table", firstRow: 5, columns: 'D, B, C' })!
    expect(workbookRange(layout)).toBe("'Road''s table'!A5:D204")
    expect(workbookRange(DEFAULT_WORKBOOK_LAYOUT)).toBe("'Commissioner Hub'!A2:D201")
    expect(workbookRows([['ignore', 'Seed', 1, 'team1'], ['ignore', 'Budget', '$25', 'team2']], new Set(['team1']), layout.columns))
      .toEqual([{ leagueId: 'team1', title: 'Seed', value: '1', updated: null }])
    expect(parseWorkbookLayout({ tab: 'Leagues', firstRow: 1, columns: 'AAA' })).toBeNull()
    const imported = parseWorkbookLayout({ tab: 'Standings', firstRow: 4, columns: 'MEG', rowCount: 600, sourcePlatform: 'fantrax' })!
    expect(workbookRange(imported)).toBe("'Standings'!A4:M603")
    const row = (team: string, rank: number, external: string) => ['', '', '', '', team, '', rank, '', '', '', '', '', external]
    const values = Array.from({ length: 64 }, (_, index) => row('First ' + index, index + 1, 'first-external'))
    values.push(row('Second team', 1, 'second-external'), row('Unlinked', 1, 'other-external'))
    const mapped = workbookRows(values, new Set(['first', 'second']), imported.columns,
      new Map([['first-external', 'first'], ['second-external', 'second']]))
    expect(mapped.at(-1)).toMatchObject({ leagueId: 'second', title: 'Second team', value: '1' })
    expect(mapped.some((entry) => entry.title === 'Unlinked')).toBe(false)
  })

  it('shows recorded teams gaining and losing rank in position scenarios', () => {
    const games = new Map([['1:a', 45], ['1:b', 46], ['1:c', 55]])
    const totals = new Map([['1:a', new Map([['WR', 30]])], ['1:b', new Map([['WR', 5]])], ['1:c', new Map([['WR', 0]])]])
    const result = comparePositionScores([1], totals, 'WR', new Map(), 'elimination', [], games)
    expect(result.possibleBottomChanges).toEqual([1])
    expect(result.teams.find(({ id }) => id === 'a')).toMatchObject({ before: 3, after: 2, points: 3 })
    expect(normalizeReplayPosition('PG/SG')).toBeNull()
    expect(normalizeReplayPosition(' gk ')).toBe('GK')
  })

  it('requires both sides of verified completed Yahoo trades and excludes ambiguous rows', () => {
    const row = (playerId: string, rosterId: string, direction: string, status = 'successful') => ({
      playerId, rosterId, createdAt: new Date('2026-06-05T10:00:00Z'), payload: { status, direction, teamKeys: ['1', '2'] },
    })
    const valid = [row('a', '1', 'drop'), row('a', '2', 'add'), row('b', '2', 'drop'), row('b', '1', 'add')]
    expect(verifiedYahooTrade(valid)?.assets).toHaveLength(2)
    expect(verifiedYahooTrade(valid.slice(0, 3))).toBeNull()
    expect(verifiedYahooTrade([...valid, row('a', '3', 'add')])).toBeNull()
    expect(verifiedYahooTrade([...valid, row('a', '2', 'add', 'pending')])).toBeNull()
    const named = valid.map((fact) => ({ ...fact, payload: { ...fact.payload, playerMetadata: fact.playerId === 'a'
      ? { name: 'Christian Watson', position: 'WR', team: 'GB' } : { name: 'Caleb Williams', position: 'QB', team: 'CHI' } } }))
    expect(verifiedYahooTrade(named)?.playerMetadata.get('a')).toEqual({ name: 'Christian Watson', position: 'WR', team: 'GB' })
    named[1].payload.playerMetadata.team = 'BUF'
    expect(verifiedYahooTrade(named)?.playerMetadata.has('a')).toBe(false)
    named[1].payload.playerMetadata.team = 'GB'
    named[1].payload.playerMetadata.name = 'Different Player'
    expect(verifiedYahooTrade(named)?.playerMetadata.has('a')).toBe(false)
  })

  it('reports ESPN NFL lineup coverage independently of full trade coverage', () => {
    const base = { settings: {}, hasNativeRedraftSeason: false, tankingEnabled: true, lastCollusionScanAt: null, lastTankingScanAt: null }
    expect(buildIntegrityCoverage({ ...base, platform: 'espn', sport: 'NFL' })).toMatchObject({
      collusion: { status: 'unsupported' }, tanking: { status: 'never_scanned' },
    })
    expect(buildIntegrityCoverage({ ...base, platform: 'yahoo', yahooValuationEnabled: false }).collusion.status).toBe('disabled')
  })

  it('finds postseason and table stakes from recorded results', () => {
    const teams = new Map(['a', 'b', 'c', 'd'].map((id) => [id, { key: id, name: id }]))
    const base: StoryData = {
      leagueId: 'one', sport: 'NBA', season: 2026, week: 12, teams, fixtures: [], draftPicks: [], playoffs: [], matchups: [], playerWeeks: [],
      playerNames: new Map(), sources: { standings: 'archived standings', fixtures: '', playoffs: '', playerWeeks: '', draftPicks: '' },
      standings: [8, 7, 6, 3].map((wins, i) => ({ team: ['a','b','c','d'][i], wins, losses: 11 - wins, ties: 0, pointsFor: 100 - i })),
      window: { phase: 'weekly', format: 'head-to-head', bestBall: false, since: 0, now: 10 },
      playoffCut: { slots: 2, starts: 15 },
    }
    expect(storyPressure(base, 'c')).toMatchObject({ kind: 'playoff', distance: 1 })
    expect(storyPressure(base, 'd')).toBeNull()
    expect(storyPressure({ ...base, window: { ...base.window!, format: 'roto' },
      table: [{ team: 'a', rank: 1, total: 50, source: 'roto standings' }, { team: 'b', rank: 2, total: 47, source: 'roto standings' }] }, 'b'))
      .toMatchObject({ kind: 'roto', distance: 3 })
  })
})
