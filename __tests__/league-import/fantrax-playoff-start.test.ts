import { describe, expect, it } from 'vitest'
import { fantraxPlayoffStart } from '@/lib/league-import/fantrax/importFantraxLeague'

/** Football leagues used to import with no playoff week at all; only daily sports kept it. */
describe('fantraxPlayoffStart', () => {
  it('keeps the period the league says its playoffs start in', () => {
    const playoffs = { used: true, firstPlayoffPeriod: 15, numPlayoffTeams: 4 }
    expect(fantraxPlayoffStart({ playoffs })).toEqual({ playoffs, firstPlayoffPeriod: 15 })
  })

  it('stores no period for a league without playoffs, or one Fantrax did not describe', () => {
    expect(fantraxPlayoffStart({ playoffs: { used: false, firstPlayoffPeriod: 15 } })).toEqual({ playoffs: { used: false, firstPlayoffPeriod: 15 } })
    expect(fantraxPlayoffStart({ playoffs: { used: true, firstPlayoffPeriod: 0 } })).toEqual({ playoffs: { used: true, firstPlayoffPeriod: 0 } })
    expect(fantraxPlayoffStart({ playoffs: null })).toEqual({ playoffs: null })
  })
})
