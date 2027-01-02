// @vitest-environment node
/**
 * The in-place switch (lib/league/convertImportedLeagueInPlace.ts) against a real PostgreSQL: an imported Sleeper dynasty
 * league is seeded the way the import leaves one — provider team ids, provider user keys, mirrored season rows marked
 * `imported`, a traded pick keyed by provider team ids, a mirrored Sleeper draft, history facts — then switched, and
 * every id space is checked on the far side.
 *
 * ⚠ WHY A DATABASE AND NOT MOCKS. The switch is two-phase renames under four unique keys and a dozen tables that have
 * to agree with each other afterwards (Roster.platformUserId == RedraftRoster.ownerId, LeagueTeam.externalId ==
 * Roster.id, pick owners == Roster.id). A mocked transaction proves none of that; Postgres refuses a collision.
 *
 * Runs only when RUN_NATIVE_CONVERSION_DB=1 and DATABASE_URL names the disposable local `nativeconv` database
 * (.github/workflows/native-conversion-db.yml); skipped everywhere else.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
// The roster registry loads each sport with a CommonJS require vitest cannot resolve; the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { randomUUID } from 'node:crypto'

const enabled = process.env.RUN_NATIVE_CONVERSION_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nativeconv') {
    throw new Error('The in-place conversion test needs the disposable local nativeconv database')
  }
}

const { prisma } = await import('@/lib/prisma')
const { convertImportedLeagueInPlace, NativeConversionRefusal } = await import('@/lib/league/convertImportedLeagueInPlace')
const { nativeWeeklyLeague } = await import('@/lib/core-app/weeklyCapabilities')
const { isNativePlatform } = await import('@/lib/league/isNativeLeague')
const { previewNativeUndo, undoNativeConversion, NativeUndoRefusal } = await import('@/lib/league/undoNativeConversion')
const { assignLeagueSeat } = await import('@/lib/league/leagueSeats')
const { findConvertedLeague } = await import('@/lib/league/nativeConversionLookup')

const created = { leagueIds: [] as string[], userIds: [] as string[], sleeperIds: [] as string[], providerLeagueIds: [] as string[] }

async function seedImportedLeague(platform = 'sleeper') {
  const tag = randomUUID().slice(0, 8)
  await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Native conversion test' }, update: {} })
  const [commish, friend] = await Promise.all([0, 1].map((i) =>
    prisma.appUser.create({ data: { email: `nc-${tag}-${i}@nativeconv.invalid`, username: `nc-${tag}-${i}` } })))
  created.userIds.push(commish!.id, friend!.id)
  const platformLeagueId = `sl-${tag}`
  const league = await prisma.league.create({
    data: {
      userId: commish!.id, platform, platformLeagueId, name: `Dynasty ${tag}`, season: 2026, sport: 'NFL',
      leagueType: 'dynasty', isDynasty: true, playoffTeams: 0, status: 'complete', lastSyncedAt: new Date(), syncStatus: 'synced',
      // What a Sleeper import stores: its lineup and its scoring rules in Sleeper's own keys.
      settings: {
        roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN'],
        reserve_slots: 1,
        scoringSettings: { rules: { rec: 0.5, pass_td: 4, pass_yd: 0.04, rush_yd: 0.1, rush_td: 6, rec_yd: 0.1, rec_td: 6 } },
      },
    },
  })
  created.leagueIds.push(league.id)

  const nativeIds = (seat: number) => [`nc${tag}${seat}a`, `nc${tag}${seat}b`]
  const players = (seat: number) => nativeIds(seat).map(id =>
    platform === 'sleeper' ? id : platform === 'yahoo' ? 'sleeper:' + id : platform + '-' + id)
  for (const seat of [1, 2, 3]) {
    for (const [i, id] of nativeIds(seat).entries()) {
      created.sleeperIds.push(id)
      await prisma.playerIdentityMap.create({
        data: { sport: 'NFL', sleeperId: id,
          ...(['espn', 'mfl', 'fleaflicker'].includes(platform) ? { [platform + 'Id']: players(seat)[i] } : {}),
          canonicalName: `Player ${seat}${i}`, normalizedName: `player ${seat}${i}`, position: i ? 'RB' : 'QB', currentTeam: 'KC' },
      })
    }
  }
  const claim = [commish!.id, friend!.id, null]
  const season = await prisma.redraftSeason.create({
    data: { leagueId: league.id, sport: 'NFL', season: 2026, status: 'complete', totalWeeks: 14, playoffStartWeek: 15, currentWeek: 14 },
  })
  const seats: Array<{ teamId: string; rosterId: string; redraftId: string }> = []
  for (const seat of [1, 2, 3]) {
    const team = await prisma.leagueTeam.create({
      data: {
        leagueId: league.id, externalId: String(seat), platformUserId: `sl-user-${seat}`, claimedByUserId: claim[seat - 1],
        teamName: `Team ${seat}`, ownerName: `provider_name_${seat}`, avatarUrl: `https://img.invalid/${seat}.png`, isCommissioner: seat === 1,
      },
    })
    const rr = await prisma.redraftRoster.create({
      data: { seasonId: season.id, leagueId: league.id, ownerId: `sl-user-${seat}`, ownerName: `provider_name_${seat}`, teamName: `Team ${seat}` },
    })
    const roster = await prisma.roster.create({
      data: {
        leagueId: league.id, platformUserId: `sl-user-${seat}`, redraftRosterId: rr.id,
        playerData: { source_provider: platform, source_team_id: String(seat), players: players(seat), starters: [players(seat)[0]] },
      },
    })
    await prisma.redraftRosterPlayer.createMany({
      data: players(seat).map((playerId, i) => ({ rosterId: rr.id, playerId, playerName: `Player ${seat}${i}`, position: i ? 'RB' : 'QB', sport: 'NFL', slotType: i ? 'bench' : 'starter', acquisitionType: 'imported' })),
    })
    seats.push({ teamId: team.id, rosterId: roster.id, redraftId: rr.id })
  }
  // Seat 1 bought seat 3's 2028 first.
  await prisma.futureDraftPick.create({ data: { leagueId: league.id, pickSeason: 2028, round: 1, originalRosterId: '3', currentOwnerId: '1', traded: true, status: 'active' } })
  await prisma.draftSession.create({
    data: { leagueId: league.id, status: 'completed', sleeperDraftId: `sd-${tag}`, slotOrder: [1, 2, 3].map((n) => ({ slot: n, rosterId: String(n) })) },
  })
  await prisma.matchupFact.create({
    data: { matchupId: `mf-${tag}`, leagueId: league.id, sport: 'NFL', weekOrPeriod: 1, teamA: '1', teamB: '2', scoreA: 101, scoreB: 99, winnerTeamId: '1', season: 2026 },
  })
  await prisma.leagueChatMessage.create({ data: { leagueId: league.id, userId: commish!.id, message: 'before the switch' } })
  // The provider's own week rows, keyed by ITS league id and team ids: week 1 is seat 1 v seat 2 with seat 3 on a bye,
  // week 15 a playoff game. Plus one player's points (provider rows, which other members' imports still read).
  created.providerLeagueIds.push(platformLeagueId)
  await prisma.weeklyMatchup.createMany({ data: [
    { leagueId: platformLeagueId, seasonYear: 2026, week: 1, rosterId: '1', matchupId: 1, pointsFor: 101, pointsAgainst: 99, win: 1 },
    { leagueId: platformLeagueId, seasonYear: 2026, week: 1, rosterId: '2', matchupId: 1, pointsFor: 99, pointsAgainst: 101, win: 0 },
    { leagueId: platformLeagueId, seasonYear: 2026, week: 1, rosterId: '3', matchupId: null, pointsFor: 80, pointsAgainst: 0, win: 0 },
    { leagueId: platformLeagueId, seasonYear: 2026, week: 15, rosterId: '1', matchupId: 7, pointsFor: 120, pointsAgainst: 110, win: 1 },
    { leagueId: platformLeagueId, seasonYear: 2026, week: 15, rosterId: '3', matchupId: 7, pointsFor: 110, pointsAgainst: 120, win: 0 },
  ] })
  await prisma.leaguePlayerWeeklyScore.create({
    data: { leagueId: platformLeagueId, seasonYear: 2026, week: 1, playerId: players(1)[0]!, rosterId: 1, isStarter: true, points: 24.5, isFinalized: true, source: 'sleeper' },
  })
  return { league, commish: commish!, friend: friend!, seats, platformLeagueId, tag, firstPlayer: players(1)[0]! }
}

/**
 * The seeded league the way production holds a Sleeper best ball Guilly league (read there 2026-12-24): its type in
 * `leagueType` alone, best ball in the column AND the setting, one starter-heavy lineup, no draft on file, and a season
 * row still saying `in_season` with one week in it, whatever Sleeper says now.
 */
async function asBestBallGuilly(league: { id: string; settings: unknown }, seats: Array<{ rosterId: string; redraftId: string }>, status: 'complete' | 'pre_draft') {
  await prisma.draftSession.deleteMany({ where: { leagueId: league.id } })
  await prisma.futureDraftPick.deleteMany({ where: { leagueId: league.id } })
  const starters = ['QB', 'RB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'TE', 'FLEX', 'FLEX', 'FLEX', 'FLEX', 'FLEX', 'SUPER_FLEX', 'SUPER_FLEX']
  await prisma.league.update({ where: { id: league.id }, data: {
    leagueType: 'guillotine', isDynasty: false, bestBallMode: true, guillotineMode: false, status, leagueSize: 3,
    playoffTeams: 0, playoffStartWeek: null, lifecycleState: 'in_season',
    settings: {
      ...(league.settings as Record<string, never>), roster_positions: [...starters, 'BN', 'BN', 'BN', 'BN', 'BN'], reserve_slots: 0,
      best_ball: true, sleeper_league_type: 3, conceptRules: { concept: 'guillotine' },
    },
  } })
  await prisma.redraftSeason.updateMany({ where: { leagueId: league.id }, data: { status: 'in_season', currentWeek: 1, totalWeeks: 1, playoffStartWeek: 0 } })
  // Sleeper empties a chopped team. A league that has not drafted holds nobody at all.
  for (const seat of status === 'complete' ? seats.slice(1) : seats) {
    const roster = await prisma.roster.findUniqueOrThrow({ where: { id: seat.rosterId } })
    await prisma.roster.update({ where: { id: seat.rosterId }, data: { playerData: { ...(roster.playerData as object), players: [], starters: [] } } })
    await prisma.redraftRosterPlayer.deleteMany({ where: { rosterId: seat.redraftId } })
    if (status === 'complete') await prisma.redraftRoster.update({ where: { id: seat.redraftId }, data: { isEliminated: true } })
  }
}

/** What the switch of a Guilly league changes beyond `captureLeague`: the season row, the league's columns, the chop settings row. */
async function captureGuilly(leagueId: string) {
  const { settings: _settings, updatedAt: _u, ...league } = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
  const seasons = (await prisma.redraftSeason.findMany({ where: { leagueId } })).map(({ updatedAt: _s, ...season }) => season)
  return { league, seasons, chopRows: await prisma.guillotineLeagueConfig.count({ where: { leagueId } }) }
}

async function clean() {
  // Keyed by provider and native league ids, not foreign keys: nothing removes these with the league.
  for (const id of created.providerLeagueIds.splice(0)) {
    await prisma.weeklyMatchup.deleteMany({ where: { leagueId: id } })
    await prisma.leaguePlayerWeeklyScore.deleteMany({ where: { leagueId: id } })
  }
  for (const id of created.leagueIds) await prisma.leaguePlayerWeeklyScore.deleteMany({ where: { leagueId: id } })
  for (const id of created.leagueIds.splice(0)) {
    await prisma.leagueChatMessage.deleteMany({ where: { leagueId: id } })
    await prisma.matchupFact.deleteMany({ where: { leagueId: id } })
    await prisma.futureDraftPick.deleteMany({ where: { leagueId: id } })
    await prisma.league.delete({ where: { id } }).catch(() => {})
  }
  await prisma.playerIdentityMap.deleteMany({ where: { sleeperId: { in: created.sleeperIds.splice(0) } } })
  await prisma.appUser.deleteMany({ where: { id: { in: created.userIds.splice(0) } } })
}

/** Every row the switch or later native activity can touch, minus bookkeeping timestamps, for a field-level comparison. */
async function captureLeague(leagueId: string) {
  const strip = <T extends Record<string, unknown>>(rows: T[]) =>
    // `updatedAt` / `lastUpdatedAt` (LeagueTeam) are @updatedAt bookkeeping: any write moves them, undo's included.
    rows.map(({ updatedAt: _u, lastUpdatedAt: _l, ...rest }) => rest).sort((a, b) => String(a.id ?? a.matchupId).localeCompare(String(b.id ?? b.matchupId)))
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
  // The switch writes the roster layout through the one roster writer BEFORE its transaction (and before its snapshot);
  // an imported league reads its provider's positions first, so undo leaves it. That writer saves two keys: `roster`
  // and the sport's `<sport>_roster_config` (UnifiedRosterConfigService). Everything else must come back.
  const { roster: _layout, nfl_roster_config: _sportLayout, ...settings } = (league.settings ?? {}) as Record<string, unknown>
  const redraftRosters = await prisma.redraftRoster.findMany({ where: { leagueId } })
  return {
    league: { platform: league.platform, platformLeagueId: league.platformLeagueId, syncStatus: league.syncStatus, settings, playoffTeams: league.playoffTeams, playoffStartWeek: league.playoffStartWeek },
    teams: strip(await prisma.leagueTeam.findMany({ where: { leagueId } })),
    rosters: strip(await prisma.roster.findMany({ where: { leagueId } })),
    redraftRosters: strip(redraftRosters),
    redraftPlayers: strip(await prisma.redraftRosterPlayer.findMany({ where: { rosterId: { in: redraftRosters.map((r) => r.id) } } })),
    picks: strip(await prisma.futureDraftPick.findMany({ where: { leagueId } })),
    drafts: strip(await prisma.draftSession.findMany({ where: { leagueId } })),
    facts: strip(await prisma.matchupFact.findMany({ where: { leagueId } })),
    slots: await prisma.leagueEntrySlot.count({ where: { leagueId } }),
    members: await prisma.redraftLeagueMember.count({ where: { leagueId } }),
    invites: await prisma.leagueInvite.count({ where: { leagueId } }),
    matchups: await prisma.redraftMatchup.count({ where: { leagueId } }),
    nativePlayerScores: await prisma.leaguePlayerWeeklyScore.count({ where: { leagueId } }),
    trades: await prisma.afLeagueTrade.count({ where: { leagueId } }),
    claims: await prisma.waiverClaim.count({ where: { leagueId } }),
  }
}

describe.runIf(enabled)('switching an imported league to native in place, against a real database', () => {
  beforeAll(async () => { await prisma.$connect() })
  afterEach(clean)
  afterAll(async () => { await prisma.$disconnect() })

  it('requires the corrected title and carries the host bracket into rookie order and the hub', async () => {
    const { league, commish, seats } = await seedImportedLeague()
    const leagueId = league.id
    const convert = () => convertImportedLeagueInPlace(prisma, { leagueId, userId: commish.id })
    await prisma.league.update({ where: { id: leagueId }, data: { playoffTeams: 2, status: 'post_season', lifecycleState: 'offseason' } })
    await expect(convert()).rejects.toBeInstanceOf(NativeConversionRefusal)
    await prisma.league.update({ where: { id: leagueId }, data: { status: 'complete' } })
    const season = await prisma.leagueDynastySeason.create({ data: {
      leagueId, season: 2026, platformLeagueId: league.platformLeagueId, provider: 'sleeper',
    } })
    try {
      const save = (winner: number, loser: number) => prisma.leagueDynastySeason.update({
        where: { id: season.id },
        data: { metadata: { playoffStructure: { winnersBracket: [{ round: 1, placement: 1, team1: 1, team2: 2, winner, loser }] } } },
      })
      await save(1, 1)
      await expect(convert()).rejects.toBeInstanceOf(NativeConversionRefusal)
      await save(1, 2)
      await save(2, 1)
      await expect(convert()).resolves.toMatchObject({ kind: 'converted' })
      const { loadRookieOrderInput } = await import('@/lib/rookie-order/loadRookieOrderInput')
      const loaded = await loadRookieOrderInput(leagueId, { skipMaxPf: true })
      expect(loaded?.input.playoffGames).toMatchObject([{ teamA: seats[0]!.redraftId, teamB: seats[1]!.redraftId, winner: seats[1]!.redraftId }])
      const { readDynastyRolloverView } = await import('@/lib/season-rollover/dynastyRolloverService')
      expect((await readDynastyRolloverView(leagueId, commish.id))?.input).toMatchObject({ champion: 'Team 2', runnerUp: 'Team 1' })
    } finally {
      await prisma.leagueDynastySeason.deleteMany({ where: { leagueId } })
    }
  }, 180_000)

  it.each(['undo', 'next season'])('keeps a confirmed Sleeper Pirate redraft on conversion and checks %s', async (step) => {
    const { league, commish, seats } = await seedImportedLeague()
    const history = await prisma.leagueSeason.create({ data: {
      leagueId: league.id, season: 2023, platformLeagueId: 'old-' + league.id,
      championTeamId: seats[0]!.teamId, championName: 'Former captain',
      teamRecords: [
        { rosterId: 1, ownerId: 'gone', isChampion: true },
        { rosterId: 3, ownerId: 'sl-user-2', isChampion: false },
        { rosterId: 2, ownerId: null, isChampion: false },
      ],
    } })
    await prisma.league.update({
      where: { id: league.id },
      data: { leagueType: 'redraft', leagueVariant: null, isDynasty: false },
    })
    const { confirmLeagueType } = await import('@/lib/career/leagueTypeConfirmation')
    const { isPirateLeague, isPirateHistorySeason } = await import('@/lib/pirate/rules')
    const result = await confirmLeagueType({ leagueId: league.id, userId: commish.id, type: 'pirate', baseFormat: 'redraft' })
    expect(result.ok).toBe(true)
    const source = await prisma.league.findUniqueOrThrow({ where: { id: league.id } })
    const before = await captureLeague(league.id)
    expect(source.platform).toBe('sleeper')
    expect(source.leagueType).toBe('redraft')
    expect(isPirateLeague(source)).toBe(false)
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    const hosted = await prisma.league.findUniqueOrThrow({ where: { id: league.id } })
    expect(hosted.platform).toBe('manual')
    expect(hosted.leagueType).toBe('redraft')
    expect(isPirateLeague(hosted)).toBe(true)
    const archived = await prisma.leagueSeason.findUniqueOrThrow({ where: { id: history.id } })
    expect(archived.championTeamId).toBeNull()
    expect(archived.championName).toBe('Former captain')
    expect(archived.teamRecords).toMatchObject([
      { rosterId: 'former:sleeper:gone', sourceRosterId: 1 },
      { rosterId: seats[1]!.rosterId, sourceRosterId: 3 },
      { rosterId: 'former:sleeper:slot:2023:2', sourceRosterId: 2 },
    ])
    const { seedPirateClaims } = await import('@/lib/pirate/service')
    expect(isPirateHistorySeason(hosted.settings, 2026)).toBe(true)
    expect(isPirateHistorySeason(hosted.settings, 2027)).toBe(false)
    const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id } })
    const teams = await prisma.redraftRoster.findMany({ where: { seasonId: season.id } })
    const final = await prisma.redraftMatchup.create({ data: {
      seasonId: season.id, leagueId: league.id, week: 1, status: 'final',
      homeRosterId: teams[0]!.id, awayRosterId: teams[1]!.id, homeScore: 99, awayScore: 80,
    } })
    expect(await seedPirateClaims(league.id, prisma)).toBe(0)
    expect(await prisma.pirateClaim.count({ where: { leagueId: league.id } })).toBe(0)
    if (step === 'next season') {
      const next = await prisma.redraftSeason.create({ data: {
        leagueId: league.id, sport: 'NFL', season: 2027, status: 'active', totalWeeks: 14, playoffStartWeek: 15, currentWeek: 1,
      } })
      const sides = await Promise.all(teams.slice(0, 2).map(({ ownerId, ownerName, teamName }) =>
        prisma.redraftRoster.create({ data: { leagueId: league.id, seasonId: next.id, ownerId, ownerName, teamName } })))
      const game = await prisma.redraftMatchup.create({ data: {
        seasonId: next.id, leagueId: league.id, week: 1, status: 'final',
        homeRosterId: sides[0]!.id, awayRosterId: sides[1]!.id, homeScore: 83, awayScore: 95,
      } })
      expect(await seedPirateClaims(league.id, prisma)).toBe(1)
      expect(await seedPirateClaims(league.id, prisma)).toBe(0)
      const claims = await prisma.pirateClaim.findMany({ where: { leagueId: league.id } })
      expect(claims).toHaveLength(1)
      expect(claims[0]).toMatchObject({ matchupId: game.id, seasonId: next.id, winnerRosterId: sides[1]!.id })
      return
    }
    await prisma.redraftMatchup.delete({ where: { id: final.id } })
    const preview = await previewNativeUndo(prisma, league.id)
    if (preview.status !== 'open') throw new Error('Expected conversion to be reversible')
    await undoNativeConversion(prisma, { leagueId: league.id, userId: commish.id, token: preview.token })
    const restored = await prisma.league.findUniqueOrThrow({ where: { id: league.id } })
    expect(restored.platform).toBe('sleeper')
    expect(restored.leagueVariant).toBe(source.leagueVariant)
    expect(await prisma.leagueSeason.findUniqueOrThrow({ where: { id: history.id } })).toMatchObject({
      championTeamId: history.championTeamId, teamRecords: history.teamRecords,
    })
    expect(await captureLeague(league.id)).toEqual(before)
  })

  it.each(['espn', 'yahoo', 'mfl', 'fleaflicker'])('switches %s and gives the invited manager the right team and players', async (platform) => {
    const { league, commish, seats, tag } = await seedImportedLeague(platform)
    const leagueId = league.id
    await prisma.league.update({ where: { id: leagueId }, data: { status: 'in_season' } })
    const convert = () => convertImportedLeagueInPlace(prisma, { leagueId, userId: commish.id })
    await expect(convert()).rejects.toBeInstanceOf(NativeConversionRefusal)
    expect(await prisma.leagueInvite.count({ where: { leagueId } })).toBe(0)
    await prisma.league.update({ where: { id: leagueId }, data: { status: 'complete' } })
    expect(await convert()).toMatchObject({ kind: 'converted', seats: 3 })
    const joiner = await prisma.appUser.create({ data: { email: 'invite-' + tag + '@nativeconv.invalid', username: 'invite-' + tag } })
    created.userIds.push(joiner.id)
    const seat = seats[2]!
    expect((await prisma.redraftRosterPlayer.findMany({ where: { rosterId: seat.redraftId } }))
      .map(row => row.playerId).sort()).toEqual(['nc' + tag + '3a', 'nc' + tag + '3b'])
    const rosterId = seat.rosterId
    const invite = await prisma.leagueInvite.findFirstOrThrow({ where: { leagueId, isActive: true } })
    const { validateFantasyInviteCode } = await import('@/lib/league-invite')
    expect(await validateFantasyInviteCode(invite.token, { userId: joiner.id })).toMatchObject({ valid: true, preview: { leagueId } })
    expect(await prisma.$transaction(tx => assignLeagueSeat(tx, { leagueId, rosterId, userId: joiner.id }))).toMatchObject({ ok: true })
    expect(await prisma.leagueTeam.findUniqueOrThrow({ where: { id: seat.teamId } })).toMatchObject({
      claimedByUserId: joiner.id, teamName: 'Team 3', externalId: rosterId,
    })
    expect(await prisma.roster.findUniqueOrThrow({ where: { id: rosterId } })).toMatchObject({
      platformUserId: joiner.id, playerData: { players: ['nc' + tag + '3a', 'nc' + tag + '3b'] },
    })
  })

  it('rewrites every id space on the same row and keeps names, logos, chat and history', async () => {
    const { league, commish, friend, seats, platformLeagueId, firstPlayer } = await seedImportedLeague()
    // Positive control: before the switch every native gate says imported.
    expect(isNativePlatform(league.platform)).toBe(false)
    expect(nativeWeeklyLeague(league)).toBe(false)

    const result = await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    expect(result).toMatchObject({ kind: 'converted', seats: 3, scoring: 'converted', roster: 'mapped' })

    const after = await prisma.league.findUniqueOrThrow({ where: { id: league.id } })
    expect(after.platform).toBe('manual')
    expect(after.platformLeagueId).toMatch(/^manual-/)
    // Native settings (step 4b-1): without them the league would score standard PPR on a default roster.
    const afterSettings = after.settings as Record<string, any>
    expect(afterSettings.nfl_scoring_config).toMatchObject({ source: 'IMPORTED_MAPPED', presetKey: 'custom' })
    expect(afterSettings.roster.config.sections[0].slots).toMatchObject({ QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, SUPERFLEX: 1, K: 1, DEF: 1, BN: 5, IR: 1 })
    expect(await prisma.leagueWaiverSettings.count({ where: { leagueId: league.id } })).toBe(1)
    expect(await prisma.leagueSettings.count({ where: { leagueId: league.id } })).toBe(1)
    expect(await prisma.leagueInvite.count({ where: { leagueId: league.id, isActive: true } })).toBe(1)

    // Past weeks copied into native tables (Q4): final matchups on the season's rows, playoff week marked, the bye kept.
    expect(result).toMatchObject({ pastScores: { matchups: 3, matchupsSkipped: 0, playerScores: 1, playerScoresUnmapped: 0 } })
    const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id } })
    const matchups = await prisma.redraftMatchup.findMany({ where: { seasonId: season.id }, orderBy: [{ week: 'asc' }, { homeScore: 'desc' }] })
    expect(matchups.map((m) => [m.week, m.type, m.status, m.homeRosterId, m.awayRosterId, m.homeScore, m.awayScore])).toEqual([
      [1, 'regular', 'final', seats[0]!.redraftId, seats[1]!.redraftId, 101, 99],
      [1, 'regular', 'final', seats[2]!.redraftId, null, 80, 0],
      [15, 'playoff', 'final', seats[0]!.redraftId, seats[2]!.redraftId, 120, 110],
    ])
    expect(await prisma.leaguePlayerWeeklyScore.findMany({ where: { leagueId: league.id }, select: { playerId: true, points: true, source: true, week: true } }))
      .toEqual([{ playerId: firstPlayer, points: 24.5, source: 'allfantasy', week: 1 }])
    // The provider's own rows are untouched: other members' imports of that league still read them.
    expect(await prisma.weeklyMatchup.count({ where: { leagueId: platformLeagueId } })).toBe(5)
    expect(await prisma.leaguePlayerWeeklyScore.count({ where: { leagueId: platformLeagueId } })).toBe(1)
    expect(isNativePlatform(after.platform)).toBe(true)
    expect(nativeWeeklyLeague(after)).toBe(true)

    const teams = await prisma.leagueTeam.findMany({ where: { leagueId: league.id }, orderBy: { teamName: 'asc' } })
    const rosters = await prisma.roster.findMany({ where: { leagueId: league.id } })
    const rosterById = new Map(rosters.map((r) => [r.id, r]))
    for (const [i, team] of teams.entries()) {
      // LeagueTeam.externalId is Roster.id; names, logos and the provider manager name are untouched (Q3).
      expect(team.externalId).toBe(seats[i]!.rosterId)
      expect(team.teamName).toBe(`Team ${i + 1}`)
      expect(team.ownerName).toBe(`provider_name_${i + 1}`)
      expect(team.avatarUrl).toBe(`https://img.invalid/${i + 1}.png`)
    }
    expect(rosterById.get(seats[0]!.rosterId)!.platformUserId).toBe(commish.id)
    expect(rosterById.get(seats[1]!.rosterId)!.platformUserId).toBe(friend.id)
    expect(rosterById.get(seats[2]!.rosterId)!.platformUserId).toBe(`open-slot-${league.id}-3`)
    expect(teams[2]!.isOrphan).toBe(true)

    // The standings engine maps RedraftRoster.ownerId onto Roster.platformUserId: they must be identical.
    for (const seat of seats) {
      const rr = await prisma.redraftRoster.findUniqueOrThrow({ where: { id: seat.redraftId } })
      expect(rr.ownerId).toBe(rosterById.get(seat.rosterId)!.platformUserId)
    }
    // Carried players are ordinary drafted players (Q6).
    expect(await prisma.redraftRosterPlayer.count({ where: { rosterId: { in: seats.map((s) => s.redraftId) }, acquisitionType: 'imported' } })).toBe(0)
    expect(await prisma.redraftRosterPlayer.count({ where: { rosterId: { in: seats.map((s) => s.redraftId) }, acquisitionType: 'drafted' } })).toBe(6)

    const pick = await prisma.futureDraftPick.findFirstOrThrow({ where: { leagueId: league.id } })
    expect(pick).toMatchObject({ originalRosterId: seats[2]!.rosterId, currentOwnerId: seats[0]!.rosterId })

    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId: league.id } })
    expect(draft.sleeperDraftId).toBeNull()
    expect((draft.slotOrder as Array<{ rosterId: string }>).map((s) => s.rosterId)).toEqual(seats.map((s) => s.rosterId))

    const fact = await prisma.matchupFact.findFirstOrThrow({ where: { leagueId: league.id } })
    expect(fact).toMatchObject({ teamA: seats[0]!.teamId, teamB: seats[1]!.teamId, winnerTeamId: seats[0]!.teamId })

    const members = await prisma.redraftLeagueMember.findMany({ where: { leagueId: league.id } })
    expect(new Map(members.map((m) => [m.userId, m.role]))).toEqual(new Map([[commish.id, 'COMMISSIONER'], [friend.id, 'MEMBER']]))
    const slots = await prisma.leagueEntrySlot.findMany({ where: { leagueId: league.id }, orderBy: { slotNumber: 'asc' } })
    expect(slots.map((s) => [s.rosterId, s.status])).toEqual(seats.map((s, i) => [s.rosterId, i < 2 ? 'FILLED' : 'OPEN']))
    expect(await prisma.redraftLeagueChatRoom.count({ where: { leagueId: league.id } })).toBe(1)
    expect(await prisma.leagueChatMessage.count({ where: { leagueId: league.id } })).toBe(1)

    const conversion = await prisma.leagueNativeConversion.findUniqueOrThrow({ where: { leagueId: league.id } })
    expect(conversion).toMatchObject({ status: 'applied', fromPlatform: 'sleeper', fromPlatformLeagueId: league.platformLeagueId, fromSeason: 2026 })
    expect((conversion.snapshot as { league: { platform: string } }).league.platform).toBe('sleeper')

    // A retry is a receipt, not a second switch.
    expect(await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })).toEqual({ kind: 'already_converted', conversionId: conversion.id })
  })

  it('undo puts every row back exactly, after a seat claim, roster moves, a pick trade, a trade and a claim on AllFantasy', async () => {
    const { league, commish, seats, tag } = await seedImportedLeague()
    const before = await captureLeague(league.id)

    // Nothing to undo before a switch.
    expect(await previewNativeUndo(prisma, league.id)).toEqual({ status: 'none' })
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    await new Promise((r) => setTimeout(r, 10))

    // Positive control on the comparison: the switch itself must make it differ, or "equal after undo" proves nothing.
    expect(await captureLeague(league.id)).not.toEqual(before)
    const fresh = await previewNativeUndo(prisma, league.id)
    expect(fresh).toMatchObject({ status: 'open', fromPlatform: 'sleeper', discards: [] })

    // A league that runs on AllFantasy for a while: a new manager claims the open team through its link, a player is
    // added and another dropped, a pick changes hands, a trade is proposed and a waiver claim filed.
    const joiner = await prisma.appUser.create({ data: { email: `nc-${tag}-j@nativeconv.invalid`, username: `nc-${tag}-j` } })
    created.userIds.push(joiner.id)
    const { validateFantasyInviteCode } = await import('@/lib/league-invite')
    const invite = await prisma.leagueInvite.findFirstOrThrow({ where: { leagueId: league.id, isActive: true } })
    expect(await validateFantasyInviteCode(invite.token, { userId: joiner.id })).toMatchObject({ valid: true, preview: { leagueId: league.id } })
    expect(await prisma.$transaction((tx) => assignLeagueSeat(tx, { leagueId: league.id, rosterId: seats[2]!.rosterId, userId: joiner.id }))).toMatchObject({ ok: true })
    expect(await prisma.leagueTeam.findUnique({ where: { id: seats[2]!.teamId } })).toMatchObject({
      teamName: 'Team 3', claimedByUserId: joiner.id, externalId: seats[2]!.rosterId,
    })
    await prisma.redraftRosterPlayer.create({ data: { rosterId: seats[0]!.redraftId, playerId: 'af-free-agent', playerName: 'Free Agent', position: 'WR', sport: 'NFL', slotType: 'bench', acquisitionType: 'waiver' } })
    const dropped = await prisma.redraftRosterPlayer.findFirstOrThrow({ where: { rosterId: seats[1]!.redraftId } })
    await prisma.redraftRosterPlayer.update({ where: { id: dropped.id }, data: { droppedAt: new Date() } })
    await prisma.futureDraftPick.updateMany({ where: { leagueId: league.id }, data: { currentOwnerId: seats[1]!.rosterId } })
    await prisma.afLeagueTrade.create({ data: { leagueId: league.id, proposedByUserId: commish.id, proposerRosterId: seats[0]!.rosterId, receiverRosterId: seats[1]!.rosterId } })
    await prisma.waiverClaim.create({ data: { leagueId: league.id, rosterId: seats[0]!.rosterId, addPlayerId: 'af-other', userId: commish.id } })

    const preview = await previewNativeUndo(prisma, league.id)
    if (preview.status !== 'open') throw new Error(`undo should be open, got ${preview.status}`)
    expect(Object.fromEntries(preview.discards.map((d) => [d.code, d.count]))).toEqual({
      trades: 1, waiver_claims: 1, players_added: 1, players_dropped: 1, joined: 1,
    })

    // A token from before the activity is refused, and refuses BEFORE writing anything.
    const stale = undoNativeConversion(prisma, { leagueId: league.id, userId: commish.id, token: (fresh as { token: string }).token })
    await expect(stale).rejects.toBeInstanceOf(NativeUndoRefusal)
    await expect(stale).rejects.toMatchObject({ code: 'changed', preview: { token: preview.token } })
    expect((await prisma.league.findUniqueOrThrow({ where: { id: league.id } })).platform).toBe('manual')

    const result = await undoNativeConversion(prisma, { leagueId: league.id, userId: commish.id, token: preview.token })
    expect(result).toMatchObject({ kind: 'undone', notRestored: [] })

    // Every row the switch or the activity touched is back, field for field.
    expect(await captureLeague(league.id)).toEqual(before)
    const conversion = await prisma.leagueNativeConversion.findUniqueOrThrow({ where: { leagueId: league.id } })
    expect(conversion).toMatchObject({ status: 'undone', undoneByUserId: commish.id })
    // The re-import refusal (step 5) lets go, chat is untouched, and the switch can run again later.
    expect(await findConvertedLeague({ platform: 'sleeper', platformLeagueIds: [league.platformLeagueId] })).toBeNull()
    expect(await prisma.leagueChatMessage.count({ where: { leagueId: league.id } })).toBe(1)
    expect(await previewNativeUndo(prisma, league.id)).toEqual({ status: 'none' })
    await expect(convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })).resolves.toMatchObject({ kind: 'converted' })
  })

  it('undo closes for good once the league has a newer season', async () => {
    const { league, commish } = await seedImportedLeague()
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    expect(await previewNativeUndo(prisma, league.id)).toMatchObject({ status: 'open' })

    await prisma.redraftSeason.create({ data: { leagueId: league.id, sport: 'NFL', season: 2027, status: 'setup', totalWeeks: 14, playoffStartWeek: 15, currentWeek: 1 } })
    expect(await previewNativeUndo(prisma, league.id)).toMatchObject({ status: 'closed', reason: expect.stringContaining('2027') })
    const conversion = await prisma.leagueNativeConversion.findUniqueOrThrow({ where: { leagueId: league.id } })
    expect(conversion.undoClosedAt).not.toBeNull()
    await expect(undoNativeConversion(prisma, { leagueId: league.id, userId: commish.id, token: 'any' })).rejects.toMatchObject({ code: 'closed' })
    expect((await prisma.league.findUniqueOrThrow({ where: { id: league.id } })).platform).toBe('manual')
  })

  it('copies normalized provider history, activates roles, and keeps unplayed pairings for a midseason outbreak', async () => {
    const { league, commish, seats, platformLeagueId, tag } = await seedImportedLeague()
    const lastSettledWeek = 1
    const third = await prisma.appUser.create({ data: { email: `nc-${tag}-third@nativeconv.invalid`, username: `nc-${tag}-third` } })
    created.userIds.push(third.id)
    await prisma.leagueTeam.update({ where: { id: seats[2]!.teamId }, data: { claimedByUserId: third.id } })
    await prisma.league.update({ where: { id: league.id }, data: { status: 'in_season' } })
    await prisma.redraftSeason.update({ where: { leagueId_season: { leagueId: league.id, season: 2026 } }, data: { status: 'in_season' } })
    await prisma.weeklyMatchup.deleteMany({ where: { leagueId: platformLeagueId, week: 1 } })
    await prisma.teamPerformance.createMany({ data: [
      { teamId: seats[0]!.teamId, week: 1, season: 2026, points: 101, opponent: seats[1]!.teamId, result: 'W' },
      { teamId: seats[1]!.teamId, week: 1, season: 2026, points: 99, opponent: seats[0]!.teamId, result: 'L' },
      { teamId: seats[2]!.teamId, week: 1, season: 2026, points: 80 },
    ] })
    const universe = await prisma.zombieUniverse.create({ data: { name: `Local rehearsal ${tag}`, createdByUserId: commish.id } })
    await prisma.zombieLeague.create({ data: { leagueId: league.id, universeId: universe.id, season: 2026, status: 'external', teamCount: 3 } })
    const kickoff = await prisma.sportsGame.create({ data: {
      sport: 'NFL', externalId: `nc-kickoff-${tag}`, source: 'api_sports', homeTeam: 'KC', awayTeam: 'BUF',
      season: 2026, seasonType: 'regular', week: 2, startTime: new Date(Date.now() + 86_400_000), expiresAt: new Date(Date.now() + 172_800_000),
    } })
    const { takeOverImportedZombieLeague } = await import('@/lib/zombie/importedTakeover')
    const items = { serum: 0, weapon_knife: 0, weapon_axe: 0, weapon_bow: 0, weapon_gun: 0, weapon_bomb: 0 }
    const input = { action: 'takeover', season: 2026, lastSettledWeek, confirmed: true, confirmSchedule: true,
      reason: 'Staging review of the previous period.',
      teams: [
        { rosterId: seats[0]!.rosterId, role: 'Whisperer', items, ambushes: 2, revealed: false },
        { rosterId: seats[1]!.rosterId, role: 'Survivor', items: { ...items, serum: 1, weapon_axe: 1 }, ambushes: 0, revealed: true },
        { rosterId: seats[2]!.rosterId, role: 'Zombie', items, ambushes: 0, revealed: true },
      ],
    } as const
    const request = { ...input, teams: [...input.teams] }
    try {
      await expect(convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })).rejects.toMatchObject({
        blockers: [expect.objectContaining({ code: 'season_in_progress' })],
      })
      await expect(takeOverImportedZombieLeague(league.id, commish.id, { ...request, confirmSchedule: false })).rejects.toThrow('round-robin')
      expect(await prisma.leagueNativeConversion.count({ where: { leagueId: league.id } })).toBe(0)
      expect((await prisma.league.findUniqueOrThrow({ where: { id: league.id } })).platform).toBe('sleeper')
      await expect(takeOverImportedZombieLeague(league.id, commish.id, request)).resolves.toEqual({ firstWeek: 2 })
      const z = await prisma.zombieLeague.findUniqueOrThrow({ where: { leagueId: league.id }, include: { whispererRecord: true } })
      expect(z).toMatchObject({ status: 'active', currentWeek: 2, whispererRecord: { ambushesRemaining: 2, isPubliclyRevealed: false } })
      const scheduled = await prisma.redraftMatchup.findMany({ where: { leagueId: league.id }, orderBy: { week: 'asc' } })
      expect(scheduled.filter(row => row.status === 'final').map(row => row.homeScore)).toEqual(expect.arrayContaining([80]))
      expect(scheduled.filter(row => row.week >= 2).every(row => row.status === 'scheduled' && row.homeScore === 0)).toBe(true)
      expect(await prisma.zombieTeamItem.count({ where: { zombieLeagueId: z.id } })).toBe(2)
      expect(await prisma.zombieAuditLog.count({ where: { zombieLeagueId: z.id, eventType: 'imported_takeover' } })).toBe(1)
    } finally {
      await prisma.sportsGame.delete({ where: { id: kickoff.id } })
    }
  })

  it('a finished Sleeper best ball Guilly league switches, keeps last season closed, and renews into a season it can chop', async () => {
    const { league, commish, seats } = await seedImportedLeague()
    await asBestBallGuilly(league, seats, 'complete')
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })

    const { getGuillotineConfig, isGuillotineLeague } = await import('@/lib/guillotine/GuillotineLeagueConfig')
    const { isBestBallGuillotine } = await import('@/lib/guillotine/guillotineBestBall')
    const { runNativeGuillotineWeek } = await import('@/lib/guillotine/nativeGuillotineWeek')
    const { renewRedraftLeague } = await import('@/lib/redraft/offseason/renewRedraftLeague')
    const after = await prisma.league.findUniqueOrThrow({ where: { id: league.id } })
    expect(await isGuillotineLeague(league.id)).toBe(true)
    expect(await getGuillotineConfig(league.id)).toMatchObject({ teamsPerChop: 1, eliminationStartWeek: 1 })
    expect(isBestBallGuillotine(after)).toBe(true)
    expect(after).toMatchObject({ guillotineMode: true, bestBallMode: false, playoffTeams: 0, lifecycleState: 'offseason' })

    // Sleeper finished this season. It is closed here, and the weekly chop never opens it: no chop, no champion made up.
    const old = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id } })
    expect(old.status).toBe('complete')
    expect(await runNativeGuillotineWeek({ seasonId: old.id, currentFantasyWeek: 0 })).toMatchObject({ outcome: 'season_complete', reason: 'played_on_host' })
    expect(await prisma.leagueChampionship.count({ where: { leagueId: league.id } })).toBe(0)

    // No draft came across with the import. Next season still opens, with a draft deep enough for 16 starters and 5 bench.
    const renewed = await renewRedraftLeague(league.id, commish.id, { draftOrder: 'random' })
    expect(renewed).toMatchObject({ ok: true, season: 2027 })
    const next = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id, season: 2027 }, include: { rosters: true } })
    expect(next).toMatchObject({ status: 'setup', currentWeek: 0 })
    expect(next.totalWeeks).toBeGreaterThanOrEqual(14)
    expect(next.playoffStartWeek).toBe(next.totalWeeks + 1)
    expect(next.rosters.map((r) => r.isEliminated)).toEqual([false, false, false])
    expect(await prisma.draftSession.findFirstOrThrow({ where: { leagueId: league.id } })).toMatchObject({ status: 'pre_draft', draftType: 'snake', rounds: 21, teamCount: 3 })
    // A chop marks the team through its link, so every link must now name the new season's row, each its own.
    const links = (await prisma.roster.findMany({ where: { leagueId: league.id } })).map((r) => r.redraftRosterId)
    expect([...links].sort()).toEqual(next.rosters.map((r) => r.id).sort())
  })

  it.each(['complete', 'pre_draft'] as const)('undo puts a %s best ball Guilly league back exactly, season and chop settings included', async (status) => {
    const { league, commish, seats } = await seedImportedLeague()
    await asBestBallGuilly(league, seats, status)
    const before = { ...(await captureLeague(league.id)), guilly: await captureGuilly(league.id) }
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    expect((await captureGuilly(league.id)).chopRows).toBe(1)
    const preview = await previewNativeUndo(prisma, league.id)
    if (preview.status !== 'open') throw new Error('Expected conversion to be reversible')
    await undoNativeConversion(prisma, { leagueId: league.id, userId: commish.id, token: preview.token })
    expect({ ...(await captureLeague(league.id)), guilly: await captureGuilly(league.id) }).toEqual(before)
  })

  it('a Sleeper Guilly league that has not drafted yet switches, and its season is the full Guilly length', async () => {
    const { league, commish, seats } = await seedImportedLeague()
    await asBestBallGuilly(league, seats, 'pre_draft')
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id } })
    expect(season).toMatchObject({ season: 2026, status: 'setup', currentWeek: 0 })
    expect(season.totalWeeks).toBeGreaterThanOrEqual(14)
    expect(season.playoffStartWeek).toBe(season.totalWeeks + 1)
    expect((await prisma.league.findUniqueOrThrow({ where: { id: league.id } })).lifecycleState).toBe('pre_draft')
    expect((await prisma.leagueSettings.findUniqueOrThrow({ where: { leagueId: league.id } })).rounds).toBe(21)
  })

  it('closes the finished season of any league type, so its next season can start', async () => {
    const { league, commish } = await seedImportedLeague()
    await prisma.redraftSeason.updateMany({ where: { leagueId: league.id }, data: { status: 'in_season' } })
    await convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    expect((await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId: league.id } })).status).toBe('complete')
    // A league that keeps its players from year to year: its next draft is a rookie draft, so its rounds are left alone.
    expect((await prisma.leagueSettings.findUniqueOrThrow({ where: { leagueId: league.id } })).rounds).toBe(15)
    expect(await prisma.guillotineLeagueConfig.count({ where: { leagueId: league.id } })).toBe(0)
  })

  it('refuses while another copy of the league exists, and writes nothing', async () => {
    const { league, commish, friend, platformLeagueId } = await seedImportedLeague()
    const copy = await prisma.league.create({
      data: { userId: friend.id, platform: 'sleeper', platformLeagueId, name: 'Their copy', season: 2026, sport: 'NFL', status: 'complete' },
    })
    created.leagueIds.push(copy.id)

    const attempt = convertImportedLeagueInPlace(prisma, { leagueId: league.id, userId: commish.id })
    await expect(attempt).rejects.toBeInstanceOf(NativeConversionRefusal)
    await expect(attempt).rejects.toMatchObject({ blockers: [expect.objectContaining({ code: 'duplicate_copies' })] })

    expect((await prisma.league.findUniqueOrThrow({ where: { id: league.id } })).platform).toBe('sleeper')
    expect((await prisma.leagueTeam.findMany({ where: { leagueId: league.id } })).map((t) => t.externalId).sort()).toEqual(['1', '2', '3'])
    expect(await prisma.leagueNativeConversion.count({ where: { leagueId: league.id } })).toBe(0)
  })
})
