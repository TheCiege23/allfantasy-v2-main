import { describe, expect, it, vi } from 'vitest'
import { activityCalendar } from '@/lib/core-app/commissioner/activityCalendar'
import { countBindingPoll, readParityDecision, replayMedianRule, setParityDecision } from '@/lib/core-app/commissioner/parityWorkflow'
import { findTransactionPatterns, matchWaiverHandoffs, type IntegrityTransfer } from '@/lib/integrity/transactionPatterns'
import { changedPlayerRole, readFormatStories } from '@/lib/storyline-studio/specialtyStories'
import { buildWeeklyHooks } from '@/lib/storyline-studio/hookEngine'
import type { StoryData } from '@/lib/storyline-studio/types'

const now = new Date('2026-12-07T14:00:00Z')
const DAY = 86_400_000

describe('commissioner parity', () => {
  it('replays real scores against every team and measures the impact of a median result', () => {
    const games = [1, 2, 3].flatMap((week) => [
      { week, homeRosterId: 'A', awayRosterId: 'B', homeScore: 100, awayScore: 90 },
      { week, homeRosterId: 'C', awayRosterId: 'D', homeScore: 80, awayScore: 70 },
    ])
    expect(replayMedianRule(games)).toEqual({ weeks: 3, teams: 4, headGap: 33.3, medianGap: 8.3 })
    expect(replayMedianRule(games.slice(0, 4))).toBeNull()
  })

  it('requires a majority and quorum, discards duplicate and ineligible votes, and leaves ties unchanged', () => {
    const poll = (yes: unknown[], no: unknown[]) => ({ poll: { options: [
      { id: 'approve', votes: yes }, { id: 'keep', votes: no },
    ] } })
    expect(countBindingPoll(poll(['a', 'a', 'stranger'], []), ['a', 'b', 'c', 'd'])).toEqual({ yes: 1, no: 0, minimum: 2, passed: false })
    expect(countBindingPoll(poll(['a', 'b'], ['c']), ['a', 'b', 'c', 'd'])).toMatchObject({ passed: true })
    expect(countBindingPoll(poll(['a', 'b'], ['b', 'c']), ['a', 'b', 'c', 'd'])).toMatchObject({ yes: 1, no: 1, passed: false })
  })

  it('keeps a declined recommendation season-scoped and preserves league settings', () => {
    const entry = { id: 'release-2027', evidenceSeason: 2026, targetSeason: 2027, state: 'declined', actorUserId: 'commissioner' } as const
    const stored = setParityDecision({ commissionerAutomation: true }, entry)
    expect(stored.commissionerAutomation).toBe(true)
    expect(readParityDecision(stored)).toEqual(entry)
    expect(readParityDecision(setParityDecision({}, { ...entry, state: 'poll' }))).toBeNull()
  })
})

describe('manager activity calendar', () => {
  it('counts distinct days and ISO Monday weeks, groups dates by month, and excludes future events', () => {
    const dates = ['2026-11-30T18:00:00Z', '2026-11-30T21:00:00Z', '2026-12-01T13:00:00Z', '2026-12-07T12:00:00Z', '2026-12-08T12:00:00Z'].map((v) => new Date(v))
    expect(activityCalendar(dates, now, true)).toEqual({
      last: '2026-12-07', activeDays: ['2026-12-07', '2026-12-01', '2026-11-30'],
      activeWeeks: ['2026-12-07', '2026-11-30'], months: { '2026-12': ['2026-12-07', '2026-12-01'], '2026-11': ['2026-11-30'] },
      daysSinceLast: 0, inactivityExpected: true,
    })
    expect(activityCalendar([], now, false)).toMatchObject({ last: null, daysSinceLast: null, inactivityExpected: false })
  })
})

describe('transaction patterns', () => {
  const move = (id: string, player: string, at: number, from = 'A', to = 'B'): IntegrityTransfer => ({ id, player, at, from, to, kind: 'trade' })
  it('requires separate recent transactions with genuinely concentrated transfers', () => {
    const t = now.getTime()
    const events = [move('t1', '1', t - DAY), move('t2', '2', t - DAY), move('t3', '3', t - DAY)]
    expect(findTransactionPatterns(events, t - 30 * DAY, t)).toEqual([expect.objectContaining({ kind: 'directional_trades', from: 'A', to: 'B' })])
    expect(findTransactionPatterns(events.map((e) => ({ ...e, id: 'same' })), t - 30 * DAY, t)).toEqual([])
    expect(findTransactionPatterns([...events, move('t4', '4', t - DAY, 'B', 'A'), move('t5', '5', t - DAY, 'B', 'A')], t - 30 * DAY, t)).toEqual([])
  })
  it('pairs a recorded release with only the next timely waiver claim and skips normal one-offs', () => {
    const t = now.getTime()
    const events = matchWaiverHandoffs([
      { id: 'd1', kind: 'drop', roster: 'A', player: '1', at: t - DAY },
      { id: 'a1', kind: 'claim', roster: 'B', player: '1', at: t - 600 },
      { id: 'later', kind: 'claim', roster: 'C', player: '1', at: t - 100 },
      { id: 'd2', kind: 'drop', roster: 'A', player: '2', at: t - DAY },
      { id: 'a2', kind: 'claim', roster: 'B', player: '2', at: t - 500 },
    ], DAY)
    expect(events.map((event) => event.id)).toEqual(['a1', 'a2'])
    expect(findTransactionPatterns(events.slice(0, 1), t - 30 * DAY, t)).toEqual([])
    expect(findTransactionPatterns(events, t - 30 * DAY, t)).toEqual([expect.objectContaining({ kind: 'waiver_handoffs' })])
  })
})

describe('verified real-world and specialty stories', () => {
  const data: StoryData = {
    leagueId: 'league', sport: 'NFL', season: 2026, week: 12,
    window: { phase: 'weekly', format: 'elimination', bestBall: false, since: now.getTime() - 7 * DAY, now: now.getTime() },
    teams: new Map([['owner:1', { key: 'owner:1', name: 'Hawks' }]]),
    matchups: [], fixtures: [], playoffs: [], playerWeeks: [], draftPicks: [], standings: [], playerNames: new Map(),
    sources: { fixtures: 'schedule', standings: 'records', playoffs: 'rounds', playerWeeks: 'scores', draftPicks: 'draft' },
  }
  it('keeps only meaningful status changes supported by the feed', () => {
    expect(changedPlayerRole('BACKUP', 'Starting')).toBe('starter')
    expect(changedPlayerRole('inactive', 'OUT')).toBeNull()
    expect(changedPlayerRole(null, 'starting')).toBeNull()
    expect(changedPlayerRole('out', 'questionable')).toBeNull()
  })
  it('uses roster ownership and public Survivor events for the matching league pair', async () => {
    const statusRow = { id: 'starter', externalId: 'p1', playerName: 'Taylor Player',
      previousStatus: 'benched', newStatus: 'starting', source: 'Sports Feed', detectedAt: now }
    const findMany = vi.fn(async () => [{
      id: 'exile', action: 'player_eliminated', targetUserId: '1', createdAt: now, week: 12, data: { outcome: 'exile_island' },
    }])
    const db = { playerStatusEvent: { findMany: vi.fn(async () => [statusRow]) },
      survivorExileLeague: { findFirst: vi.fn(async () => ({ mainLeagueId: 'survivor-main' })) },
      survivorAuditEntry: { findMany } }
    const names = new Map<string, string>()
    const events = await readFormatStories(db as never, data, new Map([['p1', new Set(['owner:1'])]]), names)
    const { league } = buildWeeklyHooks({ ...data, playerNames: names, events })
    expect(league.map((story) => story.text)).toEqual([
      'Hawks was sent to Exile Island.', 'Sports Feed lists Taylor Player as a starter. Hawks has Taylor Player on its roster.',
    ])
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ leagueId: 'survivor-main', isVisibleToPublic: true }) }))
  })
})
