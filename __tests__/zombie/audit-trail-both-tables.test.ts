import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  zombieAuditEntry: { findMany: vi.fn(), create: vi.fn() },
  zombieAuditLog: { findMany: vi.fn() },
  zombieLeagueTeam: { findMany: vi.fn() },
  roster: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { getFullAuditTrail } from '@/lib/zombie/auditService'
import { auditLogToPanelRow, mergeAuditRows, type AuditNames, type AuditPanelRow } from '@/lib/zombie/auditLogRows'

const at = (m: number) => new Date(Date.UTC(2026, 9, 1, 12, m))
const names: AuditNames = {
  byRosterId: new Map([['r1', 'Brain Trust'], ['r2', 'Dead Weight']]),
  byTeamId: new Map([['t1', 'Brain Trust'], ['t2', 'Dead Weight']]),
  byUserId: new Map([['u1', 'Brain Trust'], ['u2', 'Dead Weight']]),
}
const entry = (over: Partial<AuditPanelRow>): AuditPanelRow => ({
  id: 'e1', source: 'entry', category: 'commissioner_override', action: 'LEAGUE_PAUSED', description: 'Paused',
  actorUserId: null, actorRole: 'commissioner', targetUserId: null, targetStatus: null, previousState: null, newState: null,
  amount: null, week: null, isPublic: false, isVisibleToAffectedUser: true, createdAt: at(0), ...over,
})

describe('a zombie_audit_logs row in the commissioner log', () => {
  it('names the teams instead of showing ids', () => {
    const revive = auditLogToPanelRow({ id: 'l1', eventType: 'revive', createdAt: at(1),
      metadata: { policy: 'beta_2025', rosterId: 'r1', week: 6, itemIds: ['s1', 's2'] } }, names)
    expect(revive).toMatchObject({ id: 'log:l1', category: 'revive', week: 6, isPublic: false,
      description: 'Brain Trust used 2 serums and is human again.' })

    const trade = auditLogToPanelRow({ id: 'l2', eventType: 'item_trade', createdAt: at(2),
      metadata: { week: 4, items: [{ id: 'i', fromTeamId: 't1', toTeamId: 't2', itemType: 'weapon_knife' }] } }, names)
    expect(trade.category).toBe('weapon_transfer')
    expect(trade.description).toBe('Item trade: knife from Brain Trust to Dead Weight.')
  })

  it('says who made a bash decision, and when the deadline made it', () => {
    const opened = auditLogToPanelRow({ id: 'l3', eventType: 'combat_decision_created', createdAt: at(3),
      metadata: { kind: 'survivor_bash', week: 5, winnerId: 'u1', loserId: 'u2', winnerRosterId: 'r1', loserRosterId: 'r2' } }, names)
    expect(opened).toMatchObject({ category: 'bashing', actorUserId: 'u1', targetUserId: 'u2',
      description: 'Brain Trust bashed Dead Weight and may spare or infect them.' })

    const chose = auditLogToPanelRow({ id: 'l4', eventType: 'combat_decision', createdAt: at(4),
      metadata: { week: 5, decision: 'infect', actor: 'u1', defaulted: false } }, names)
    expect(chose.description).toBe('Brain Trust infected the losing team.')

    const timedOut = auditLogToPanelRow({ id: 'l5', eventType: 'combat_decision', createdAt: at(5),
      metadata: { week: 5, decision: 'spare', actor: null, defaulted: true } }, names)
    expect(timedOut.description).toBe('Nobody answered, so the rule spared the losing team at the deadline.')

    const maul = auditLogToPanelRow({ id: 'l5b', eventType: 'combat_decision_created', createdAt: at(5),
      metadata: { kind: 'whisperer_maul', winnerRosterId: 'r2', loserRosterId: 'r1', deadlineAt: null } }, names)
    expect(maul.category).toBe('mauling')
  })

  it('marks commissioner actions and keeps their reason', () => {
    const row = auditLogToPanelRow({ id: 'l6', eventType: 'commissioner_status_override', createdAt: at(6),
      metadata: { targetUserId: 'u2', newStatus: 'Survivor', reason: 'Stat fix from Monday night' } }, names)
    expect(row).toMatchObject({ category: 'commissioner_override', actorRole: 'commissioner', targetUserId: 'u2',
      targetStatus: 'Survivor', description: 'Commissioner set Dead Weight to Survivor: Stat fix from Monday night.' })
  })

  it('covers the Whisperer offer, corrections and owner changes', () => {
    const row = (eventType: string, metadata: Record<string, unknown>) =>
      auditLogToPanelRow({ id: eventType, eventType, metadata, createdAt: at(7) }, names).description
    expect(row('whisperer_offer_response', { userId: 'u1', decision: 'decline' })).toBe('Brain Trust declined the Whisperer offer.')
    expect(row('whisperer_offer_expired', { userId: 'u2' })).toBe('The Whisperer offer to Dead Weight ran out of time and moved to the next manager.')
    expect(row('stat_correction_applied', { fromWeek: 3, throughWeek: 5, automatic: false, reason: 'NFL fix' })).toBe('Stat correction applied to weeks 3–5: NFL fix.')
    expect(row('owner_replacement', { action: 'assigned', rosterId: 'r2', startWeek: 10, reason: 'Left the league' })).toBe('Dead Weight has a new owner from week 10: Left the league.')
    expect(row('infection', { survivorRosterId: 'r2', infectedByRosterId: 'r1', week: 2 })).toBe('Dead Weight was infected by Brain Trust.')
  })

  it('falls back to readable words for an event it does not know', () => {
    const row = auditLogToPanelRow({ id: 'x', eventType: 'something_new', metadata: null, createdAt: at(8) }, names)
    expect(row.description).toBe('Something new.')
    expect(row.newState).toBeNull()
  })
})

describe('merging the two tables', () => {
  it('lists both, newest first', () => {
    const merged = mergeAuditRows(
      [entry({ id: 'e-old', createdAt: at(0) }), entry({ id: 'e-new', createdAt: at(9) })],
      [{ id: 'mid', eventType: 'revive', metadata: { rosterId: 'r1' }, createdAt: at(5) }],
      names,
    )
    expect(merged.map(r => r.id)).toEqual(['e-new', 'log:mid', 'e-old'])
  })

  it('shows a 2025 ambush once, though it is written to both tables', () => {
    const merged = mergeAuditRows(
      [entry({ id: 'amb', category: 'ambush_use', newState: { actionId: 'ambush:1', pairings: [] }, createdAt: at(4) })],
      [
        { id: 'dup', eventType: 'ambush_use', metadata: { actionId: 'ambush:1' }, createdAt: at(4) },
        { id: 'older-engine', eventType: 'ambush_use', metadata: { actionId: 'chimmy:7' }, createdAt: at(3) },
      ],
      names,
    )
    expect(merged.map(r => r.id)).toEqual(['amb', 'log:older-engine'])
  })
})

describe('getFullAuditTrail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.zombieAuditEntry.findMany.mockResolvedValue([{
      id: 'e1', zombieLeagueId: 'z1', universeId: null, week: 3, category: 'ambush_use', action: 'AMBUSH_SCHEDULE_REWRITE',
      actorUserId: 'u1', actorRole: 'whisperer', targetUserId: null, targetStatus: null, previousState: null,
      newState: { actionId: 'a1' }, amount: null, description: 'Whisperer rewrote Week 3', isVisibleToCommissioner: true,
      isVisibleToAffectedUser: false, isPublic: false, isRevealablePostSeason: true, cannotBeOverridden: true, createdAt: at(1),
    }])
    db.zombieAuditLog.findMany.mockResolvedValue([
      { id: 'l1', eventType: 'revive', metadata: { rosterId: 'r1', itemIds: ['a', 'b'], week: 6 }, createdAt: at(6) },
      { id: 'l2', eventType: 'ambush_use', metadata: { actionId: 'a1' }, createdAt: at(1) },
    ])
    db.zombieLeagueTeam.findMany.mockResolvedValue([{ id: 't1', rosterId: 'r1', fantasyTeamName: 'Brain Trust', displayName: null }])
    db.roster.findMany.mockResolvedValue([{ id: 'r1', platformUserId: 'u1' }])
  })

  it('reads the second table for this league, and leaves universe-wide rows out', async () => {
    const rows = await getFullAuditTrail({ id: 'z1', leagueId: 'L1' })
    expect(rows.map(r => [r.id, r.description])).toEqual([
      ['log:l1', 'Brain Trust used 2 serums and is human again.'],
      ['e1', 'Whisperer rewrote Week 3'],
    ])
    const where = db.zombieAuditLog.findMany.mock.calls[0][0].where
    expect(where.OR[0]).toEqual({ zombieLeagueId: 'z1' })
    expect(where.OR[1].zombieLeagueId).toBeNull()
    expect(where.OR[1].leagueId).toBe('L1')
    expect(where.OR[1].eventType.in).toContain('infection')
    expect(where.OR[1].eventType.in).not.toContain('UNIVERSE_MOVEMENT_RECORDED')
  })
})
