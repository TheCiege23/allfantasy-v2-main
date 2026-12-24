/**
 * The league page's finished trades (`lib/trades/finishedTradeRows.ts`).
 *
 * Until 2026-12-23 the page asked the panel for the league's graded history and never drew it, so a trade from an
 * earlier season could not be found on the league page. Pinned here: a history row in the panel's row shape, one row
 * for each trade when both lists hold it, and whose trade a finished row reads as.
 */
import { describe, expect, it } from 'vitest'
import type { LeagueTradeHistoryItem } from '@/components/league/types'
import { finishedRowFromHistory, mergeFinishedTrades, type GradedHistoryRow } from '@/lib/trades/finishedTradeRows'
import { sentenceOfTrade } from '@/lib/trades/tradeSides'

const player = (id: string, label: string) => ({ id, label, sublabel: 'WR · DAL', headshotUrl: null })
const pick = { id: 'pick:0:2024 Round 1', label: '2024 Round 1', sublabel: 'Drafted Rome Odunze', headshotUrl: null, gradedAs: 'Rome Odunze' }

/** A trade from 2023 as the graded history sends it: side A gave a 2024 first and got CeeDee Lamb. */
const historyRow = (o: Partial<GradedHistoryRow> = {}): GradedHistoryRow => ({
  id: 'sleeper:991',
  impactRef: { kind: 'archive', transactionId: 'league-2023:991' },
  direction: 'complete', status: 'completed_on_sleeper',
  partnerName: 'Ana ↔ Ben', sideAName: 'Ana', sideBName: 'Ben', sideAYou: true, sideBYou: false,
  sideALabel: 'Ana received', sideBLabel: 'Ben received',
  sent: [pick], received: [player('4034', 'CeeDee Lamb')],
  timestamp: '2023-10-03T15:00:00.000Z',
  leagueGrade: null, leagueGradeSide: 'viewer',
  currentGrade: null, currentValueGiven: null, currentValueReceived: null, realizedGrade: null, realizedNote: null,
  dealGrades: { teams: [] },
  ...o,
} as GradedHistoryRow)

const liveRow = (id: string, timestamp: string): LeagueTradeHistoryItem => ({
  id, direction: 'outgoing', partnerName: 'Ben', timestamp, sent: [], received: [], status: 'completed_on_sleeper',
})

describe('a graded-history row, in the panel’s row shape', () => {
  it('reads as the reader’s own trade when the reader is its first team', () => {
    const row = finishedRowFromHistory(historyRow())
    expect(row).toMatchObject({
      id: 'sleeper:991', direction: 'complete', status: 'completed_on_sleeper', viewerIsParticipant: true,
      partnerName: 'Ben', proposerName: 'Ana', receiverName: 'Ben',
      impactRef: { kind: 'archive', transactionId: 'league-2023:991' },
      timestamp: '2023-10-03T15:00:00.000Z',
    })
    // `sent` is what the first team gave up, `received` what it got.
    expect(row.sent.map((a) => a.label)).toEqual(['2024 Round 1'])
    expect(row.received.map((a) => a.label)).toEqual(['CeeDee Lamb'])
  })

  it('draws a player with a face or initials and a pick as text, and keeps who the pick became', () => {
    const row = finishedRowFromHistory(historyRow())
    expect(row.received[0]).toMatchObject({ playerId: '4034', sublabel: 'WR · DAL', accent: 'teal' })
    expect(row.sent[0]).toMatchObject({ sublabel: 'Drafted Rome Odunze', drafted: 'Rome Odunze', accent: 'blue' })
    expect(row.sent[0]).not.toHaveProperty('playerId')
  })

  it('names its two teams `you` and `them`, the ids its letters are filed under', () => {
    const { teams } = sentenceOfTrade(finishedRowFromHistory(historyRow()), { you: 'You', otherTeam: 'the other team' })
    expect(teams).toEqual([{ id: 'you', name: 'Ana', isViewer: true }, { id: 'them', name: 'Ben' }])
  })

  it('reads as a league trade when the reader is in neither team, with no look-back of their own', () => {
    const row = finishedRowFromHistory(historyRow({ sideAYou: false, impactRef: undefined }))
    expect(row.viewerIsParticipant).toBe(false)
    expect(row.impactRef).toBeUndefined()
    expect(row.participantSides?.some((s) => s.isViewer)).toBe(false)
  })
})

describe('this season’s finished trades plus the league’s graded history', () => {
  it('adds the trades this season’s list cannot reach, newest first', () => {
    const out = mergeFinishedTrades([liveRow('sleeper:1200', '2026-11-20T12:00:00.000Z')], [historyRow()])
    expect(out.map((t) => t.id)).toEqual(['sleeper:1200', 'sleeper:991'])
  })

  it('keeps one row for a trade both lists hold, and it is this season’s', () => {
    const live = liveRow('sleeper:991', '2026-10-03T15:00:00.000Z')
    const out = mergeFinishedTrades([live], [historyRow({ timestamp: '2026-10-03T15:00:00.000Z' })])
    expect(out).toEqual([live])
  })

  it('matches an earlier season’s trade whichever way its id is written', () => {
    // The graded history keys a row by the transaction alone; a saved platform row may carry its league too.
    const out = mergeFinishedTrades([liveRow('sleeper:league-2023:991', '2023-10-03T15:00:00.000Z')], [historyRow()])
    expect(out).toHaveLength(1)
  })

  it('is this season’s list alone when there is no history, or it could not be read', () => {
    const live = [liveRow('a', '2026-11-01T00:00:00.000Z'), liveRow('b', '2026-11-05T00:00:00.000Z')]
    expect(mergeFinishedTrades(live, null).map((t) => t.id)).toEqual(['b', 'a'])
    expect(mergeFinishedTrades(live, []).map((t) => t.id)).toEqual(['b', 'a'])
  })

  it('does not treat an AllFantasy trade id as a platform one', () => {
    const out = mergeFinishedTrades([liveRow('cm4x9trade991', '2026-11-01T00:00:00.000Z')], [historyRow()])
    expect(out).toHaveLength(2)
  })
})

describe('whose trade a finished platform row is', () => {
  const saved: LeagueTradeHistoryItem = { id: 'espn:tx1', direction: 'complete', partnerName: 'Gridiron Gang', timestamp: '', sent: [], received: [], status: 'completed_on_espn' }

  it('is the reader’s when the row says the reader is in it', () => {
    const { teams } = sentenceOfTrade({ ...saved, viewerIsParticipant: true }, { you: 'You', otherTeam: 'the other team' })
    expect(teams).toEqual([{ id: 'you', name: 'You', isViewer: true }, { id: 'them', name: 'Gridiron Gang' }])
  })

  it('is two other teams’ when it does not', () => {
    const { teams } = sentenceOfTrade({ ...saved, proposerName: 'Ana', receiverName: 'Ben' }, { you: 'You', otherTeam: 'the other team' })
    expect(teams.map((t) => [t.name, t.isViewer])).toEqual([['Ana', undefined], ['Ben', undefined]])
  })
})
