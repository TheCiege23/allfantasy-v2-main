import { describe, expect, it } from 'vitest'
import { buildManagerRecord } from '@/lib/competitive-edge/managerRecord'
import { buildMockManagerHistory, matchMockHistoryProfiles, mockHistoryForManager, mockHistoryScore, randomizeMockOpponents } from '@/lib/mock-draft/historyProfile'
import { hasFeatureAccessForPlans } from '@/lib/subscription/feature-access'

const unavailable = { available: false as const, reason: 'History has not been imported.' }
const record = (seasons: number[]) => buildManagerRecord({
  manager: { name: 'A manager', teamExternalId: '3', ownerId: 'current-owner' },
  viewerOwnerId: null,
  drafts: {
    available: true,
    data: {
      picks: [
        ...seasons.flatMap((season) => [1, 2, 3].map((round) => ({ season, round, position: 'WR', ownerSleeperId: 'current-owner' }))),
        { season: 2020, round: 1, position: 'QB', ownerSleeperId: 'former-owner' },
      ],
      unattributedSeasons: [2021],
    },
  },
  waivers: unavailable,
  trades: unavailable,
})

describe('league mock with manager history', () => {
  it('nudges close early picks using the confirmed owner’s record and keeps source gaps', () => {
    const profile = buildMockManagerHistory(record([2022, 2023, 2024, 2025]))
    expect(profile).toMatchObject({ drafts: 4, picks: 12, firstRoundPosition: 'WR', earlyPosition: 'WR' })
    expect(profile.gaps.join(' ')).toContain('2021')
    expect(mockHistoryScore(profile, 'WR', 1, true)).toBe(9)
    expect(mockHistoryScore(profile, 'WR', 3, true)).toBe(6)
    expect(mockHistoryScore(profile, 'WR', 10, true)).toBe(0)
    expect(mockHistoryScore(profile, 'QB', 1, true)).toBe(0)
  })

  it('does not give a draft bonus based on a single covered year', () => {
    const profile = buildMockManagerHistory(record([2024]))
    expect(profile).toMatchObject({ drafts: 1, firstRoundPosition: null, earlyPosition: null })
    expect(mockHistoryScore(profile, 'WR', 1, true)).toBe(0)
  })

  it('attaches to the current manager and never to an orphan or ambiguous identity', () => {
    const records = [record([2024, 2025])]
    const teams = [{ externalId: '3', platformUserId: 'current-owner' }]
    const profiles = matchMockHistoryProfiles(records, teams)
    expect(mockHistoryForManager(profiles, { managerId: 'current-owner', isOrphan: false })?.firstRoundPosition).toBe('WR')
    expect(mockHistoryForManager(profiles, { managerId: 'former-owner', isOrphan: false })).toBeUndefined()
    expect(mockHistoryForManager(profiles, { managerId: 'current-owner', isOrphan: true })).toBeUndefined()
    expect(mockHistoryForManager(profiles, { managerId: '__proto__', isOrphan: false })).toBeUndefined()
    expect(matchMockHistoryProfiles(records, [...teams, { externalId: '5', platformUserId: 'current-owner' }])).toEqual({})
  })

  it('matches the AF Pro and AF Supreme draft entitlement', () => {
    for (const plan of ['pro', 'supreme'] as const) expect(hasFeatureAccessForPlans([plan], 'active', 'pro_draft_ai')).toBe(true)
    for (const plan of ['commissioner', 'war_room'] as const) expect(hasFeatureAccessForPlans([plan], 'active', 'pro_draft_ai')).toBe(false)
    expect(hasFeatureAccessForPlans([], 'none', 'pro_draft_ai')).toBe(false)
    expect(hasFeatureAccessForPlans(['pro'], 'expired', 'pro_draft_ai')).toBe(false)
  })
  it('shuffles the opponents and preserves the user-selected practice slot', () => {
    const teams = [{ slot: 1, managerId: 'a' }, { slot: 2, managerId: 'me' }, { slot: 3, managerId: 'b' }]
    expect(randomizeMockOpponents(teams, 2, () => 0)).toEqual([
      { slot: 1, managerId: 'b' }, { slot: 2, managerId: 'me' }, { slot: 3, managerId: 'a' },
    ])
    expect(teams[0]?.managerId).toBe('a')
  })

  it('uses verified native draft history and describes the team-level waiver limit', () => {
    const verified = { ...record([2023, 2024]), trades: { available: true as const, data: {
      facts: [{ key: 'trade.acquired.RB', text: 'An inherited trade' }],
      coverage: { sufficient: true, stale: false },
    } as Extract<ReturnType<typeof record>['trades'], { available: true }>['data'] } }
    const profile = buildMockManagerHistory(verified, true)
    expect(profile).toMatchObject({ drafts: 2, picks: 6, earlyPosition: 'WR', firstRoundPosition: 'WR', acquiredPosition: null })
    expect(profile.facts).not.toContain('An inherited trade')
    expect(profile.gaps.join(' ')).toContain('2021')
    expect(profile.gaps.join(' ')).toMatch(/waiver records reflect the team/)
  })

})
