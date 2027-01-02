import { describe, expect, it, vi } from 'vitest'
// The registry loads each sport with a CommonJS require vitest cannot resolve; this is the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { checkedReview, reviewedScoring } from '@/lib/league/nativeSwitchReview'
import { checkNativeReadiness } from '@/lib/league/nativeReadiness'
import { planImportedPlayerIdentity, translateImportedPlayerIds } from '@/lib/league-creation/canonical/importedIdentityPlan'

const NOW = new Date('2027-02-01T12:00:00Z')

type Opts = {
  isDynasty?: boolean
  platform?: string
  sport?: string
  status?: string | null
  lifecycleState?: string | null
  lastSyncedAt?: Date | null
  teams?: Array<Record<string, unknown>>
  rosters?: Array<Record<string, unknown>>
  identities?: Array<Record<string, unknown>>
  otherCopies?: number
  liveDraft?: boolean
  futurePicks?: Array<{ originalRosterId: string; currentOwnerId: string }>
  settings?: Record<string, unknown>
}

/** A plain Sleeper redraft layout, and scoring the commissioner already saved in AllFantasy (so it wins and is not re-checked). */
const SLEEPER_SETTINGS = {
  roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'],
  reserve_slots: 1,
  nfl_scoring_config: { presetKey: 'custom', source: 'CUSTOM', rules: {}, lastUpdatedBy: 'commish' },
}

const team = (n: number) => ({ id: `t${n}`, externalId: `seat-${n}`, platformUserId: `m${n}`, claimedByUserId: null, teamName: `Team ${n}`, ownerName: `Owner ${n}`, avatarUrl: null, isCommissioner: n === 1, isCoCommissioner: false })
const roster = (n: number, players: string[], extra: Record<string, unknown> = {}) => ({
  id: `r${n}`, platformUserId: `m${n}`, faabRemaining: null, waiverPriority: null,
  playerData: { source_provider: 'sleeper', source_team_id: `seat-${n}`, players, ...extra },
})
const identity = (id: string, name = `Name ${id}`) => ({ sleeperId: id, canonicalName: name, position: 'RB', currentTeam: 'KC' })

function db(o: Opts = {}) {
  const platform = o.platform ?? 'sleeper'
  const sport = o.sport ?? 'NFL'
  const league = {
    id: 'L', platform, platformLeagueId: 'p-1', season: 2026, sport, settings: o.settings ?? SLEEPER_SETTINGS, isDynasty: o.isDynasty, leagueType: 'redraft', taxiSlots: 0, irSlots: 0,
    status: o.status === undefined ? 'complete' : o.status, lifecycleState: o.lifecycleState ?? null,
    lastSyncedAt: o.lastSyncedAt === undefined ? new Date('2027-02-01T08:00:00Z') : o.lastSyncedAt,
  }
  return {
    league: { findUnique: vi.fn().mockResolvedValue(league), count: vi.fn().mockResolvedValue(o.otherCopies ?? 0) },
    leagueTeam: { findMany: vi.fn().mockResolvedValue(o.teams ?? [team(1), team(2)]) },
    roster: { findMany: vi.fn().mockResolvedValue(o.rosters ?? [roster(1, ['a']), roster(2, ['b'])]) },
    draftSession: { findFirst: vi.fn().mockResolvedValue(o.liveDraft ? { id: 'd' } : null) },
    futureDraftPick: { findMany: vi.fn().mockResolvedValue(o.futurePicks ?? []) },
    playerIdentityMap: { findMany: vi.fn().mockResolvedValue(o.identities ?? [identity('a'), identity('b')]) },
    player: { findMany: vi.fn().mockResolvedValue([]) },
  }
}
const codes = (report: Awaited<ReturnType<typeof checkNativeReadiness>>) => report?.items.map((i) => i.code)

describe('checkNativeReadiness', () => {
  it.each(['unknown', 'post_season', 'postseason', 'playoffs'])('blocks %s even with a stale offseason flag', async status => {
    const report = await checkNativeReadiness(db({ status, lifecycleState: 'offseason', isDynasty: true }) as never, 'L', NOW)
    expect(codes(report)).toContain('season_in_progress')
  })

  it('reports a clean offseason import as ready and writes nothing', async () => {
    const report = await checkNativeReadiness(db() as never, 'L', NOW)
    expect(report).toMatchObject({ status: 'ready', platformLabel: 'Sleeper', teamCount: 2, playerCount: 2, items: [] })
    // Read-only by construction: the mock has no create/update/delete delegates, so any write would throw.
  })

  it('blocks partial Yahoo reads and never guesses a bare Yahoo player id', async () => {
    const report = await checkNativeReadiness(db({
      platform: 'yahoo', settings: { ...SLEEPER_SETTINGS, import_coverage: { currentRosters: { state: 'partial' } } },
      rosters: [roster(1, ['sleeper:a']), roster(2, ['b'])],
    }) as never, 'L', NOW)
    expect(codes(report)).toEqual(['incomplete_rosters', 'unmatched_players'])
    expect(report?.items[1]?.names).toEqual(['Player b'])
  })

  it('recognizes ESPN defenses without treating their negative ids as athletes', async () => {
    expect((await checkNativeReadiness(db({
      platform: 'espn', identities: [], rosters: [roster(1, ['-16012']), roster(2, ['-16002'])],
    }) as never, 'L', NOW))?.status).toBe('ready')
  })

  it('uses league-scoped Fleaflicker mappings and rejects two matches for one player', async () => {
    const first = { sourceId: 'a', id: '101', name: 'Player A', position: 'QB', team: 'KC' }
    const second = { ...first, sourceId: 'b', id: '102' }
    const client = { ...db({ platform: 'fleaflicker', identities: [] }), $queryRaw: vi.fn()
      .mockResolvedValueOnce([first, second])
      .mockResolvedValueOnce([first, second, { ...first, id: '103' }]) }
    expect((await checkNativeReadiness(client as never, 'L', NOW))?.status).toBe('ready')
    expect(client.$queryRaw.mock.calls[0]?.[1]).toBe('L')
    expect(codes(await checkNativeReadiness(client as never, 'L', NOW))).toContain('ambiguous_players')
  })

  it('finds confirmed Yahoo IDs in the NFL directory without reinterpreting raw provider IDs', async () => {
    const store = db({ identities: [] })
    store.player.findMany.mockResolvedValue([{ id: '42', name: 'Rookie', position: 'TE', team: 'KC' }])
    const result = await translateImportedPlayerIds(store as never, {
      platform: 'yahoo', leagueId: 'L', sport: 'NFL', sourceIds: ['sleeper:42', '42', '470.p.42'],
    })
    expect(result.idMap.get('sleeper:42')).toBe('42')
    expect(result.unresolved).toEqual(['42', '470.p.42'])
  })

  it('revalidates a Yahoo-only unresolved key and keeps corrections scoped to the imported roster', async () => {
    const sourceId = '470.p.123'
    const opts = { platform: 'yahoo', teams: [team(1)], rosters: [roster(1, [sourceId])], identities: [] }
    const before = await checkNativeReadiness(db(opts) as never, 'L', NOW)
    expect(codes(before)).toContain('unmatched_players')
    const current = before!.review!
    expect(current.players[0]).toMatchObject({ sourceId, teamName: 'Team 1' })
    const input = { version: current.version, matches: [{ sourceId, nativeId: '42' }] }
    expect(() => checkedReview({ ...input, version: 'stale' }, current, 'user')).toThrow(/changed/)
    expect(() => checkedReview({ ...input, matches: [{ sourceId: 'another', nativeId: '42' }] }, current, 'user')).toThrow(/from this import/)
    const saved = checkedReview(input, current, 'user')
    const withMatch = db({ ...opts, settings: { ...SLEEPER_SETTINGS, nativeSwitchReview: saved } })
    withMatch.playerIdentityMap.findMany.mockResolvedValue([identity('42')])
    expect((await checkNativeReadiness(withMatch as never, 'L', NOW))?.status).toBe('ready')
    expect((await checkNativeReadiness(withMatch as never, 'different', NOW))?.status).toBe('blocked')
    withMatch.playerIdentityMap.findMany.mockResolvedValue([])
    expect((await checkNativeReadiness(withMatch as never, 'L', NOW))?.status).toBe('blocked')
  })

  it('requires an explicit scoring decision and ignores an approval after the rulebook changes', async () => {
    const settings = { roster_positions: SLEEPER_SETTINGS.roster_positions, scoringSettings: { rules: { pass_td: 4, unknown_bonus: 3 } } }
    const opts = { platform: 'espn', settings, identities: [identity('a'), identity('b')].map(p => ({ ...p, espnId: p.sleeperId })) }
    const first = await checkNativeReadiness(db(opts) as never, 'L', NOW)
    expect(first?.status).toBe('blocked')
    expect(first?.review?.scoring?.omitted).toContain('unknown bonus')
    const current = first!.review!
    const input = { version: current.version, matches: [], scoring: { accepted: true, adjustments: { passing_td: 5.5 } } }
    expect(() => checkedReview({ ...input, scoring: { accepted: true, adjustments: { fake: 2 } } }, current, 'user')).toThrow(/supported/)
    const saved = checkedReview(input, current, 'user')
    const after = { ...opts, settings: { ...settings, nativeSwitchReview: saved } }
    const accepted = await checkNativeReadiness(db(after) as never, 'L', NOW)
    expect(accepted?.status).toBe('ready')
    const reviewed = reviewedScoring(null, accepted?.review?.scoring)
    expect(reviewed?.rules.passing_td).toBe(5.5)
    expect(reviewed?.rules.te_premium).toBeUndefined()
    expect(current.scoring?.originalRules).toContain('unknown_bonus · 3')
    settings.scoringSettings.rules.unknown_bonus = 4
    expect((await checkNativeReadiness(db(after) as never, 'L', NOW))?.status).toBe('blocked')
  })

  it('says nothing for a native league', async () => {
    expect(await checkNativeReadiness(db({ platform: 'manual' }) as never, 'L', NOW)).toMatchObject({ status: 'native', items: [] })
  })

  it('lists every blocker at once instead of stopping at the first', async () => {
    const report = await checkNativeReadiness(db({
      otherCopies: 2, liveDraft: true, status: 'in_season',
      teams: [team(1), team(2), team(3)],
      rosters: [roster(1, ['a', 'x']), roster(2, ['b', 'a'])],
      identities: [identity('a'), identity('b')],
      futurePicks: [{ originalRosterId: 'seat-1', currentOwnerId: 'seat-9' }],
    }) as never, 'L', NOW)
    expect(report?.status).toBe('blocked')
    expect(codes(report)).toEqual(['duplicate_copies', 'provider_draft_live', 'season_in_progress', 'team_without_roster',
      'duplicate_ownership', 'unmatched_players', 'unmapped_future_picks'])
    expect(report?.items.find((i) => i.code === 'team_without_roster')?.names).toEqual(['Team 3'])
    expect(report?.items[0]?.title).toBe('2 other copies of this league are on AllFantasy')
  })

  it("does not block a team whose Sleeper lineup has an empty starter slot (\"0\")", async () => {
    const report = await checkNativeReadiness(db({
      rosters: [roster(1, ['a'], { starters: ['a', '0'] }), roster(2, ['b'], { starters: ['0', 'b'] })],
    }) as never, 'L', NOW)
    expect(report?.status).toBe('ready')
    expect(codes(report)).toEqual([])
    // Control: a starter who really is missing from the roster still blocks.
    const stray = await checkNativeReadiness(db({
      rosters: [roster(1, ['a'], { starters: ['a', '0', 'zz'] }), roster(2, ['b'])],
    }) as never, 'L', NOW)
    expect(codes(stray)).toEqual(['lineup_player_missing'])
    expect(stray?.items[0]?.names).toEqual(['Team 1'])
  })

  it('names unmatched players by the name the provider gave them, and caps the list', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `p${i}`)
    const metadata = Object.fromEntries(ids.map((id) => [id, { name: `Rookie ${id}` }]))
    const report = await checkNativeReadiness(db({
      teams: [team(1)], rosters: [roster(1, ids, { player_metadata: metadata })], identities: [],
    }) as never, 'L', NOW)
    const item = report?.items.find((i) => i.code === 'unmatched_players')
    expect(item?.title).toBe('11 players aren’t matched to AllFantasy yet')
    expect(item?.names).toHaveLength(8)
    expect(item?.names?.[0]).toBe('Rookie p0')
    expect(item?.more).toBe(3)
  })

  it('treats a stale sync as a heads-up, not a blocker', async () => {
    const report = await checkNativeReadiness(db({ lastSyncedAt: new Date('2027-01-28T12:00:00Z') }) as never, 'L', NOW)
    expect(report?.status).toBe('ready')
    expect(report?.items).toEqual([expect.objectContaining({ code: 'stale_sync', severity: 'heads_up', title: 'Last refreshed from Sleeper 4 days ago' })])
  })

  it('does not count a finished season as in progress, whatever the lifecycle says', async () => {
    expect(codes(await checkNativeReadiness(db({ status: 'complete', lifecycleState: 'in_season' }) as never, 'L', NOW))).toEqual([])
    expect(codes(await checkNativeReadiness(db({ status: null, lifecycleState: 'in_season' }) as never, 'L', NOW))).toEqual(['season_in_progress'])
  })

  it('lets a league that has not drafted yet switch, though every import carries an in-season lifecycle', async () => {
    expect(codes(await checkNativeReadiness(db({ status: 'pre_draft', lifecycleState: 'in_season' }) as never, 'L', NOW))).toEqual([])
    // Control: a draft under way, and a season in its last weeks, still wait.
    for (const status of ['drafting', 'post_season']) {
      expect(codes(await checkNativeReadiness(db({ status, lifecycleState: 'in_season' }) as never, 'L', NOW))).toEqual(['season_in_progress'])
    }
  })

  it('reports MLB scoring that cannot convert, but does not demand the weekly-lineup confirmation', async () => {
    const report = await checkNativeReadiness(db({ platform: 'espn', sport: 'MLB' }) as never, 'L', NOW)
    expect(codes(report)).toContain('scoring_unconvertible')
    expect(report?.items.map((i) => i.action).join(' ')).not.toMatch(/Confirm weekly lineups/)
  })
})

describe('the planner refuses on exactly what readiness lists', () => {
  it('turns unmatched players into the same refusal the carryover has always given', async () => {
    const tx = { playerIdentityMap: { findMany: vi.fn().mockResolvedValue([]) }, player: { findMany: vi.fn().mockResolvedValue([]) } }
    await expect(planImportedPlayerIdentity(tx as never, {
      sport: 'NFL', platform: 'sleeper', teams: [team(1)] as never, rosters: [roster(1, ['a', 'b'])] as never,
    })).rejects.toThrow('2 imported player IDs cannot be verified for a native league. Refresh player identities before carrying rosters over.')
  })
  it('still refuses an ambiguous id by name, before any fallback lookup', async () => {
    // Two identity rows mapping one ESPN id to different native ids.
    const tx = {
      playerIdentityMap: { findMany: vi.fn().mockResolvedValue([
        { espnId: 'e1', sleeperId: 's1', canonicalName: 'One', position: 'RB', currentTeam: null },
        { espnId: 'e1', sleeperId: 's2', canonicalName: 'Two', position: 'RB', currentTeam: null },
      ]) },
      player: { findMany: vi.fn().mockResolvedValue([]) },
    }
    await expect(planImportedPlayerIdentity(tx as never, {
      sport: 'NFL', platform: 'espn', teams: [team(1)] as never, rosters: [roster(1, ['e1'])] as never,
    })).rejects.toThrow('Ambiguous imported player identity e1.')
    expect(tx.player.findMany).not.toHaveBeenCalled()
  })
})

describe('the native settings a switch would write', () => {
  it('blocks when the roster layout cannot be read, and says how to fix it', async () => {
    const report = await checkNativeReadiness(db({ settings: { nfl_scoring_config: SLEEPER_SETTINGS.nfl_scoring_config } }) as never, 'L', NOW)
    expect(report?.status).toBe('blocked')
    expect(report?.items).toEqual([expect.objectContaining({ code: 'roster_unreadable', severity: 'blocker', action: expect.stringMatching(/Settings → Roster/) })])
  })

  it('is unblocked by a roster layout the commissioner saved in AllFantasy', async () => {
    const settings = { nfl_scoring_config: SLEEPER_SETTINGS.nfl_scoring_config, roster: { updatedBy: 'commish', auditLog: [{ action: 'updated' }] } }
    expect(await checkNativeReadiness(db({ settings }) as never, 'L', NOW)).toMatchObject({ status: 'ready', items: [] })
  })

  it("warns, without blocking, when the provider's scoring will not carry over", async () => {
    const { nfl_scoring_config: _saved, ...settings } = SLEEPER_SETTINGS
    const report = await checkNativeReadiness(db({ settings }) as never, 'L', NOW)
    expect(report?.status).toBe('ready')
    expect(report?.items).toEqual([expect.objectContaining({ code: 'scoring_not_carried', severity: 'heads_up' })])
  })
})

it('blocks a dynasty with missing source rules until a commissioner saves scoring', async () => {
  const { nfl_scoring_config: _saved, ...settings } = SLEEPER_SETTINGS
  const report = await checkNativeReadiness(db({ settings, isDynasty: true }) as never, 'L', NOW)
  expect(report?.status).toBe('blocked')
  expect(report?.items).toContainEqual(expect.objectContaining({ code: 'scoring_not_carried', severity: 'blocker' }))
})
