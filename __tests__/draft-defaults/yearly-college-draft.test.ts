/**
 * When a rookie draft opens the year's devy or college draft, and what kind of draft it opens
 * (lib/draft-defaults/yearlyCollegeDraft.ts). The whole path on a real database, from the first season to the third:
 * __tests__/devy/yearly-devy-draft-db.test.ts.
 */
import type { DraftSession, Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ prisma: { } }))
import { openYearlyCollegeDraftInTransaction, readYearlyCollegeDraftOpened } from '@/lib/draft-defaults/yearlyCollegeDraft'
import { yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'
import { clearCollegeRightsNobodyHolds, notHeldInLeague } from '@/lib/devy/heldCollegePlayers'
import { ROOKIE_DRAFT_CALENDAR_SETTINGS_KEY } from '@/lib/dynasty-core/rookieDraftCalendar'

type Row = Record<string, any>
const NOW = new Date('2027-06-01T12:00:00Z')
const order = ['a', 'b', 'c'].map((rosterId, i) => ({ slot: i + 1, rosterId, displayName: rosterId }))
const rookie = { id: 'D2', draftModeLabel: 'rookie', slotOrder: order, teamCount: 3, sportType: 'NFL', timerSeconds: 90, timerRules: null, aiAutoPick: false, cpuAutoPick: true } as unknown as DraftSession

let league: Row
let seasons: Row[]
let drafts: Row[]
let devy: Row | null
let c2c: Row | null
let created: Row[]
let updates: Row

/** The rows the opener reads and writes. */
const tx = () => ({
  league: { findUnique: async () => league, update: async ({ data }: Row) => { updates.league = data } },
  redraftSeason: { findMany: async () => seasons },
  devyLeagueConfig: { findUnique: async () => devy },
  c2CLeagueConfig: { findUnique: async () => c2c },
  draftSession: { findMany: async () => drafts, create: async ({ data }: Row) => { created.push(data); return { id: 'D3' } } },
  leagueSettings: { updateMany: async ({ data }: Row) => { updates.settings = data } },
}) as unknown as Prisma.TransactionClient
const open = (completed: DraftSession = rookie) => openYearlyCollegeDraftInTransaction(tx(), 'L', completed, NOW)

beforeEach(() => {
  league = { sport: 'NFL', platform: 'manual', leagueType: 'devy', leagueVariant: null, settings: {}, lifecycleState: 'drafting', lifecycleMetadata: { kept: 1 } }
  seasons = [{ id: 's2', season: 2027, status: 'setup' }, { id: 's1', season: 2026, status: 'complete' }]
  drafts = [{ draftModeLabel: 'college', devyConfig: { enabled: true, devyRounds: [1, 2] }, c2cConfig: null }]
  devy = { devyDraftRounds: 4, devyDraftType: 'linear' }
  c2c = { collegeDraftRounds: 6, collegeDraftType: 'linear', mergedRookieCollegeDraft: false }
  created = []
  updates = {}
})

describe('which rookie draft opens one', () => {
  it('a Devy league from its second season on: the league\'s rounds, every one college-only', async () => {
    expect(await open()).toBe('D3')
    expect(created).toMatchObject([{ status: 'pre_draft', draftModeLabel: 'college', draftType: 'linear', rounds: 4, teamCount: 3, slotOrder: order, timerSeconds: 90, devyConfig: { enabled: true, annualSeason: 2027, devyRounds: [1, 2, 3, 4] } }])
    expect(created[0]).not.toHaveProperty('c2cConfig')
    expect(yearlyCollegeDraftSeason(created[0])).toBe(2027)
    expect(updates.league).toMatchObject({ lifecycleState: 'pre_draft', lifecycleMetadata: { kept: 1, lastTransitionFrom: 'drafting' } })
    expect(readYearlyCollegeDraftOpened(updates.league.lifecycleMetadata)).toEqual({ seasonId: 's2', season: 2027, sessionId: 'D3', format: 'devy', rounds: 4 })
  })

  it('a C2C league, by either of its two markers', async () => {
    for (const marks of [{ leagueType: 'c2c' }, { leagueType: 'dynasty', leagueVariant: 'merged_devy_c2c' }]) {
      Object.assign(league, marks)
      expect(await open()).toBe('D3')
      expect(created.at(-1)).toMatchObject({ rounds: 6, c2cConfig: { enabled: true, annualSeason: 2027, collegeRounds: [1, 2, 3, 4, 5, 6] } })
    }
  })

  it.each<[string, () => void]>([
    ['a dynasty league', () => { league.leagueType = 'dynasty' }],
    ['an imported league', () => { league.platform = 'sleeper' }],
    ['a college-sport league', () => { league.sport = 'NCAAF' }],
    ['a first season', () => { seasons = [seasons[0]!] }],
    ['a season already under way', () => { seasons[0]!.status = 'active' }],
    ['no yearly rounds', () => { devy!.devyDraftRounds = 0 }],
    ['one already opened this year', () => { drafts.push({ draftModeLabel: 'college', devyConfig: { enabled: true, annualSeason: 2027 }, c2cConfig: null }) }],
    ['a combined C2C draft', () => { league.leagueType = 'c2c'; c2c!.mergedRookieCollegeDraft = true }],
  ])('not for %s', async (_name, change) => {
    change()
    expect(await open()).toBeNull()
    expect(created).toEqual([])
    expect(updates).toEqual({})
  })

  it('only a rookie draft opens it, and last year\'s does not count', async () => {
    for (const draftModeLabel of ['startup_pro', 'college', 'supplemental', null]) expect(await open({ ...rookie, draftModeLabel } as DraftSession)).toBeNull()
    drafts.push({ draftModeLabel: 'college', devyConfig: { enabled: true, annualSeason: 2026 }, c2cConfig: null })
    expect(await open()).toBe('D3')
  })
})

describe('the draft it opens', () => {
  it('snake when the league chose snake; an auction setting runs in the rookie order', async () => {
    devy!.devyDraftType = 'snake'
    await open()
    devy!.devyDraftType = 'auction'
    await open()
    expect(created.map((d) => d.draftType)).toEqual(['snake', 'linear'])
  })

  it('clears the rookie draft\'s date, or sets its own when drafts start by themselves', async () => {
    await open()
    expect(updates.settings).toEqual({ draftDateUtc: null })
    league.settings = { [ROOKIE_DRAFT_CALENDAR_SETTINGS_KEY]: { autoOpen: true, autoStartDays: 7 } }
    await open()
    expect(updates.settings).toMatchObject({ autostart: true })
    expect(updates.settings.draftDateUtc.getTime()).toBeGreaterThan(NOW.getTime())
    expect(readYearlyCollegeDraftOpened(updates.league.lifecycleMetadata)?.startsAt).toBe(updates.settings.draftDateUtc.toISOString())
  })
})

describe('who can be picked: nobody a team holds', () => {
  const rosters = [
    { playerData: { players: ['pro-1', 'c-1'], draftPicks: [{ playerId: 'c-9' }], lineup_sections: { bench: [{ id: 'pro-1' }], devy: [{ id: 'c-1' }, { id: '4431' }] } } },
    { playerData: { players: ['4567', 'c-2'], lineup_sections: { bench: ['c-2'], taxi: [{ id: 'c-3' }] } } },
  ]
  const db = (rights: Row[] = []) => {
    const log: Row = { deleted: null, events: [] }
    return {
      log,
      tx: {
        roster: { findMany: async () => rosters },
        devyPlayer: { findUnique: async ({ where }: Row) => ({ id: where.id, cfbdId: where.id === 'by-number' ? '4431' : where.id === 'same-as-a-pro' ? '4567' : null }) },
        devyRights: { findMany: async () => rights, deleteMany: async ({ where }: Row) => { log.deleted = where.id.in } },
        devyLifecycleEvent: { create: async ({ data }: Row) => { log.events.push(data); return data } },
      } as unknown as Prisma.TransactionClient,
    }
  }

  it('reads every spot, and a college number only from the college spots', async () => {
    const where = await notHeldInLeague(db().tx, 'L') as { AND: [{ id: { notIn: string[] } }, { OR: [Row, { cfbdId: { notIn: string[] } }] }] }
    expect(where.AND[0].id.notIn).toEqual(expect.arrayContaining(['c-1', 'c-2', 'c-3']))
    expect(where.AND[0].id.notIn, 'an undone pick').not.toContain('c-9')
    expect(where.AND[1].OR[0]).toEqual({ cfbdId: null })
    expect(where.AND[1].OR[1].cfbdId.notIn).toContain('4431')
    expect(where.AND[1].OR[1].cfbdId.notIn, 'a pro whose id is the same number').not.toContain('4567')
  })

  it('a held prospect cannot be drafted', async () => {
    for (const id of ['c-1', 'c-2', 'c-3', 'by-number']) {
      await expect(clearCollegeRightsNobodyHolds(db().tx, 'L', id), id).rejects.toMatchObject({ message: 'College player already has rights in this league.', status: 409 })
    }
  })

  it('a dropped one can, and the right his old team kept is cleared', async () => {
    const { tx: t, log } = db([{ id: 'R1', rosterId: 'a' }])
    await clearCollegeRightsNobodyHolds(t, 'L', 'same-as-a-pro')
    expect(log.deleted).toEqual(['R1'])
    expect(log.events).toMatchObject([{ leagueId: 'L', eventType: 'rights_expired', rosterId: 'a', devyPlayerId: 'same-as-a-pro' }])
  })

  it('a free one with no rights changes nothing', async () => {
    const { tx: t, log } = db()
    await clearCollegeRightsNobodyHolds(t, 'L', 'c-9')
    expect(log).toEqual({ deleted: null, events: [] })
  })
})
