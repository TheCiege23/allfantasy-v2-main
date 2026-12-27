// @vitest-environment node
/**
 * triggerTribalOpen sends the lowest-scoring tribe that is not safe. The score sync's pick is
 * safe, a tribe that won immunity in a challenge stays home, and both council openers (legacy and
 * verified) receive the same tribe the necklace award treated as headed to council.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  db: {
    survivorGameState: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    league: { findUnique: vi.fn() },
    survivorLeagueConfig: { findUnique: vi.fn() },
    survivorTribe: { findMany: vi.fn() },
    survivorPlayer: { findMany: vi.fn() },
    survivorWeeklyScore: { findMany: vi.fn() },
    survivorTribalCouncil: { findFirst: vi.fn(), findMany: vi.fn() },
    survivorAuditEntry: { findMany: vi.fn() },
  },
  legacyOpen: vi.fn(),
  verifiedOpen: vi.fn(),
  reminders: vi.fn(),
  effects: vi.fn(),
  surprise: vi.fn(),
  movedUp: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: m.db }))
vi.mock('@/lib/survivor/votingEngine', () => ({ openTribalCouncil: m.legacyOpen, lockVoting: vi.fn() }))
vi.mock('@/lib/survivor/survivorCouncilService', () => ({ openTribalCouncil: m.verifiedOpen, closeVoteWindow: vi.fn() }))
vi.mock('@/lib/survivor/notificationEngine', () => ({ scheduleTribalReminders: m.reminders }))
vi.mock('@/lib/survivor/survivorMovedUpCouncil', () => ({ announceMovedUpCouncil: m.movedUp }))
vi.mock('@/lib/survivor/SurvivorEffectEngine', () => ({ getWeeklyEffectState: m.effects }))
vi.mock('@/lib/survivor/survivorSurpriseTribes', () => ({ getActiveSurpriseTribeWeek: m.surprise }))
vi.mock('@/lib/survivor/survivorNbaWeeklyScoring', () => ({ scoreNbaSurvivorAllGamesRoster: vi.fn(), scoreNbaSurvivorOneGameRoster: vi.fn() }))
vi.mock('@/lib/survivor/SurvivorSitOutEngine', () => ({ applySurvivorSitOutToScoring: vi.fn() }))

import { triggerTribalOpen } from '@/lib/survivor/gameStateMachine'
import { buildSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { planWeekGamesOver } from '@/lib/survivor/survivorPlanCalendar'

const configRow = {
  id: 'cfg', leagueId: 'L1', mode: 'redraft', tribeCount: 4, tribeSize: 4, tribeFormation: 'random', mergeTrigger: 'week', mergeWeek: 10,
  mergePlayerCount: null, juryStartAfterMerge: 1, exileReturnEnabled: false, exileReturnTokens: 4, idolCount: 2, idolPowerPool: null,
  tribeShuffleEnabled: false, tribeShuffleConsecutiveLosses: null, tribeShuffleImbalanceThreshold: null, voteDeadlineDayOfWeek: null,
  voteDeadlineTimeUtc: null, selfVoteDisallowed: true, tribalCouncilDayOfWeek: null, tribalCouncilTimeUtc: null, minigameFrequency: 'none',
  seasonThemeLabel: null, engineSpecV2: null, challengesSystemRun: true, regularSeasonEndWeek: null, faqSeededAt: null,
}
const noEffects = () => ({ immuneTribeIds: new Set<string>(), protectedRosterIds: new Set<string>(), frozenWaiverRosterIds: new Set<string>(), scoreBoostByRoster: new Map<string, number>() })

function arrange(settings: Record<string, unknown>, game: Record<string, unknown> = {}) {
  m.db.survivorGameState.findUnique.mockResolvedValue({ leagueId: 'L1', phase: 'pre_merge', currentWeek: 6, immuneTribeId: 'vela', mergeTriggeredAt: null, ...game })
  m.db.league.findUnique.mockResolvedValue({ id: 'L1', sport: 'NBA', leagueVariant: 'survivor', survivorPhase: 'pre_merge', settings })
  m.db.survivorLeagueConfig.findUnique.mockResolvedValue(configRow)
  m.db.survivorTribe.findMany.mockResolvedValue(['vela', 'kora', 'lumo', 'nami'].map(id => ({ id })))
  m.db.survivorPlayer.findMany.mockResolvedValue([{ userId: 'u1' }])
  m.db.survivorWeeklyScore.findMany.mockResolvedValue([
    { tribeId: 'vela', finalScore: 300, countedTowardTribeTotal: true },
    { tribeId: 'kora', finalScore: 200, countedTowardTribeTotal: true },
    { tribeId: 'lumo', finalScore: 50, countedTowardTribeTotal: true },
    { tribeId: 'nami', finalScore: 100, countedTowardTribeTotal: true },
  ])
  m.db.survivorTribalCouncil.findFirst.mockResolvedValue(null)
  m.db.survivorTribalCouncil.findMany.mockResolvedValue([])
  m.db.survivorAuditEntry.findMany.mockResolvedValue([])
  m.db.survivorGameState.update.mockResolvedValue({})
  m.effects.mockResolvedValue(noEffects())
  m.surprise.mockResolvedValue(null)
  m.legacyOpen.mockResolvedValue({ id: 'c-legacy' })
  m.verifiedOpen.mockResolvedValue({ ok: true, created: true, councilId: 'c-verified', status: 'voting_open', phase: 'pre_merge', week: 6, voterCount: 4 })
}

const plannedSettings = () => {
  const plan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 16, draftAt: new Date('2026-10-18T00:00:00Z'), now: new Date('2026-10-18T00:00:00Z') })
  return { plan, week: plan.eliminationWeeks[0]! }
}

describe('triggerTribalOpen', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sends the lowest-scoring tribe that is not safe (legacy opener, no season plan)', async () => {
    arrange({ tribalCouncilDay: 'Tuesday', tribalCouncilTime: '20:00' })
    await triggerTribalOpen('L1')
    expect(m.legacyOpen).toHaveBeenCalledWith('L1', 6, 'lumo', expect.any(Date))
    expect(m.verifiedOpen).not.toHaveBeenCalled()
    expect(m.db.survivorGameState.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ activeCouncilId: 'c-legacy', needsTribalLock: false }) }))
    expect(m.reminders).toHaveBeenCalledWith('L1', expect.any(Date))
  })

  it('a tribe that won immunity in a challenge stays home, so the next-lowest tribe attends', async () => {
    arrange({})
    m.effects.mockResolvedValue({ ...noEffects(), immuneTribeIds: new Set(['lumo']) })
    await triggerTribalOpen('L1')
    expect(m.effects).toHaveBeenCalledWith('L1', 6)
    expect(m.legacyOpen).toHaveBeenCalledWith('L1', 6, 'nami', expect.any(Date))
  })

  it('the score sync pick is safe even when the totals rank another tribe first', async () => {
    arrange({}, { immuneTribeId: 'lumo' })
    await triggerTribalOpen('L1')
    expect(m.legacyOpen).toHaveBeenCalledWith('L1', 6, 'nami', expect.any(Date))
  })

  it('the verified opener gets the same tribe in a planned season, from finalized counted scores', async () => {
    const { plan, week } = plannedSettings()
    arrange({ survivor_full_season_plan: plan, twoHighestTribesImmune: true, tribalCouncilDay: 'Tuesday', tribalCouncilTime: '20:00' }, { currentWeek: week, immuneTribeId: 'kora' })
    await triggerTribalOpen('L1')
    expect(m.verifiedOpen).toHaveBeenCalledWith('L1', { week, attendingTribeId: 'lumo', voteDeadlineAt: expect.any(Date) })
    expect(m.legacyOpen).not.toHaveBeenCalled()
    expect(m.db.survivorWeeklyScore.findMany.mock.calls[0][0].where).toMatchObject({ leagueId: 'L1', week, isFinalized: true, countedTowardTribeTotal: true })
    expect(m.reminders).toHaveBeenCalledWith('L1', expect.any(Date))
  })

  it('counts the vote reminders back from when ballots are due, not from the ceremony', async () => {
    const { plan, week } = plannedSettings()
    arrange({ survivor_full_season_plan: plan, tribalCouncilDay: 'Tuesday', tribalCouncilTime: '20:00', votesDueHoursBeforeCeremony: 3 }, { currentWeek: week })
    await triggerTribalOpen('L1')
    const ceremony = m.verifiedOpen.mock.calls[0]![1].voteDeadlineAt as Date
    expect(m.reminders).toHaveBeenCalledWith('L1', new Date(ceremony.getTime() - 3 * 3_600_000))

    arrange({ votesDueHoursBeforeCeremony: 3 })
    m.reminders.mockClear()
    await triggerTribalOpen('L1')
    const legacyCeremony = m.legacyOpen.mock.calls[0]![3] as Date
    expect(m.reminders).toHaveBeenCalledWith('L1', new Date(legacyCeremony.getTime() - 3 * 3_600_000))
  })

  describe('a season behind the games', () => {
    afterEach(() => { vi.useRealTimers() })
    const council = { tribalCouncilDay: 'Tuesday', tribalCouncilTime: '20:00' }
    const at = (instant: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(instant)) }

    it('votes the next day and tells the league why the day changed', async () => {
      const { plan, week } = plannedSettings()
      const over = planWeekGamesOver('NBA', 2026, week)!
      // A Thursday, three weeks after the vote's own games ended.
      at(new Date(over.getTime() + 23 * 86_400_000 + 10 * 3_600_000).toISOString())
      arrange({ survivor_full_season_plan: plan, ...council }, { currentWeek: week })
      await triggerTribalOpen('L1')
      const deadline = m.verifiedOpen.mock.calls[0]![1].voteDeadlineAt as Date
      expect(deadline.getTime() - Date.now()).toBeGreaterThanOrEqual(12 * 3_600_000)
      expect(deadline.getTime() - Date.now()).toBeLessThan(36 * 3_600_000)
      expect(m.reminders).toHaveBeenCalledWith('L1', deadline)
      expect(m.movedUp).toHaveBeenCalledWith('L1', expect.objectContaining({ councilId: 'c-verified', week, deadline }))
    })

    it('says nothing when the vote is on its usual day, or when the council was already open', async () => {
      const { plan, week } = plannedSettings()
      const over = planWeekGamesOver('NBA', 2026, week)!
      at(new Date(over.getTime() + 10 * 3_600_000).toISOString())
      arrange({ survivor_full_season_plan: plan, ...council }, { currentWeek: week })
      await triggerTribalOpen('L1')
      expect(m.verifiedOpen).toHaveBeenCalledTimes(1)
      expect(m.movedUp).not.toHaveBeenCalled()

      at(new Date(over.getTime() + 23 * 86_400_000 + 10 * 3_600_000).toISOString())
      m.verifiedOpen.mockResolvedValue({ ok: true, created: false, councilId: 'c-verified', status: 'voting_open', phase: 'pre_merge', week, voterCount: 4 })
      await triggerTribalOpen('L1')
      expect(m.verifiedOpen).toHaveBeenCalledTimes(2)
      expect(m.movedUp).not.toHaveBeenCalled()
    })
  })

  it('a surprise two-tribe week after the merge sends the lower temporary tribe, scoped to that tribe', async () => {
    const { plan, week } = plannedSettings()
    arrange({ survivor_full_season_plan: plan, postMergeSurpriseTribeWeeks: 2 }, { currentWeek: week, phase: 'post_merge', mergeTriggeredAt: new Date('2026-12-01T00:00:00Z'), immuneTribeId: null })
    m.surprise.mockResolvedValue({ week, tribeIds: ['ember', 'tide'], benchedUserId: 'u9' })
    m.db.survivorWeeklyScore.findMany.mockResolvedValue([
      { tribeId: 'ember', finalScore: 150, countedTowardTribeTotal: true },
      { tribeId: 'tide', finalScore: 90, countedTowardTribeTotal: true },
      { tribeId: 'merged', finalScore: 500, countedTowardTribeTotal: true },
    ])
    await triggerTribalOpen('L1')
    expect(m.verifiedOpen).toHaveBeenCalledWith('L1', { week, attendingTribeId: 'tide', voteDeadlineAt: expect.any(Date), scope: 'surprise' })
  })

  it('does not open a second council in a planned elimination week', async () => {
    const { plan, week } = plannedSettings()
    arrange({ survivor_full_season_plan: plan }, { currentWeek: week })
    m.db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'lumo' }])
    await triggerTribalOpen('L1')
    expect(m.verifiedOpen).not.toHaveBeenCalled()
    expect(m.legacyOpen).not.toHaveBeenCalled()
  })

  // A double-elimination week: the plan lists the week twice.
  const doubleWeekSettings = () => {
    // A 24-player NBA cast drafted in January has fewer periods than votes, so some weeks hold two.
    const plan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 24, draftAt: new Date('2027-01-10T00:00:00Z'), now: new Date('2027-01-10T00:00:00Z') })
    const week = plan.eliminationWeeks.find((w, i) => plan.eliminationWeeks[i + 1] === w)!
    expect(week).toBeDefined()
    return { plan, week }
  }

  it('waits for the first council of a double week to send someone home before opening the second', async () => {
    const { plan, week } = doubleWeekSettings()
    arrange({ survivor_full_season_plan: plan }, { currentWeek: week, immuneTribeId: 'vela' })
    m.db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'lumo' }])
    await triggerTribalOpen('L1')
    expect(m.verifiedOpen).not.toHaveBeenCalled()
    expect(m.legacyOpen).not.toHaveBeenCalled()
  })

  it('sends the second council of a double week to the next-lowest tribe that has not attended', async () => {
    const { plan, week } = doubleWeekSettings()
    arrange({ survivor_full_season_plan: plan }, { currentWeek: week, immuneTribeId: 'vela' })
    m.db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'lumo' }])
    m.db.survivorAuditEntry.findMany.mockResolvedValue([{ action: 'player_eliminated' }])
    await triggerTribalOpen('L1')
    // lumo (50) went first; vela is immune; nami (100) is next-lowest.
    expect(m.verifiedOpen).toHaveBeenCalledWith('L1', expect.objectContaining({ week, attendingTribeId: 'nami' }))
  })

  it('never opens a third council in a double week', async () => {
    const { plan, week } = doubleWeekSettings()
    arrange({ survivor_full_season_plan: plan }, { currentWeek: week })
    m.db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'lumo' }, { attendingTribeId: 'nami' }])
    m.db.survivorAuditEntry.findMany.mockResolvedValue([{ action: 'player_eliminated' }, { action: 'player_eliminated' }])
    await triggerTribalOpen('L1')
    expect(m.verifiedOpen).not.toHaveBeenCalled()
    expect(m.legacyOpen).not.toHaveBeenCalled()
  })
})
