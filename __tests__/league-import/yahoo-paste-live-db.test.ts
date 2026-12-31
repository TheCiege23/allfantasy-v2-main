// @vitest-environment node
/**
 * One Yahoo league, first pasted and then read from Yahoo, against a real PostgreSQL: the real preview
 * payload, commissioner gate, commit, bootstrap, season tables, "Sync now" and background sync.
 *
 * ⚠ WHY A DATABASE. Everything a manager has on a team hangs off rows in six tables that each spell the
 * team's key their own way. Every module here has its own mocked tests, and with all of them green a pasted
 * team still lost its season roster when the league went live: nothing had renamed that one key.
 *
 * Only the edges are stubbed: Yahoo itself, notifications, rank, avatars and the history backfill.
 *
 * Runs only when RUN_YAHOO_PASTE_DB=1 and DATABASE_URL names the disposable local `yahoopaste` database
 * (.github/workflows/yahoo-paste-live-db.yml). It empties tables between tests. Skipped everywhere else.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_YAHOO_PASTE_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/yahoopaste[a-z0-9]*$/.test(target.pathname)) {
    throw new Error('The pasted-Yahoo-league test needs the disposable local yahoopaste database')
  }
}

const edges = vi.hoisted(() => ({
  /** What Yahoo answers, by the account asking. */
  yahoo: {} as Record<string, unknown>,
  told: [] as string[],
  network: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', async (orig) => {
  const real = await orig<typeof import('@/lib/league-import/yahoo/YahooLeagueFetchService')>()
  return {
    ...real,
    fetchYahooLeagueForImport: vi.fn(async (userId: string) => {
      const answer = edges.yahoo[userId]
      if (!answer) throw new real.YahooImportConnectionError('Yahoo is not connected')
      const { resolveYahooConnectedPlayerIds } = await import('@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver')
      return (await resolveYahooConnectedPlayerIds(structuredClone(answer) as never)).payload
    }),
  }
})
vi.mock('@/lib/league-import/yahoo/YahooHistoricalBackfillService', () => ({
  syncYahooHistoricalBackfillAfterImport: vi.fn(async (args: { userId: string }) => {
    edges.told.push(`history read as ${args.userId}`)
    return { success: true, seasonsDiscovered: 0, seasonsImported: 0 }
  }),
}))
vi.mock('@/lib/league-join/notifyCommissionerOfJoin', () => ({
  notifyCommissionerOfJoin: vi.fn(async (args: { joinerUserId: string }) => void edges.told.push(`commissioner told of ${args.joinerUserId}`)),
  notifyLeagueMatesOfJoin: vi.fn(async (args: { joinerUserId: string }) => void edges.told.push(`league told of ${args.joinerUserId}`)),
}))
vi.mock('@/lib/rank/calculateRank', () => ({ calculateAndSaveRank: vi.fn(async () => null) }))
vi.mock('@/lib/league-import/avatarMirror', () => ({ mirrorImportAvatars: vi.fn(async () => undefined) }))

import { prisma } from '@/lib/prisma'
import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'
import { buildCanonicalImportBundle } from '@/lib/league-import/canonicalImportNormalizer'
import { persistImportWithCanonicalAudit } from '@/lib/league-import/importPersistenceService'
import { resyncImportedLeague } from '@/lib/league-import/resyncImportUtility'
import { assertImportCommissioner } from '@/lib/league-import/commissionerGate'
import { importerManagerIdForRosters } from '@/lib/league-import/importerManagerId'
import { importPublicEspnLeagueAsMember } from '@/lib/league-import/espn/espnPublicMemberImport'
import { ImportedLeagueAlreadyLiveError, ImportedLeagueConflictError } from '@/lib/league-import/ImportedLeagueCommitService'
import { SYSTEM_LEAGUE_OWNER_ID } from '@/lib/league-import/systemLeagueOwner'
import { mergeYahooSnapshotPage } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotModel'
import { emptyYahooSnapshot } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotTypes'
import { loadYahooSnapshotPayload, saveYahooSnapshot, yahooSnapshotExisting } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotStore'
import { applySleeperScopeToLeague } from '@/lib/import-os/collector/applySleeperLeagueSync'
import { manualRefreshConnectedSleeperLeague } from '@/lib/import-os/collector/manualRefresh'
import { refreshLineupsNow } from '@/lib/import-os/collector/lineupRefresh'
import { ANOTHER_YAHOO_LEAGUE, ANOTHER_YAHOO_LEAGUE_MESSAGE, pastedYahooLeague } from '@/lib/league-import/yahoo/pastedYahooLeague'
import { resolveRedraftRosterLookup, resolveRedraftRosterLookupReadOnly } from '@/lib/redraft/redraftRosterIdentity'

const NUMBER = '424242'
const PASTED = `yahoo-snapshot:${NUMBER}`
const LIVE = `470.l.${NUMBER}`
const TRADE = `${LIVE}.tr.7`

const FIRST = ['Aaron', 'Brock', 'Caleb', 'Derrick', 'Ezekiel', 'Garrett', 'Hollis', 'Isiah', 'Jaylen', 'Kenneth']
const LAST = ['Archer', 'Boswell', 'Carver', 'Dalton', 'Easton', 'Fletcher', 'Granger', 'Hatcher', 'Ivory', 'Jensen']
const POSITIONS = ['QB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'WR']
const NFL_TEAMS = ['KC', 'BUF', 'PHI', 'DAL', 'SF', 'GB', 'MIA', 'SEA', 'DET', 'CHI']
const PLAYERS = Array.from({ length: 80 }, (_, i) => ({
  n: i,
  name: `${FIRST[i % 10]} ${LAST[Math.floor(i / 10)]}`,
  position: POSITIONS[i % 8]!,
  team: NFL_TEAMS[(i * 3) % 10]!,
}))
const playersOf = (index: number) => PLAYERS.slice(index * 8, index * 8 + 8)

/** `yahoo` is Yahoo's own number for the team; `rank` is its place in the table, which a paste numbers it by. */
type Team = { yahoo: number; rank: number; name: string; manager: string }
const TEAMS: Team[] = [
  { yahoo: 1, rank: 4, name: 'Alpha Dogs', manager: 'Ana' },
  { yahoo: 2, rank: 1, name: 'Blitz Kids', manager: 'Ben' },
  { yahoo: 3, rank: 7, name: 'Cleat Wave', manager: 'Cam' },
  { yahoo: 4, rank: 2, name: '4th & Short Darren', manager: 'Darren' },
  { yahoo: 5, rank: 10, name: 'End Zone Elves', manager: 'Eve' },
  { yahoo: 6, rank: 3, name: '🔥🔥🔥', manager: 'Fay' },
  { yahoo: 7, rank: 9, name: 'Gridiron Ghosts', manager: 'Gus' },
  { yahoo: 8, rank: 5, name: 'Hail Marys', manager: 'Hal' },
  { yahoo: 9, rank: 8, name: 'Ivy League', manager: 'Ivy' },
  { yahoo: 10, rank: 6, name: 'Jet Sweep', manager: 'Jay' },
]
type Changes = Partial<Record<number, Partial<Team>>>
const teamsWith = (changes: Changes) => TEAMS.map((team, index) => ({ ...team, ...changes[team.yahoo], index }))
const liveKey = (yahoo: number) => `${LIVE}.t.${yahoo}`

const SLOTS = [['QB', 1], ['RB', 2], ['WR', 3], ['TE', 1], ['K', 1], ['BN', 4]].map(([position, count]) => ({ position, count }))

/** The league's pages as somebody copied them, built the way the paste screen builds them. */
function pastedPages(changes: Changes = {}, options: { rosters?: boolean } = {}) {
  const teams = teamsWith(changes).sort((a, b) => a.rank - b.rank)
  const pages = [
    {
      kind: 'settings', leagueName: 'Sunday Funday', numTeams: 10, season: 2026, scoringType: 'Head-to-Head - Points', draftType: 'Live',
      usesFaab: true, playoffStartWeek: 15, playoffTeams: 6, tradeEndDate: null, rosterPositions: SLOTS,
      scoring: [{ group: 'offense', name: 'Passing Yards', points: 0.04 }, { group: 'offense', name: 'Receptions', points: 0.5 }],
    },
    {
      kind: 'standings',
      teams: teams.map((t) => ({
        rank: t.rank, teamName: t.name, managerName: t.manager, wins: 11 - t.rank, losses: t.rank, ties: 0, pointsFor: 1500 - t.rank, pointsAgainst: 1300,
      })),
    },
    {
      kind: 'draft',
      picks: teams.map((t, i) => {
        const player = playersOf(t.index)[0]!
        return { round: 1, pick: i + 1, teamName: t.name, playerName: player.name, position: player.position, nflTeam: player.team }
      }),
    },
    ...(options.rosters === false ? [] : teams.map((t) => ({
      kind: 'roster', teamName: t.name, managerName: t.manager,
      players: playersOf(t.index).map((p, i) => ({ slot: i < 6 ? p.position : 'BN', playerName: p.name, position: p.position, nflTeam: p.team })),
    }))),
  ]
  return pages.reduce((snapshot, page) => mergeYahooSnapshotPage(snapshot, page as never), emptyYahooSnapshot(NUMBER))
}

/** What Yahoo answers for the league, with every manager's id hidden, as it does for a real one. */
function fromYahoo(viewer: number, options: { commissioners?: number[]; changes?: Changes } = {}) {
  const commissioners = options.commissioners ?? [1]
  const teams = teamsWith(options.changes ?? {})
  return {
    sourceInput: LIVE, resolvedFromLeagueList: false,
    league: {
      leagueKey: LIVE, leagueId: NUMBER, name: 'Sunday Funday', sport: 'NFL', season: 2026, numTeams: 10, draftStatus: 'postdraft',
      currentWeek: 16, startWeek: 1, endWeek: 17, isFinished: false, url: null,
    },
    settings: {
      draftType: 'live', scoringType: 'head', usesPlayoff: true, playoffStartWeek: 15, playoffTeamCount: 6, usesPlayoffReseeding: null,
      usesLockEliminatedTeams: null, usesFaab: true, tradeEndDate: null, tradeRatifyType: null, rosterPositions: SLOTS,
      statCategories: [{ statId: '4', name: 'Passing Yards', displayName: 'Pass Yds', enabled: true, positionType: 'O' }],
      statModifiers: [{ statId: '4', value: 0.04 }], raw: { scoring_type: 'head' },
    },
    teams: teams.map((t) => {
      const players = playersOf(t.index)
      const ids = players.map((p) => `470.p.${9000 + p.n}`)
      return {
        teamKey: liveKey(t.yahoo), teamId: String(t.yahoo), managerId: String(t.yahoo), managerGuid: '--hidden--', managerName: t.manager,
        teamName: t.name, logoUrl: null, wins: 12 - t.rank, losses: t.rank, ties: 0, rank: t.rank, pointsFor: 1600 - t.rank, pointsAgainst: 1310,
        faabBalance: 40, waiverPriority: t.rank, clinchedPlayoffs: false, rosterPlayerIds: ids, starterPlayerIds: ids.slice(0, 6),
        reservePlayerIds: [], minorsPlayerIds: [], rosterFetchStatus: 'fetched',
        playerMap: Object.fromEntries(players.map((p, i) => [ids[i], { name: p.name, position: p.position, team: p.team }])),
      }
    }),
    schedule: [], scheduleWeeksExpected: null, scheduleWeeksCovered: 0, previousSeasons: [], failedRosterTeamKeys: [],
    transactions: [{
      transactionId: TRADE, type: 'trade', status: 'successful', createdAt: '2026-10-20T15:00:00.000Z', teamKeys: [liveKey(1), liveKey(2)],
      adds: { '470.p.9000': liveKey(2), '470.p.9008': liveKey(1) }, drops: { '470.p.9000': liveKey(1), '470.p.9008': liveKey(2) },
    }],
    draftPicks: teams.map((t, i) => ({
      round: 1, pickNumber: i + 1, teamKey: liveKey(t.yahoo), playerId: `470.p.${9000 + playersOf(t.index)[0]!.n}`,
      playerName: playersOf(t.index)[0]!.name, position: playersOf(t.index)[0]!.position, team: playersOf(t.index)[0]!.team,
    })),
    viewerTeamKey: liveKey(viewer), viewerSignal: 'yahoo_marker',
    commissionerTeamKeys: commissioners.map(liveKey), headCommissionerTeamKeys: commissioners.slice(0, 1).map(liveKey),
  }
}

/** The commit route's owner path: the gate, the read, the audited persist. */
async function importAs(userId: string, sourceId: string, body: { attest?: boolean; pick?: string; update?: boolean } = {}) {
  const gate = await assertImportCommissioner({
    appUserId: userId, provider: 'yahoo', sourceLeagueId: sourceId, requireCommissioner: true,
    attestation: body.attest ? { accepted: true } : undefined,
  } as never)
  if (!gate.ok) throw new Error(`the gate refused ${userId}`)
  const read = await runImportedLeagueNormalizationPipeline({ provider: 'yahoo', sourceId, userId })
  if (!read.success) throw new Error(read.error)
  const { persisted } = await persistImportWithCanonicalAudit({
    userId, provider: 'yahoo', normalized: read.normalized, canonical: buildCanonicalImportBundle(read.normalized),
    allowUpdateExisting: body.update === true, confirmReimportOfDeleted: false,
    importerSourceManagerId: importerManagerIdForRosters('yahoo', gate.sourceManagerId, read.normalized.rosters),
    importerSourceTeamId: body.pick ?? null,
    importerIsProvenCommissioner: gate.isCommissioner === true && gate.verification === 'api',
    refuseSecondCopy: true,
  })
  return persisted
}

/** The commit route's member path for a pasted league: no "I'm the commissioner", so AllFantasy holds it. */
async function pasteAsMember(userId: string, pick: string, update = false) {
  const read = await runImportedLeagueNormalizationPipeline({ provider: 'yahoo', sourceId: PASTED, userId })
  if (!read.success) throw new Error(read.error)
  const canonical = buildCanonicalImportBundle(read.normalized)
  const out = await importPublicEspnLeagueAsMember({
    userId, normalized: read.normalized, claimSourceTeamId: pick, platform: 'yahoo', refreshExisting: update,
    persistAsOwner: async (owner, opts) =>
      (await persistImportWithCanonicalAudit({
        userId: owner, provider: 'yahoo', normalized: read.normalized, canonical,
        allowUpdateExisting: Boolean(opts?.allowUpdateExisting), confirmReimportOfDeleted: false,
      })).persisted,
  })
  if (!out.ok) throw new Error(`${out.code}: ${out.error}`)
  return out
}

/** The key the review screen shows this team under, which is what a person's pick sends back. */
async function pickOf(userId: string, teamName: string): Promise<string> {
  const payload = await loadYahooSnapshotPayload(userId, PASTED)
  return payload.teams.find((team) => team.teamName === teamName)!.teamKey
}

type StoredTeam = {
  id: string; key: string; name: string; claimed: string | null; managerId: string | null; lifecycle: string
  rosterId: string; rosterKey: string; rosterTeamKey: string; players: number; firstPlayer: string; seasonRosterId: string; seasonKey: string
}
async function teamsOf(leagueId: string): Promise<Map<string, StoredTeam>> {
  const rows = await prisma.$queryRaw<StoredTeam[]>`
    SELECT t.id, t."externalId" AS key, t."teamName" AS name, t."claimedByUserId" AS claimed, t."platformUserId" AS "managerId",
           t."lifecycleState"::text AS lifecycle, r.id AS "rosterId", r."platformUserId" AS "rosterKey",
           r."playerData"->'import'->>'sourceTeamId' AS "rosterTeamKey", jsonb_array_length(r."playerData"->'players') AS players,
           r."playerData"->'players'->>0 AS "firstPlayer", rr.id AS "seasonRosterId", rr."ownerId" AS "seasonKey"
    FROM league_teams t
    LEFT JOIN rosters r ON r."leagueId" = t."leagueId" AND r."playerData"->>'source_team_id' = t."externalId"
    LEFT JOIN redraft_rosters rr ON rr.id = r."redraftRosterId"
    WHERE t."leagueId" = ${leagueId}`
  expect(rows).toHaveLength(10)
  expect(await prisma.roster.count({ where: { leagueId } })).toBe(10)
  expect(await prisma.redraftRoster.count({ where: { leagueId } })).toBe(10)
  return new Map(rows.map((row) => [row.name, row]))
}
const claimsOf = (teams: Map<string, StoredTeam>) =>
  Object.fromEntries([...teams.values()].filter((t) => t.claimed).map((t) => [t.name, t.claimed]))
const leagues = () => prisma.league.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, userId: true, platformLeagueId: true } })
async function isPaste(leagueId: string): Promise<boolean> {
  const { settings } = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
  return (settings as { yahoo_settings?: { source?: string } }).yahoo_settings?.source === 'yahoo_paste_snapshot'
}
/** The team lineups and trades find for this person. `use` is the first such read that writes. */
async function mySeasonTeam(userId: string, leagueId: string, use = false) {
  const { roster } = await (use ? resolveRedraftRosterLookup : resolveRedraftRosterLookupReadOnly)({ userId, leagueId })
  return roster ? { id: roster.id, name: roster.teamName } : null
}

/** Every team the paste had is still the same row in every table, under Yahoo's key, in Yahoo's ids. */
function expectSameTeamsNowLive(before: Map<string, StoredTeam>, after: Map<string, StoredTeam>, renamedTo: Record<string, string> = {}) {
  for (const [name, was] of before) {
    const now = after.get(renamedTo[name] ?? name)!
    const yahoo = TEAMS.find((t) => t.name === name)!.yahoo
    expect(now, name).toMatchObject({
      id: was.id, claimed: was.claimed, rosterId: was.rosterId, seasonRosterId: was.seasonRosterId,
      key: liveKey(yahoo), managerId: liveKey(yahoo), rosterTeamKey: liveKey(yahoo), lifecycle: 'CURRENT', players: 8,
    })
    expect([now.managerId, now.claimed], `${name}: the season roster is found by its owner key`).toContain(now.seasonKey)
    expect(now.firstPlayer).toMatch(/^sleeper:/)
  }
}

describe.skipIf(!enabled)('a pasted Yahoo league and Yahoo itself, on a real database', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    edges.yahoo = {}
    edges.told = []
    edges.network = []
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      edges.network.push(String(input))
      throw new Error('no network in this test')
    }))
    // TRUNCATE CASCADE rewrites hundreds of related tables and indexes on every case.
    // Delete the fixture rows instead. Deleting the leagues cascades to teams, rosters,
    // seasons and roster players. Clear claims first and reset the independent stores
    // in the same transaction so a failed seed cannot leave a partially reset fixture.
    await prisma.$transaction([
      prisma.leagueManagerClaim.deleteMany(),
      prisma.importRun.deleteMany(),
      prisma.league.deleteMany(),
      prisma.franchiseLeagueMember.deleteMany(),
      prisma.sportsDataCache.deleteMany(),
      prisma.playerIdentityMap.deleteMany(),
      prisma.leagueAuth.deleteMany(),
      prisma.leagueSyncState.deleteMany(),
      prisma.automationLock.deleteMany(),
      prisma.leagueTradeHistory.deleteMany(),
      prisma.tenant.upsert({ where: { id: 'allfantasy' }, update: {}, create: { id: 'allfantasy', name: 'AllFantasy', slug: 'allfantasy' } as never }),
      ...['ana', 'ben', 'eve', 'zed'].map((id) =>
        prisma.appUser.upsert({ where: { id }, update: {}, create: { id, email: `${id}@example.test`, username: id, passwordHash: 'x' } as never }),
      ),
      prisma.playerIdentityMap.createMany({
        data: PLAYERS.map((p) => ({
          sport: 'NFL', canonicalName: p.name, normalizedName: p.name.toLowerCase(), position: p.position, currentTeam: p.team, sleeperId: String(5000 + p.n),
        })) as never,
      }),
    ])
  }, 60_000)
  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma.$disconnect()
  })

  /** Ana runs the league, pasted it, ticked "I'm the commissioner" and picked a team. */
  async function anaPastes(pick = 'Alpha Dogs', changes: Changes = {}) {
    await saveYahooSnapshot('ana', pastedPages(changes))
    const { league } = await importAs('ana', PASTED, { attest: true, pick: await pickOf('ana', pick) })
    expect(await isPaste(league.id)).toBe(true)
    return { leagueId: league.id, before: await teamsOf(league.id) }
  }
  /** Eve is only a member, so AllFantasy holds the league she pasted. */
  async function evePastes(pick = 'End Zone Elves') {
    await saveYahooSnapshot('eve', pastedPages())
    const { league } = await pasteAsMember('eve', await pickOf('eve', pick))
    return { leagueId: league.id, before: await teamsOf(league.id) }
  }

  describe('the person who pasted it connects Yahoo', () => {
    it('importing it brings the pasted league to life, with everything on its teams', async () => {
      const { leagueId, before } = await anaPastes()
      const alpha = before.get('Alpha Dogs')!
      expect(alpha.key).toBe(`nfl.l.${NUMBER}.t.4`)
      const mine = await mySeasonTeam('ana', leagueId)
      expect(mine).toEqual({ id: alpha.seasonRosterId, name: 'Alpha Dogs' })
      const { settings } = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
      await prisma.league.update({
        where: { id: leagueId },
        data: { settings: { ...(settings as object), inviteCode: 'KEEP', collegeProTeamMap: { [alpha.key]: 'college-9' } } },
      })

      edges.yahoo.ana = fromYahoo(1)
      const live = await importAs('ana', LIVE)

      expect(live).toMatchObject({ league: { id: leagueId }, existed: true, joinedExisting: false, pastedCopyNowLive: true, incompleteSteps: [] })
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: LIVE }])
      expect(await isPaste(leagueId)).toBe(false)
      const after = await teamsOf(leagueId)
      expectSameTeamsNowLive(before, after)
      expect(claimsOf(after)).toEqual({ 'Alpha Dogs': 'ana' })
      expect(await mySeasonTeam('ana', leagueId)).toEqual(mine)
      const kept = (await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })).settings as Record<string, unknown>
      expect(kept.inviteCode).toBe('KEEP')
      expect(kept.collegeProTeamMap).toEqual({ [liveKey(1)]: 'college-9' })

      // Reading it again changes nothing, and pasting it now is refused rather than taking it backwards.
      await importAs('ana', LIVE, { update: true })
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
      await expect(importAs('ana', PASTED, { attest: true, update: true })).rejects.toBeInstanceOf(ImportedLeagueAlreadyLiveError)
      expect(await isPaste(leagueId)).toBe(false)
    })

    it('teams renamed in between are still the same teams', async () => {
      const { leagueId, before } = await anaPastes()
      edges.yahoo.ana = fromYahoo(1, { changes: { 1: { name: 'Totally New Name' }, 5: { name: 'Another One' } } })
      await importAs('ana', LIVE)
      expectSameTeamsNowLive(before, await teamsOf(leagueId), { 'Alpha Dogs': 'Totally New Name', 'End Zone Elves': 'Another One' })
    })

    it('a wrong team picked while pasting gives way to the one Yahoo names', async () => {
      const { leagueId } = await anaPastes('Blitz Kids')
      expect(await mySeasonTeam('ana', leagueId, true)).toMatchObject({ name: 'Blitz Kids' })
      edges.yahoo.ana = fromYahoo(1)
      await importAs('ana', LIVE)
      expect(claimsOf(await teamsOf(leagueId))).toEqual({ 'Alpha Dogs': 'ana' })
      expect(await mySeasonTeam('ana', leagueId, true)).toMatchObject({ name: 'Alpha Dogs' })
    })

    it('"Sync now" does it in place', async () => {
      const { leagueId, before } = await anaPastes()
      edges.yahoo.ana = fromYahoo(1)
      expect(await resyncImportedLeague({ userId: 'ana', provider: 'yahoo', sourceId: `nfl.l.${NUMBER}` })).toMatchObject({ ok: true, leagueId })
      expect(await leagues()).toHaveLength(1)
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
    })

    it('the background sync does it in place, and importing it afterwards still finds it', async () => {
      const { leagueId, before } = await anaPastes()
      edges.yahoo.ana = fromYahoo(1)
      const read = await runImportedLeagueNormalizationPipeline({ provider: 'yahoo', sourceId: `nfl.l.${NUMBER}`, userId: 'ana', currentStateOnly: true })
      if (!read.success) throw new Error(read.error)
      for (const scope of ['league_state', 'teams_rosters'] as const) {
        await applySleeperScopeToLeague({ leagueId, scope, normalized: read.normalized, reconcileRemovals: true } as never)
      }
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: `nfl.l.${NUMBER}` }])

      // Already live, so a second import is a conflict to confirm, and confirming updates this league.
      await expect(importAs('ana', LIVE)).rejects.toBeInstanceOf(ImportedLeagueConflictError)
      const updated = await importAs('ana', LIVE, { update: true })
      expect(updated.league.id).toBe(leagueId)
      expect(updated.pastedCopyNowLive).toBeUndefined()
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: LIVE }])
    })
  })

  it('is saved as current on the day its pages were read, not as never synced', async () => {
    const { leagueId } = await anaPastes()
    const row = () => prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const first = await row()
    const { pastedAt } = pastedYahooLeague(first)!
    expect(first).toMatchObject({ syncStatus: 'synced', lastSyncedAt: new Date(pastedAt!) })
    await saveYahooSnapshot('ana', pastedPages())
    await importAs('ana', PASTED, { attest: true, update: true })
    expect((await row()).lastSyncedAt!.getTime()).toBeGreaterThan(first.lastSyncedAt!.getTime())
    expect(pastedYahooLeague(await row())).not.toBeNull()
  })

  it('is known to the paste screen, as a paste and once Yahoo keeps it up to date', async () => {
    const { leagueId } = await anaPastes()
    const pages = pastedPages()
    const ana = { leagueId, name: 'Sunday Funday', runBy: 'me' }
    expect(await yahooSnapshotExisting('ana', pages)).toEqual({ ...ana, live: false, teamId: `nfl.l.${NUMBER}.t.4` })
    expect(await yahooSnapshotExisting('ben', pages)).toBeNull()
    edges.yahoo.ana = fromYahoo(1)
    await importAs('ana', LIVE)
    expect(await yahooSnapshotExisting('ana', pages)).toEqual({ ...ana, live: true, teamId: liveKey(1) })
  })

  it('is known to the paste screen of a member, but not of somebody who is not in it yet', async () => {
    const { leagueId } = await evePastes()
    const pages = pastedPages()
    expect(await yahooSnapshotExisting('eve', pages)).toEqual({
      leagueId, name: 'Sunday Funday', live: false, runBy: 'member', teamId: `nfl.l.${NUMBER}.t.10`,
    })
    expect(await yahooSnapshotExisting('ben', pages)).toBeNull()
  })

  describe('somebody in the league connects Yahoo and it syncs', () => {
    const NOW = new Date('2026-12-02T17:00:00.000Z')
    const connect = (userId: string) => prisma.leagueAuth.create({ data: { userId, platform: 'yahoo', oauthToken: 'test-only' } })
    const sync = (userId: string, leagueId: string) => manualRefreshConnectedSleeperLeague({ userId, leagueId, now: NOW })
    const lanes = () => prisma.leagueSyncState.findMany({
      orderBy: { runKey: 'asc' }, select: { runKey: true, externalLeagueId: true, syncStatus: true, lastError: true },
    })
    const teamRows = (leagueId: string) => prisma.leagueTeam.findMany({
      where: { leagueId }, orderBy: { externalId: 'asc' }, select: { id: true, externalId: true, teamName: true, claimedByUserId: true },
    })

    it("updates in place under Yahoo's own name, and its trades can be found", async () => {
      const { leagueId, before } = await anaPastes()
      await connect('ana')
      edges.yahoo.ana = fromYahoo(1)
      expect(await sync('ana', leagueId)).toMatchObject({ ok: true, sync: { status: 'completed', advancedFreshness: true } })

      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: LIVE }])
      expect(await isPaste(leagueId)).toBe(false)
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
      // Every reader looks a league's trades up by the name the league is stored under. One row for each side.
      const { platformLeagueId } = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
      const trades = await prisma.leagueTrade.findMany({ where: { history: { sleeperLeagueId: platformLeagueId } }, select: { transactionId: true } })
      expect(trades).toEqual([{ transactionId: TRADE }, { transactionId: TRADE }])
      // Its sync history came with it, and the next sync is an ordinary one of an ordinary league.
      expect(await lanes()).toMatchObject([{ runKey: `yahoo:${LIVE}:2026`, externalLeagueId: LIVE, syncStatus: 'completed' }])
      expect(await sync('ana', leagueId)).toMatchObject({ ok: true, sync: { status: 'completed' } })
      expect(await lanes()).toHaveLength(1)
    })

    it('a member who pasted it can do it, though AllFantasy holds the league', async () => {
      const { leagueId, before } = await evePastes()
      await connect('eve')
      edges.yahoo.eve = fromYahoo(5, { commissioners: [2] })
      expect(await sync('eve', leagueId)).toMatchObject({ ok: true, sync: { status: 'completed' } })
      expect(await leagues()).toEqual([{ id: leagueId, userId: SYSTEM_LEAGUE_OWNER_ID, platformLeagueId: LIVE }])
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
    })

    it('it does not matter how many joined it before the one who connects', async () => {
      const { leagueId } = await evePastes()
      for (const [userId, team] of [['ben', 'Blitz Kids'], ['zed', 'Ivy League'], ['ana', 'Alpha Dogs']] as const) {
        await saveYahooSnapshot(userId, pastedPages())
        expect(await pasteAsMember(userId, await pickOf(userId, team), true)).toMatchObject({ league: { id: leagueId }, joinedExisting: true })
      }
      await connect('ana')
      edges.yahoo.ana = fromYahoo(1)
      expect(await sync('ana', leagueId)).toMatchObject({ ok: true, sync: { status: 'completed' } })
      expect(await isPaste(leagueId)).toBe(false)
    })

    it('a quick roster refresh first is enough to stop calling it a paste', async () => {
      const { leagueId, before } = await anaPastes()
      await connect('ana')
      edges.yahoo.ana = fromYahoo(1)
      expect((await refreshLineupsNow({ userId: 'ana', leagueId, now: NOW })).attempted).toMatchObject([{ status: 'refreshed' }])
      expectSameTeamsNowLive(before, await teamsOf(leagueId))
      // Its rules are still the pasted ones, so it keeps its name until a full sync has read those too.
      expect(await isPaste(leagueId)).toBe(true)
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: `nfl.l.${NUMBER}` }])
      expect(pastedYahooLeague(await prisma.league.findUniqueOrThrow({ where: { id: leagueId } }))).toBeNull()

      await sync('ana', leagueId)
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: LIVE }])
      expect((await lanes()).map((lane) => lane.runKey)).toEqual([`yahoo:${LIVE}:2026`, `yahoo:${LIVE}:2026:active`])
    })

    it('a number typed wrong never lets another league be written over the pasted one', async () => {
      const strangers = Object.fromEntries(TEAMS.map((t) => [t.yahoo, { name: `Stranger ${t.yahoo}`, manager: `Nobody${t.yahoo}` }]))
      await saveYahooSnapshot('ana', pastedPages(strangers, { rosters: false }))
      const paste = await importAs('ana', PASTED, { attest: true, pick: await pickOf('ana', 'Stranger 1') })
      const before = await teamRows(paste.league.id)
      await connect('ana')
      edges.yahoo.ana = fromYahoo(1)

      expect(await sync('ana', paste.league.id)).toMatchObject({ ok: true, sync: { status: 'skipped', advancedFreshness: false } })
      expect(await lanes()).toMatchObject([
        { runKey: `yahoo:nfl.l.${NUMBER}:2026`, syncStatus: 'skipped', lastError: expect.stringContaining(ANOTHER_YAHOO_LEAGUE) },
      ])
      expect(await resyncImportedLeague({ userId: 'ana', provider: 'yahoo', sourceId: `nfl.l.${NUMBER}` })).toEqual({
        ok: false, error: ANOTHER_YAHOO_LEAGUE_MESSAGE,
      })
      expect(await leagues()).toHaveLength(1)

      // Importing Yahoo's own league with that number brings it in beside the paste.
      const real = await importAs('ana', LIVE)
      expect(real.existed).toBe(false)
      expect((await leagues()).map((league) => league.platformLeagueId)).toEqual([`nfl.l.${NUMBER}`, LIVE])
      expect(await teamRows(paste.league.id)).toEqual(before)
      expect(await isPaste(paste.league.id)).toBe(true)
    })

    it('keeps its name while its owner also has the connected copy', async () => {
      const { leagueId } = await anaPastes()
      await prisma.league.create({
        data: { userId: 'ana', name: 'Sunday Funday', platform: 'yahoo', platformLeagueId: LIVE, season: 2026, sport: 'NFL', leagueSize: 10 } as never,
      })
      await connect('ana')
      edges.yahoo.ana = fromYahoo(1)
      const warned = vi.spyOn(console, 'warn')
      expect(await sync('ana', leagueId)).toMatchObject({ ok: true, sync: { status: 'completed' } })
      expect((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).platformLeagueId).toBe(`nfl.l.${NUMBER}`)
      expect((await lanes()).map((lane) => lane.runKey)).toEqual([`yahoo:nfl.l.${NUMBER}:2026`])
      // Asked for and expected, so it is not reported as a failure on every sync from here on.
      expect(warned.mock.calls.filter(([line]) => String(line).includes('kept its old id'))).toEqual([])
      warned.mockRestore()
    })
  })

  it('pasting it again after the table moved keeps every manager on their own team', async () => {
    const { leagueId, before } = await anaPastes()
    await saveYahooSnapshot('ana', pastedPages({ 1: { rank: 1 }, 2: { rank: 4 }, 8: { name: 'Hail Marys II Electric' } }))
    await importAs('ana', PASTED, { attest: true, update: true })
    const after = await teamsOf(leagueId)
    for (const [name, was] of before) {
      const now = after.get(name === 'Hail Marys' ? 'Hail Marys II Electric' : name)!
      expect(now, name).toMatchObject({ id: was.id, key: was.key, claimed: was.claimed, rosterId: was.rosterId, seasonRosterId: was.seasonRosterId })
    }
  })

  describe('a league mate connects Yahoo', () => {
    it("brings a member's paste to life and joins it on their own team", async () => {
      const { leagueId, before } = await evePastes()
      expect(await leagues()).toEqual([{ id: leagueId, userId: SYSTEM_LEAGUE_OWNER_ID, platformLeagueId: `nfl.l.${NUMBER}` }])

      edges.yahoo.ben = fromYahoo(2, { commissioners: [2] })
      expect(await importAs('ben', LIVE)).toMatchObject({ league: { id: leagueId }, joinedExisting: true, existed: false })

      expect(await leagues()).toEqual([{ id: leagueId, userId: SYSTEM_LEAGUE_OWNER_ID, platformLeagueId: LIVE }])
      const after = await teamsOf(leagueId)
      expect(claimsOf(after)).toEqual({ 'Blitz Kids': 'ben', 'End Zone Elves': 'eve' })
      for (const [name, was] of before) expect(after.get(name)!.id).toBe(was.id)
      // Read with the connection that has one, and the league hears about the new manager once.
      expect(edges.told).toContain('history read as ben')
      expect(edges.told.filter((line) => line === 'commissioner told of ben')).toHaveLength(1)

      // The member who pasted it connects too, and the team they had only picked is now proven.
      edges.yahoo.eve = fromYahoo(5, { commissioners: [2] })
      expect((await importAs('eve', LIVE, { attest: true })).league.id).toBe(leagueId)
      expect(
        await prisma.leagueManagerClaim.findMany({
          where: { leagueId }, orderBy: { afUserId: 'asc' }, select: { afUserId: true, teamExternalId: true, isConfirmed: true },
        }),
      ).toEqual([
        { afUserId: 'ben', teamExternalId: liveKey(2), isConfirmed: true },
        { afUserId: 'eve', teamExternalId: liveKey(5), isConfirmed: true },
      ])
    })

    it('a member who had picked the wrong team is moved to theirs', async () => {
      const { leagueId } = await evePastes('Ivy League')
      expect(await mySeasonTeam('eve', leagueId, true)).toMatchObject({ name: 'Ivy League' })
      edges.yahoo.eve = fromYahoo(5, { commissioners: [2] })
      const joined = await importAs('eve', LIVE, { attest: true })
      expect(joined).toMatchObject({ league: { id: leagueId }, joinedExisting: true })
      expect(joined.joinedAs).toBeUndefined()
      expect(claimsOf(await teamsOf(leagueId))).toEqual({ 'End Zone Elves': 'eve' })
      expect(await mySeasonTeam('eve', leagueId, true)).toMatchObject({ name: 'End Zone Elves' })
    })

    it('gets their own team back from a member who had picked it by mistake', async () => {
      const { leagueId } = await evePastes('Blitz Kids')
      expect(await mySeasonTeam('eve', leagueId, true)).toMatchObject({ name: 'Blitz Kids' })
      edges.yahoo.ben = fromYahoo(2, { commissioners: [2] })
      expect(await importAs('ben', LIVE)).toMatchObject({ league: { id: leagueId }, joinedExisting: true })
      expect(claimsOf(await teamsOf(leagueId))).toEqual({ 'Blitz Kids': 'ben' })
      // Eve no longer opens Ben's team, and Ben does, before anything has had to repair it.
      expect(await mySeasonTeam('eve', leagueId)).toBeNull()
      expect(await mySeasonTeam('ben', leagueId)).toMatchObject({ name: 'Blitz Kids' })
    })

    it("joins the commissioner's paste when Yahoo says they are the commissioner", async () => {
      const { leagueId, before } = await anaPastes()
      edges.yahoo.ben = fromYahoo(2, { commissioners: [1] })
      expect(await importAs('ben', LIVE, { attest: true })).toMatchObject({ league: { id: leagueId }, joinedExisting: true })
      expect(await leagues()).toEqual([{ id: leagueId, userId: 'ana', platformLeagueId: LIVE }])
      const after = await teamsOf(leagueId)
      expect(claimsOf(after)).toEqual({ 'Alpha Dogs': 'ana', 'Blitz Kids': 'ben' })
      for (const [name, was] of before) expect(after.get(name)!.id).toBe(was.id)
    })

    it('is not placed in a paste whose owner Yahoo does not call the commissioner, and it is left alone', async () => {
      await saveYahooSnapshot('zed', pastedPages())
      const paste = await importAs('zed', PASTED, { attest: true, pick: await pickOf('zed', 'Ivy League') })
      const before = await teamsOf(paste.league.id)
      edges.yahoo.ben = fromYahoo(2, { commissioners: [2] })
      const own = await importAs('ben', LIVE)
      expect(own.joinedExisting).toBe(false)
      expect(own.league.id).not.toBe(paste.league.id)
      expect(await teamsOf(paste.league.id)).toEqual(before)
      expect(await isPaste(paste.league.id)).toBe(true)
      // The next league mate joins the live one, though the paste is older.
      edges.yahoo.eve = fromYahoo(5, { commissioners: [2] })
      expect((await importAs('eve', LIVE, { attest: true })).league.id).toBe(own.league.id)
    })

    it('is not placed in another league pasted under this number by mistake', async () => {
      const strangers = Object.fromEntries(TEAMS.map((t) => [t.yahoo, { name: `Stranger ${t.yahoo}`, manager: `Nobody${t.yahoo}` }]))
      await saveYahooSnapshot('eve', pastedPages(strangers, { rosters: false }))
      const paste = await pasteAsMember('eve', await pickOf('eve', 'Stranger 5'))
      edges.yahoo.ben = fromYahoo(2, { commissioners: [2] })
      expect((await importAs('ben', LIVE)).league.id).not.toBe(paste.league.id)
      expect(await isPaste(paste.league.id)).toBe(true)
    })
  })

  it('pasting a league Yahoo already keeps current joins it on the picked team and rewrites nothing', async () => {
    const { leagueId } = await evePastes()
    edges.yahoo.ben = fromYahoo(2, { commissioners: [2] })
    await importAs('ben', LIVE)
    const before = await teamsOf(leagueId)
    await saveYahooSnapshot('zed', pastedPages({ 9: { rank: 1 }, 2: { rank: 8 } }))
    const pick = await pickOf('zed', 'Ivy League')
    expect(pick).toBe(liveKey(9))
    expect(await pasteAsMember('zed', pick, true)).toMatchObject({ league: { id: leagueId }, joinedExisting: true })
    const after = await teamsOf(leagueId)
    expect(claimsOf(after)).toEqual({ ...claimsOf(before), 'Ivy League': 'zed' })
    for (const [name, was] of before) expect({ ...after.get(name)!, claimed: null }).toEqual({ ...was, claimed: null })
    expect(await isPaste(leagueId)).toBe(false)
  })
})
