import { describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  roster: { findMany: vi.fn() },
  leagueTeam: { findMany: vi.fn() },
  waiverClaim: { groupBy: vi.fn(async () => []) },
  waiverTransaction: { groupBy: vi.fn(async () => []) },
  redraftWaiverClaim: { groupBy: vi.fn(async () => []) },
  redraftTradeProposal: { groupBy: vi.fn(async () => []) },
  afLeagueTrade: { groupBy: vi.fn(async () => []) },
  aiCommissionerAlert: { groupBy: vi.fn(async () => []) },
  integrityFlag: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/decision-os/commissioner-health/shadow', () => ({}))
vi.mock('@/lib/decision-os/core/shadow', () => ({}))
vi.mock('@/lib/decision-os/core/parity', () => ({}))
vi.mock('@/lib/decision-os/three-brain/phase4/attachSavedAnalysis', () => ({}))
vi.mock('@/lib/nfl-data-foundation/nflDataCoverage', () => ({}))
vi.mock('@/lib/decision-os/behavioral/api/real-data-provider', () => ({}))
vi.mock('@/lib/commissioner-hub/dynastyHealthReads', () => ({}))
vi.mock("@/lib/subscription/EntitlementResolver", async () => {
  const { hasFeatureAccessForPlans } = await import("@/lib/subscription/feature-access")
  return {
    EntitlementResolver: class {
      async resolveForUser(userId: string, feature: "commissioner_integrity_monitoring") {
        return { hasAccess: hasFeatureAccessForPlans(userId === "supreme" ? ["supreme"] : [], "active", feature) }
      }
    },
  }
})

const reads = vi.hoisted(() => ({ eliminated: vi.fn(), actions: vi.fn() }))
vi.mock('@/lib/guillotine/eliminatedTeams', async (load) => ({
  ...await load<typeof import('@/lib/guillotine/eliminatedTeams')>(),
  readEliminatedTeams: reads.eliminated,
}))
vi.mock('@/lib/commissioner-hub/ownerLastAction', async (load) => ({
  ...await load<typeof import('@/lib/commissioner-hub/ownerLastAction')>(),
  loadOwnerLastActions: reads.actions,
}))

import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { buildCommissionerHealthSnapshot } from '@/lib/commissioner-hub/commissionerHubHealth'
import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'
import { foldOwnerLastActions } from '@/lib/commissioner-hub/ownerLastAction'
import { resolveEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { memberActivityFromReads } from '@/lib/core-app/commissioner/activity'
import { abandonedTeamsFlag, unequalSchedulesFlag } from '@/lib/core-app/commissioner/health'
import { buildTaskCards } from '@/lib/core-app/commissioner/tasks'
import { NO_REVIEW_SIGNALS } from '@/lib/core-app/commissioner/signals'
import { readReviewSignals } from '@/lib/core-app/commissioner/signalReads'
import { hasFeatureAccessForPlans } from '@/lib/subscription/feature-access'
import { dueRecipeMessages, type RecipeFacts } from '@/lib/core-app/commissioner/recipes'

const now = new Date('2026-10-25T15:00:00Z')
const weekTwo = new Date('2026-10-04T15:00:00Z')
const earlierToday = new Date('2026-10-25T12:00:00Z')
const rosters = [
  { id: 'quiet', leagueId: 'L', platformUserId: 'u-quiet', redraftRosterId: null, playerData: { starters: [] }, updatedAt: now },
  { id: 'active', leagueId: 'L', platformUserId: 'u-active', redraftRosterId: null, playerData: { players: ['P'], starters: ['P'], lineup_sections: { starters: [{ id: 'P', position: 'QB' }], bench: [] } }, updatedAt: now },
]
const teams = [
  { id: 'team-quiet', externalId: 'quiet', platformUserId: 'u-quiet', teamName: 'Quiet team', ownerName: 'Quiet manager' },
  { id: 'team-active', externalId: 'active', platformUserId: 'u-active', teamName: 'Active team', ownerName: 'Active manager' },
]
const actions = new Map([['quiet', weekTwo], ['active', earlierToday]])
const league = { id: 'L', platform: 'allfantasy', name: 'Week 5', sport: 'NFL', status: 'in_season', leagueSize: 2, starters: ['QB'], settings: { current_week: 5 }, rosters }

function inactivityTasks(rows: Awaited<ReturnType<typeof getLeagueManagerHealth>>['rows']) {
  const members = memberActivityFromReads({ native: true, rows }, teams, now, 14)
  const flags = [abandonedTeamsFlag({
    managers: members.available ? members.data.rows : null, orphanTeams: [], totalTeams: rows.length,
    action: null, stale: null,
  })]
  return buildTaskCards({ issues: [], flags, calendar: [], workspace: [] }).cards
}

describe('Commissioner Hub format-aware activity', () => {
  it.each([
    { type: 'guillotine', chopped: ['quiet'], expected: 0 },
    { type: 'dynasty', chopped: [], expected: 1 },
  ])('handles the same week-two manager correctly in $type by week five', async ({ type, chopped, expected }) => {
    const formatLeague = { ...league, leagueType: type }
    const eliminated = resolveEliminatedTeams({ choppedRosterIds: chopped, importedProviderIds: [], teams, rosters })
    db.league.findUnique.mockResolvedValue(formatLeague)
    db.roster.findMany.mockResolvedValue(rosters)
    db.leagueTeam.findMany.mockResolvedValue(teams)
    reads.eliminated.mockResolvedValue(eliminated)
    reads.actions.mockResolvedValue(actions)

    vi.useFakeTimers()
    vi.setSystemTime(now)
    try {
      const managers = await getLeagueManagerHealth('L')
      const snapshot = buildCommissionerHealthSnapshot({
        league: formatLeague, now, eliminatedRosterIds: eliminated.rosterIds, managerActions: actions,
      })
      expect(managers.inactiveCount).toBe(expected)
      expect(snapshot.teamCount).toBe(type === 'guillotine' ? 1 : 2)
      expect(snapshot.metrics.inactiveTeams).toBe(expected)
      expect(snapshot.metrics.missedLineups).toBe(expected)
      expect(inactivityTasks(managers.rows).some((card) => card.detail.includes('Quiet team'))).toBe(expected === 1)
      expect(managers.rows.some((row) => row.rosterId === 'quiet')).toBe(type === 'dynasty')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not attribute commissioner or prior-owner saves to the current manager', () => {
    const dates = foldOwnerLastActions(rosters, {
      byActor: [
        { rosterId: 'quiet', actorUserId: 'u-quiet', at: weekTwo },
        { rosterId: 'quiet', actorUserId: 'commissioner', at: earlierToday },
        { rosterId: 'quiet', actorUserId: 'prior-owner', at: earlierToday },
      ],
      byRedraftActor: [], ownedRedraft: [],
    })
    expect(dates.get('quiet')).toEqual(weekTwo)
    expect(dates.get('active')).toBeNull()
  })

  it('keeps season-long roto out of matchup schedule checks and leaves manual lineups in scope', () => {
    const rules = commissionerActivityRules({ ...league, settings: { yahoo_settings: { scoring_type: 'roto' } } })
    const flag = unequalSchedulesFlag({ roto: rules.roto, eliminationFormat: false, games: [], rosterIds: [], teamName: String, throughWeek: 5, action: null })
    expect(rules.lineupsExpected).toBe(true)
    expect(flag).toMatchObject({ measured: false, action: null, reason: expect.stringContaining('Rotisserie') })
  })

  it('scores trades only when the native guillotine rules allow them', () => {
    const guillotine = { ...league, leagueType: 'guillotine', guillotineMode: true }
    expect(commissionerActivityRules(guillotine).tradesDisabled).toBe(true)
    expect(commissionerActivityRules({ ...guillotine, settings: { guillotineSettings: { tradesAllowed: true } } }).tradesDisabled).toBe(false)
  })

  it('omits disabled best-ball lineup and activity expectations', () => {
    const rules = commissionerActivityRules({ ...league, leagueType: 'best_ball', bestBallMode: true })
    const snapshot = buildCommissionerHealthSnapshot({ league: { ...league, leagueType: 'best_ball' }, now, managerActions: actions })
    expect(rules).toMatchObject({ lineupsExpected: false, inactivityExpected: false, tradesDisabled: true, waiversDisabled: true })
    expect(snapshot.metrics).toMatchObject({ missedLineups: 0, inactiveTeams: 0, lineupSubmissionRate: null })
  })

  it('does not post inactivity warnings in the offseason', () => {
    const rules = { inactivityWarning: true, lineupReminder: false, weeklyRecap: false, votingDeadline: false, playoffAnnouncement: false }
    const facts = { now, leagueName: 'Dynasty', sport: 'NFL', platform: 'allfantasy', season: 2026, inactiveTeams: ['Quiet team'], dataStale: false } as RecipeFacts
    expect(dueRecipeMessages(rules, { ...facts, status: 'offseason' })).toEqual([])
    expect(dueRecipeMessages(rules, { ...facts, status: 'in_season' })).toEqual([expect.objectContaining({ recipe: 'inactivityWarning' })])
  })

  it('places a high-risk trade in Needs you with a direct review action', () => {
    const queue = buildTaskCards({
      issues: [], flags: [], calendar: [], workspace: [],
      signals: {
        leagueId: 'L',
        values: {
          ...NO_REVIEW_SIGNALS,
          tradeFlags: [{ id: 'case-1', severity: 'high', summary: 'Large value gap', affectedTeamNames: ['Alpha', 'Beta'] }],
        },
      },
    })
    expect(queue.cards).toEqual([expect.objectContaining({
      severity: 'bad', title: expect.stringContaining('Alpha / Beta'), detail: 'Large value gap',
      action: expect.objectContaining({ href: '/league/L/commissioner/integrity?flag=case-1' }),
    })])
  })

  it('uses Commissioner permissions for Supreme and leaves trade flags private for the free tier', async () => {
    expect(hasFeatureAccessForPlans(["supreme"], "active", "commissioner_automation")).toBe(true)
    db.integrityFlag.findMany.mockClear().mockResolvedValue([{ leagueId: "L", id: "flag-1" }])
    const scope = [{ id: "L", native: false, status: "in_season" }]
    expect((await readReviewSignals(scope, now, "free")).byLeague.get("L")?.tradeFlags).toEqual([])
    expect(db.integrityFlag.findMany).not.toHaveBeenCalled()
    expect((await readReviewSignals(scope, now, "supreme")).byLeague.get("L")?.tradeFlags).toEqual([{ leagueId: "L", id: "flag-1" }])
    expect(db.integrityFlag.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId: { in: ["L"] }, flagType: "collusion", status: "open" },
    }))
  })
})
