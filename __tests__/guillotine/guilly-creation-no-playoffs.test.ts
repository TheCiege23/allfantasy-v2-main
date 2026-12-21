/**
 * A NEW Guilly league has no playoffs, in its settings as well as its columns: the last team standing wins.
 *
 * The league columns were already empty, but creation left the default bracket every format starts from (6 teams,
 * 3 rounds) in `settings`, in all seven sports (found by the season simulation, season-sim-db.test.ts). Through the
 * real validate + create transaction. A redraft league is the control: its bracket must survive.
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ prisma: { league: { findUnique: vi.fn(), create: vi.fn() } } }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))

import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { getFallbackLeagueCreateOptionsCatalog, getAllowedScoringPresetsFromCatalog } from '@/lib/league-creation/options-catalog'

type Obj = Record<string, any>

function buildTx() {
  let n = 0
  const ok = (id: string) => vi.fn().mockResolvedValue({ id })
  return {
    userProfile: { findUnique: vi.fn().mockResolvedValue({ displayName: 'C', xpLevel: 1, legacyCareerLevel: null }) },
    appUser: { findUnique: vi.fn().mockResolvedValue({ username: 'c', email: 'c@test.local' }) },
    league: { findFirst: vi.fn().mockResolvedValue(null), create: ok('league-1'), update: ok('league-1') },
    leagueSettings: { create: ok('ls') },
    leagueWaiverSettings: { create: ok('lws') },
    scoringSettingsSnapshot: { create: ok('ss') },
    guillotineLeagueConfig: { upsert: ok('g') },
    idpLeagueConfig: { upsert: ok('i') },
    dynastyLeagueConfig: { upsert: ok('d') },
    devyLeagueConfig: { upsert: ok('dv') },
    c2CLeagueConfig: { upsert: ok('c') },
    redraftLeagueExtendedSettings: { create: ok('e') },
    redraftLeagueDraftProfile: { create: ok('dp') },
    redraftLeagueHomepageState: { create: ok('h') },
    redraftLeagueSportIntegration: { create: ok('si') },
    redraftLeagueChatRoom: { create: ok('chat') },
    bestBallContest: { create: ok('bbc') },
    roster: { create: vi.fn().mockImplementation(async (args?: Obj) => ({ id: `roster-${++n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` })) },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') },
    leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') },
    leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) },
    findLeagueListing: { upsert: ok('fl') },
  }
}

async function created(concept: string, sport: string): Promise<{ settings: Obj; data: Obj }> {
  const presets = getAllowedScoringPresetsFromCatalog(getFallbackLeagueCreateOptionsCatalog(), concept as never, sport as never) as unknown as Array<string | { id: string }>
  const scoringPreset = typeof presets[0] === 'string' ? presets[0] : presets[0]?.id
  const validated = validateCreatePayload({
    teamCount: 12, draftType: 'snake', leagueName: 'Chop Night', concept, sport, scoringPreset,
    ...(sport === 'SOCCER' ? { soccerPipeline: 'mls' } : {}),
  } as never)
  if (!validated.ok) throw new Error(`${concept} ${sport} refused: ${JSON.stringify(validated)}`)
  const tx = buildTx()
  await createCanonicalLeagueInTransaction(tx as any, 'u1', validated.data as any, runPresetEngine({ ...(validated.data as any), commissionerId: 'u1' }))
  const data = tx.league.create.mock.calls[0][0].data as Obj
  return { settings: data.settings as Obj, data }
}

describe('a new Guilly league has no playoff bracket', () => {
  it.each(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])('%s', async (sport) => {
    const { settings, data } = await created('guillotine', sport)
    expect(settings.playoff_team_count).toBe(0)
    expect(settings.playoffSettings.playoffTeams).toBe(0)
    expect(settings.playoffSettings.playoff_team_count).toBe(0)
    expect(settings.playoffSettings.playoffStartWeek ?? null).toBeNull()
    expect(settings.playoffSettings.playoff_start_week ?? null).toBeNull()
    if (settings.playoff_structure) expect(settings.playoff_structure.playoff_team_count).toBe(0)
    // The columns, which were already empty, stay that way.
    expect(data.playoffTeams ?? null).toBeNull()
    expect(data.playoffStartWeek ?? null).toBeNull()
  })

  it('control: a redraft league keeps its bracket', async () => {
    const { settings } = await created('redraft', 'NFL')
    expect(Number(settings.playoffSettings.playoffTeams ?? settings.playoffSettings.playoff_team_count)).toBeGreaterThan(0)
  })
})
