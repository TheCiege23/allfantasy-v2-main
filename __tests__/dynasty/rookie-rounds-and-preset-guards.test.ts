/**
 * Dynasty walkthrough, batch C (2026-12-02): two saves that skipped a guard the rest of the app has.
 *  - The Devy and C2C config panels write the rookie draft's round count to the dynasty config, where fewer
 *    rounds deletes every pick in the removed rounds — including one a manager traded for. The dynasty settings
 *    save refuses that (rookieRoundsReductionRefusal); these panels did not.
 *  - A dynasty sport preset wrote its taxi size and eligibility to the dynasty config only, not to the league
 *    columns the taxi checks read (lib/taxi/taxiSlotsSync.ts, taxiEligibilitySync.ts).
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  configRounds: 4 as number | null,
  traded: [] as Array<{ pickSeason: number; round: number; originalRosterId: string; currentOwnerId: string }>,
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    dynastyLeagueConfig: { findUnique: vi.fn(async () => (m.configRounds == null ? null : { rookieDraftRounds: m.configRounds })) },
    futureDraftPick: {
      findMany: vi.fn(async ({ where }: { where: { round: { gt: number } } }) => m.traded.filter((p) => p.round > where.round.gt)),
    },
  },
}))

import { variantRookieRoundsRefusal } from '@/lib/league-rules-explainer/variantConfigChange'

beforeEach(() => {
  m.configRounds = 4
  m.traded = [{ pickSeason: 2027, round: 4, originalRosterId: 'R1', currentOwnerId: 'R2' }]
})

describe('a Devy / C2C panel lowering the rookie rounds', () => {
  it('is refused while a pick in a removed round has been traded', async () => {
    expect(await variantRookieRoundsRefusal('L', { rookieDraftRounds: 3 })).toContain('1 traded pick in round 4 would disappear')
  })

  it('goes ahead for more rounds, the same rounds, no rounds sent, or no traded pick in the removed rounds', async () => {
    expect(await variantRookieRoundsRefusal('L', { rookieDraftRounds: 5 })).toBeNull()
    expect(await variantRookieRoundsRefusal('L', { rookieDraftRounds: 4 })).toBeNull()
    expect(await variantRookieRoundsRefusal('L', { taxiSize: 3 })).toBeNull()
    m.traded = [{ pickSeason: 2027, round: 4, originalRosterId: 'R1', currentOwnerId: 'R1' }]
    expect(await variantRookieRoundsRefusal('L', { rookieDraftRounds: 3 })).toBeNull()
  })

  it('both panel routes ask before they write', () => {
    for (const file of ['app/api/leagues/[leagueId]/devy/config/route.ts', 'app/api/leagues/[leagueId]/merged-devy-c2c/config/route.ts']) {
      const src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
      const ask = src.indexOf('await variantRookieRoundsRefusal(leagueId, body)')
      const write = src.search(/await upsert(Devy|C2C)Config\(/)
      expect(ask, file).toBeGreaterThan(0)
      expect(ask, file).toBeLessThan(write)
    }
  })
})

describe('a dynasty sport preset', () => {
  it('writes its taxi size and eligibility to the league columns too, for a plain dynasty league', () => {
    const src = readFileSync('lib/dynasty-core/applyDynastySportPreset.ts', 'utf8').replace(/\r\n/g, '\n')
    expect(src).toMatch(/^\s*await syncTaxiSlotsToLeague\(leagueId, taxiSlots\)\n\s*await syncTaxiEligibilityToLeague\(leagueId, preset\.taxiEligibilityYears\)/m)
  })
})
