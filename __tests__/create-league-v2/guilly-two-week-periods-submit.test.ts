/**
 * The create wizard's "Two-week elimination periods" box (Guilly, any sport since 2026-11-25) reaches the server as
 * `conceptSetup.guillotinePeriodWeeks: 2`; every other league's body is unchanged.
 */
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { resolveValidScoringPresetIdForSelection } from '@/lib/create-league-v2/rules-engine'

async function submitted(state: CreateLeagueV2State) {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
    return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
  }))
  try {
    await submitCreateLeagueV2(state)
  } finally {
    vi.unstubAllGlobals()
  }
  expect(bodies).toHaveLength(1) // the submit reached the server; an empty body proves nothing
  return (bodies[0]?.conceptSetup ?? {}) as Record<string, unknown>
}

const base = (patch: Partial<CreateLeagueV2State>): CreateLeagueV2State => {
  const sport = patch.sport ?? 'MLB'
  const leagueType = patch.leagueType ?? 'guillotine'
  return {
    ...DEFAULT_V2_STATE,
    sport,
    teamCount: 10,
    name: 'Two-week Guilly',
    draftType: 'snake',
    draftScheduleLater: true,
    scoringPresetId: resolveValidScoringPresetIdForSelection('', { leagueType, sport, idpSelected: false }),
    leagueType,
    ...patch,
  }
}

describe('two-week periods in the create payload', () => {
  it('an MLB Guilly league with the box ticked sends it', async () => {
    expect((await submitted(base({ guillotineTwoWeekPeriods: true }))).guillotinePeriodWeeks).toBe(2)
  })

  it('an NBA or NFL Guilly league with the box ticked sends it too (owner, 2026-11-25)', async () => {
    expect((await submitted(base({ sport: 'NBA', guillotineTwoWeekPeriods: true }))).guillotinePeriodWeeks).toBe(2)
    expect((await submitted(base({ sport: 'NFL', guillotineTwoWeekPeriods: true }))).guillotinePeriodWeeks).toBe(2)
  })

  it('unticked, or another format, sends nothing', async () => {
    expect(await submitted(base({ sport: 'NBA', guillotineTwoWeekPeriods: false }))).not.toHaveProperty('guillotinePeriodWeeks')
    expect(await submitted(base({ leagueType: 'redraft', guillotineTwoWeekPeriods: true }))).not.toHaveProperty('guillotinePeriodWeeks')
  })

  it('MLB defaults to two weeks (lib/guillotine/sportCreationDefaults.ts): untouched sends 2, unticked sends the opt-out 1', async () => {
    expect((await submitted(base({}))).guillotinePeriodWeeks).toBe(2)
    expect((await submitted(base({ guillotineTwoWeekPeriods: false }))).guillotinePeriodWeeks).toBe(1)
  })
})

describe('one to four weeks (owner, 2026-12-02: "C. yes")', () => {
  it('🛑 a three- or four-week period reaches the server', async () => {
    expect((await submitted(base({ guillotinePeriodWeeks: 3 }))).guillotinePeriodWeeks).toBe(3)
    expect((await submitted(base({ sport: 'NFL', guillotinePeriodWeeks: 4 }))).guillotinePeriodWeeks).toBe(4)
  })

  it('one week sends nothing outside MLB, whatever the old box says', async () => {
    expect(await submitted(base({ sport: 'NFL', guillotinePeriodWeeks: 1, guillotineTwoWeekPeriods: true }))).not.toHaveProperty('guillotinePeriodWeeks')
  })

  it('MLB starts on two weeks, so one week there is sent as the explicit opt-out (lib/guillotine/sportCreationDefaults.ts)', async () => {
    expect((await submitted(base({ guillotinePeriodWeeks: 1 }))).guillotinePeriodWeeks).toBe(1)
  })
})
