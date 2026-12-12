// @vitest-environment node
/**
 * Pirate moves count as league activity (2026-12-12, Pirate audit item 7). Protections, claim rankings and claim
 * answers are written to redraftLeagueTransaction, not the trade or claim tables, so a Pirate league whose only
 * activity was steals and protections scored as dormant on the health meter.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tx = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  rows: [] as Array<{ leagueId: string; rosterId: string }>,
  fail: false,
}))
vi.mock('@/lib/prisma', () => {
  const none = { groupBy: async () => [] }
  return {
    prisma: {
      redraftTradeProposal: none, redraftLeagueTrade: none, afLeagueTrade: none, redraftWaiverClaim: none,
      waiverClaim: none, leagueChatMessage: none, leagueAuditLog: none, aiCommissionerAlert: none,
      decisionOsImportedActivity: { groupBy: async () => [], findMany: async () => [] },
      league: { findMany: async () => [] },
      redraftLeagueTransaction: {
        groupBy: async (args: Record<string, unknown>) => {
          tx.calls.push(args)
          if (tx.fail) throw new Error('db down')
          return tx.rows
        },
      },
    },
  }
})

import { buildCommissionerHealthSnapshot, loadCommissionerHealthCounts } from '@/lib/commissioner-hub/commissionerHubHealth'
import { computeActivityScore } from '@/lib/league-health/activityScore'
import { healthBarFacts } from '@/lib/league-health/healthMeter'

beforeEach(() => {
  tx.calls.length = 0
  tx.rows = []
  tx.fail = false
})

describe('the activity score', () => {
  const quiet = { activeManagers: 10, numTeams: 10, totalTrades: 0, totalWaiverClaims: 0, chatMessageCount: 0, lineupSubmissionRate: 1 }

  it('scores every other league exactly as before', () => {
    expect(computeActivityScore(quiet)).toBe(computeActivityScore({ ...quiet, pirateActiveTeams: null }))
    expect(computeActivityScore(quiet)).toBe(45)
  })

  it('a league whose only activity was Pirate moves no longer reads as dormant', () => {
    const allPirate = computeActivityScore({ ...quiet, pirateActiveTeams: 10 })
    const noPirate = computeActivityScore({ ...quiet, pirateActiveTeams: 0 })
    expect(allPirate).toBe(54)
    expect(noPirate).toBe(38)
    expect(computeActivityScore({ ...quiet, pirateActiveTeams: 5 })).toBe(46)
  })

  it('counts teams, not rows: more teams than the league holds cannot push it past full credit', () => {
    expect(computeActivityScore({ ...quiet, pirateActiveTeams: 40 })).toBe(computeActivityScore({ ...quiet, pirateActiveTeams: 10 }))
  })
})

describe('the counts read', () => {
  it('counts each team once, from the rows managers write themselves', async () => {
    tx.rows = [{ leagueId: 'P1', rosterId: 'r1' }, { leagueId: 'P1', rosterId: 'r2' }, { leagueId: 'P2', rosterId: 'r9' }]
    const counts = await loadCommissionerHealthCounts(['P1', 'P2', 'P3'], new Date('2026-12-05'))
    expect(counts.get('P1')?.pirateActiveTeams).toBe(2)
    expect(counts.get('P2')?.pirateActiveTeams).toBe(1)
    expect(counts.get('P3')?.pirateActiveTeams).toBe(0)
    expect(tx.calls[0]).toMatchObject({
      by: ['leagueId', 'rosterId'],
      where: { type: { in: ['pirate_manager_action', 'pirate_ranked_claim'] }, createdAt: { gte: new Date('2026-12-05') } },
    })
  })

  it('a failed read leaves the count out rather than reporting nobody', async () => {
    tx.fail = true
    const counts = (await loadCommissionerHealthCounts(['P1'], new Date())).get('P1')!
    expect(counts).not.toHaveProperty('pirateActiveTeams')
    expect(counts.tradeActivity).toBe(0)
  })
})

describe('the snapshot', () => {
  const roster = (id: string) => ({ id, platformUserId: `owner-${id}`, updatedAt: new Date(), playerData: { players: [], starters: [] } })
  const rosters = Array.from({ length: 10 }, (_, i) => roster(`r${i}`))
  const league = (extra: Record<string, unknown>) => ({
    id: 'P1', platform: 'allfantasy', leagueSize: 10, lifecycleState: 'in_season', status: 'in_season', rosters, ...extra,
  })
  const counts = (pirateActiveTeams?: number) => ({
    tradeActivity: 0, pendingTrades: 0, waiverActivity: 0, pendingWaiverClaims: 0, chatMessagesLast7Days: 0,
    commissionerActions: 0, openAiAlerts: 0, ...(pirateActiveTeams == null ? {} : { pirateActiveTeams }),
  })
  const snap = (extra: Record<string, unknown>, c: ReturnType<typeof counts>) =>
    buildCommissionerHealthSnapshot({ league: league(extra), counts: c, source: 'database' })

  it('a Pirate league in season is scored on its Pirate moves', () => {
    const busy = snap({ leagueType: 'pirate' }, counts(10))
    const idle = snap({ leagueType: 'pirate' }, counts(0))
    expect(busy.metrics.pirateActiveTeams).toBe(10)
    expect(idle.metrics.pirateActiveTeams).toBe(0)
    expect(busy.engagementScore).toBeGreaterThan(idle.engagementScore)
  })

  it('a league marked Pirate only by its variant counts too', () => {
    expect(snap({ leagueType: 'redraft', leagueVariant: 'pirate' }, counts(7)).metrics.pirateActiveTeams).toBe(7)
  })

  it('never more teams than the league has', () => {
    expect(snap({ leagueType: 'pirate' }, counts(14)).metrics.pirateActiveTeams).toBe(10)
  })

  it('every other league, an unread count, and the offseason leave the score untouched', () => {
    const plain = snap({ leagueType: 'redraft' }, counts())
    expect(snap({ leagueType: 'redraft' }, counts(10)).metrics.pirateActiveTeams).toBeNull()
    expect(snap({ leagueType: 'redraft' }, counts(10)).engagementScore).toBe(plain.engagementScore)
    const unread = snap({ leagueType: 'pirate' }, counts())
    expect(unread.metrics.pirateActiveTeams).toBeNull()
    expect(unread.engagementScore).toBe(plain.engagementScore)
    expect(snap({ leagueType: 'pirate', lifecycleState: 'offseason', status: 'offseason' }, counts(10)).metrics.pirateActiveTeams).toBeNull()
  })
})

describe('the meter says why', () => {
  const facts = (pirateActiveTeams: number | null) => healthBarFacts({
    teamCount: 10,
    metrics: { activeManagers: 10, inactiveTeams: 0, lineupSubmissionRate: 1, tradeActivity: 0, waiverActivity: 0, chatMessagesLast7Days: 0, pirateActiveTeams },
  }).activity ?? []

  it('names how many teams made a Pirate move', () => {
    expect(facts(10)).toContainEqual({ text: '10 of 10 teams made a Pirate move in the last 7 days.', tone: 'good' })
    expect(facts(8)).toContainEqual({ text: '8 of 10 teams made a Pirate move in the last 7 days.', tone: 'info' })
    expect(facts(3)).toContainEqual({ text: '3 of 10 teams made a Pirate move in the last 7 days.', tone: 'bad' })
  })

  it('says nothing about Pirate moves in any other league', () => {
    expect(facts(null).some((f) => f.text.includes('Pirate'))).toBe(false)
  })
})
