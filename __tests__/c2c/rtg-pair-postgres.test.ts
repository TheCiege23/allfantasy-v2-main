// @vitest-environment node
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ user: '' }))
// Fantrax leagues may not switch (lib/league/platformMovePolicy.ts). The rule is checked first, then lifted, so the pair's
// switch, seats and promotions stay covered for the day Fantrax permits it.
const policy = vi.hoisted(() => ({ lifted: false }))
vi.mock('@/lib/league/platformMovePolicy', async (orig) => {
  const real = await orig<typeof import('@/lib/league/platformMovePolicy')>()
  return { ...real, canMoveToAllFantasy: (platform: string | null | undefined) => policy.lifted || real.canMoveToAllFantasy(platform) }
})
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: auth.user } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

import { prisma } from '@/lib/prisma'
import { getRosterTemplate } from '@/lib/multi-sport/RosterTemplateService'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { getEffectiveTaxiSettings } from '@/lib/taxi/TaxiSettingsService'
import { convertImportedLeagueInPlace, NativeConversionRefusal } from '@/lib/league/convertImportedLeagueInPlace'
import { GET as imports, POST as connect } from '@/app/api/leagues/import/c2c-connect/route'
import { PATCH as assign } from '@/app/api/league/college-pro-affiliations/route'
import { collegeTeamChoices, loadPairContext, resolveCollegeProPair } from '@/lib/league/collegePro/leaguePair'
import { loadCollegeProStandings } from '@/lib/league/collegePro/loadCollegeProStandings'
import { readRoadToGloryWorkbook } from '@/lib/core-app/commissioner/roadToGloryWorkbook'
import { saveWorkbook } from '@/lib/core-app/commissioner/connectedWorkspace'
import { collegeProSheetStatus, publishCollegeProSheetNow, publishDueCollegeProSheets, setCollegeProSheetPublication } from '@/lib/core-app/commissioner/collegeProSheetPublication'
import { updateFootballDraftPromotions } from '@/lib/league/collegePro/footballDraftPromotion'
import { addPlayerToRosterData, getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { Prisma } from '@prisma/client'

const integration = process.env.AF_COLLEGE_CREATION_POSTGRES === '1' ? describe : describe.skip

integration('Road to Glory sized paired Fantrax workspace', () => {
  it('connects 34 Pro teams and 140 College teams, preserves assignments and syncs all rows', async () => {
    const target = new URL(process.env.DATABASE_URL!)
    expect(target.hostname).toBe('127.0.0.1')
    expect(target.port).toBe('55438')
    const owner = randomUUID()
    const manager = randomUUID()
    const key = randomUUID()
    const proId = key + '-pro'
    const collegeId = key + '-college'
    const worksheet = 'fixture_rtg_' + key
    const identities: string[] = []
    const graduateIds = [`${Date.now()}01`, `${Date.now()}02`]
    const draftResultsKey = 'cfbd:draft-picks:v1:2099'
    let createdDraftResults = false
    const scope = createHash('sha256').update(JSON.stringify([proId, collegeId])).digest('hex')
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048, privateKeyEncoding: { format: 'pem', type: 'pkcs8' }, publicKeyEncoding: { format: 'pem', type: 'spki' },
    })
    const cells: Array<Array<string | number>> = []
    let destination: number | undefined
    let writes = 0
    vi.stubEnv('COMMISSIONER_WORKBOOK_PUBLISH_IDS', worksheet)
    vi.stubEnv('COMMISSIONER_PUBLIC_WORKBOOK_IDS', worksheet)
    vi.stubEnv('COMMISSIONER_SHEETS_PUBLISH_SERVICE_ACCOUNT', JSON.stringify({ client_email: 'fixture@example.invalid', private_key: privateKey }))
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture-token' })
      if (url.hostname === 'docs.google.com') {
        expect(url.searchParams.get('sheet')).toBe('League Setup')
        return new Response(['TRUE,Fantrax,rtg-nfl,RTG NFL,NFL,Use', 'TRUE,Fantrax,rtg-cfb,RTG College,NCAAF,Use', ''].join(String.fromCharCode(10)), { headers: { 'Content-Type': 'text/csv' } })
      }
      expect(url.hostname).toBe('sheets.googleapis.com')
      expect(url.pathname).toContain(worksheet)
      if (url.pathname.endsWith(':batchUpdate')) {
        writes++
        const requests = JSON.parse(String(init?.body)).requests
        for (const request of requests) {
          if (request.addSheet) {
            expect(request.addSheet.properties.title).toBe('AllFantasy Standings')
            destination = request.addSheet.properties.sheetId
          } else {
            expect(request.updateCells.range.sheetId).toBe(destination)
            cells.splice(0, cells.length, ...request.updateCells.rows.map((row: { values: Array<{ userEnteredValue: { stringValue?: string; numberValue?: number } }> }) =>
              row.values.map(({ userEnteredValue }) => userEnteredValue.stringValue ?? userEnteredValue.numberValue ?? ''),
            ))
          }
        }
        return Response.json({})
      }
      if (url.pathname.includes('/values/')) return Response.json({ values: cells })
      return Response.json({ sheets: [
        { properties: { sheetId: 17, title: 'League Setup' } },
        { properties: { sheetId: 18, title: 'Standings' } },
        ...(destination == null ? [] : [{ properties: { sheetId: destination, title: 'AllFantasy Standings', gridProperties: { rowCount: 502, columnCount: 8 } } }]),
      ] })
    }))
    const request = (body: object) => new Request('http://localhost/fixture', { method: 'POST', body: JSON.stringify(body) })
    try {
      for (const id of [owner, manager]) await prisma.appUser.create({ data: { id, email: id + '@example.invalid', username: id } })
      const fantrax = await prisma.fantraxUser.create({ data: { id: key, fantraxUsername: key } })
      for (const side of [
        { id: proId, sport: 'NFL' as const, name: 'RTG NFL', size: 34, tag: 'pro', external: 'rtg-nfl' },
        { id: collegeId, sport: 'NCAAF' as const, name: 'RTG College', size: 140, tag: 'college', external: 'rtg-cfb' },
      ]) {
        const standings = Array.from({ length: side.size }, (_, index) => ({
          fantraxTeamId: side.tag + '-' + (index + 1), team: side.name + ' ' + (index + 1), wins: 3, losses: 1, ties: 0, pointsFor: 110 - index / 10,
        }))
        const snapshot = await prisma.fantraxLeague.create({ data: {
          userId: fantrax.id, appUserId: owner, leagueName: side.name, sourceLeagueId: side.external, season: 2026,
          teamCount: side.size, userTeam: standings[0]!.team, sport: side.sport, standings,
          roster: standings.flatMap(({ team, fantraxTeamId }) => [1, 2, 3, 4].map((number) => ({
            fantraxTeamId, fantraxId: fantraxTeamId + '-player-' + number, name: team + ' Player ' + number, primaryPosition: 'QB', teamName: team,
            team: 'Sample School', status: number === 1 ? 'ACTIVE' : 'RESERVE',
          }))),
        } })
        await prisma.league.create({ data: {
          id: side.id, userId: owner, platform: 'fantrax', platformLeagueId: snapshot.id, sport: side.sport,
          name: side.name, season: 2026, leagueSize: side.size, leagueType: 'dynasty',
        } })
        await prisma.leagueTeam.createMany({ data: standings.map(({ fantraxTeamId, team }, index) => ({
          leagueId: side.id, externalId: index === 1 ? 'older-import-team-' + side.tag : 'fantrax-team:' + fantraxTeamId, ownerName: team, teamName: index === 0 ? 'Previous team name' : team,
          claimedByUserId: index === 0 && side.tag === 'pro' ? manager : null,
        })) })
      }

      auth.user = owner
      const listed = await (await imports()).json()
      expect(listed.imports.map((row: { leagueSize: number }) => row.leagueSize).sort((a: number, b: number) => a - b)).toEqual([34, 140])
      expect(await (await connect(request({ proId, collegeId }))).json()).toMatchObject({ ok: true, scope: 'league', proLeagueId: proId })
      const assignments = Object.fromEntries(Array.from({ length: 140 }, (_, index) => ['college-' + (index + 1), 'pro-' + (index % 34 + 1)]))
      expect((await assign(request({ leagueId: proId, affiliations: assignments }))).status).toBe(200)
      expect((await assign(request({ leagueId: proId, affiliations: { 'college-140': 'missing-pro' } }))).status).toBe(409)

      const managerPair = (await loadPairContext(collegeId, manager))!
      expect(collegeTeamChoices(managerPair, manager).map(({ key }) => key)).toEqual(['college-1', 'college-35', 'college-69', 'college-103', 'college-137'])
      const roster = await resolveCollegeProPair(proId, manager, { includeOperationalSummary: false, collegeTeamKey: 'college-137' })
      const collegeRoster = roster?.sides.find(({ role }) => role === 'college')
      expect(collegeRoster).toMatchObject({ teamLabel: 'RTG College 137' })
      expect(collegeRoster?.players?.map(({ name }) => name)).toEqual([1, 2, 3, 4].map((n) => 'RTG College 137 Player ' + n))
      expect(await resolveCollegeProPair(proId, manager, { includeOperationalSummary: false, collegeTeamKey: 'college-140' })).toBeNull()
      const standings = await loadCollegeProStandings(proId, manager)
      expect(standings).toMatchObject({ applies: true, unmatchedCollege: 0, canEditAffiliations: false })
      if (!standings.applies) throw Error('Paired standings missing')
      expect(standings.sideTeams?.pro).toHaveLength(34)
      expect(standings.sideTeams?.college).toHaveLength(140)
      expect(standings.rows).toHaveLength(34)
      expect(standings.affiliations?.['college-140']).toBe('pro-4')
      auth.user = manager
      expect((await assign(request({ leagueId: proId, affiliations: { 'college-140': 'pro-1' } }))).status).toBe(403)

      const layout = { tab: 'League Setup', firstRow: 4, columns: 'CDF', rowCount: 50, sourcePlatform: 'fantrax' }
      expect(await saveWorkbook(proId, owner, worksheet, layout)).toEqual({ ok: true })
      expect(await readRoadToGloryWorkbook(collegeId, owner)).toMatchObject({ ok: true, mappedRows: 2 })
      expect(await setCollegeProSheetPublication(collegeId, owner, true)).toBe(true)
      expect(await publishCollegeProSheetNow(proId, owner)).toEqual({ rows: 174, changed: true })
      expect(cells).toHaveLength(176)
      expect(cells.find((row) => row[1] === 'college-140')).toEqual(['College', 'college-140', 'RTG College 140', 'RTG NFL 4', 3, 1, 0, 96.1])
      expect(await publishCollegeProSheetNow(collegeId, owner)).toEqual({ rows: 174, changed: false })

      expect(writes).toBe(1)
      auth.user = owner
      expect((await assign(request({ leagueId: proId, affiliations: { 'college-140': 'pro-1' } }))).status).toBe(200)
      expect(await publishDueCollegeProSheets()).toMatchObject({ configured: 1, checked: 1, failed: 0 })
      expect(cells.find((row) => row[1] === 'college-140')?.[3]).toBe('RTG NFL 1')
      expect(writes).toBe(2)
      expect(await collegeProSheetStatus(collegeId, owner)).toMatchObject({ enabled: true, lastPublishedAt: expect.any(Date) })

      for (const side of [
        { id: proId, size: 34, players: 1308, tag: 'pro', sport: 'NFL' as const, split: 2, superflex: 1, bench: 18 },
        { id: collegeId, size: 140, players: 4955, tag: 'college', sport: 'NCAAF' as const, split: 1, superflex: 2, bench: 16 },
      ]) {
        const sideTeams = await prisma.leagueTeam.findMany({ where: { leagueId: side.id } })
        const owners = Array.from({ length: side.size }, (_, index) => ({
          team: sideTeams.find(({ externalId }) => externalId === (index === 1 ? 'older-import-team-' + side.tag : 'fantrax-team:' + side.tag + '-' + (index + 1)))!,
          players: [] as Array<{ id: string }>,
        }))
        const playerRows = Array.from({ length: side.players }, (_, index) => {
          const name = key + '-' + side.tag + '-' + index
          const providerId = 'fantrax-' + name
          identities.push(providerId)
          owners[index % side.size]!.players.push({ id: providerId })
          return {
            sport: side.sport, fantraxId: providerId, canonicalName: name, normalizedName: name, position: 'QB',
            ...(side.sport === 'NFL' ? { sleeperId: 'nfl-' + name } : { cfbdId: 'cfbd-' + name }),
          }
        })
        await prisma.playerIdentityMap.createMany({ data: playerRows })
        await prisma.roster.createMany({ data: owners.map(({ team, players }, index) => ({
          leagueId: side.id, platformUserId: side.tag + '-fixture-' + index,
          playerData: {
            source_team_id: team.externalId, players, starters: [players[0]],
            reserve: [players[1]!.id], taxi: [players[2]!.id], devy: [players[3]!.id],
            player_metadata: { [players[0]!.id]: { name: 'Fixture starter', position: side.sport === 'NCAAF' ? 'OLB' : 'RB' } },
            lineup_sections: { starters: [players[0]!.id], bench: players.slice(4).map(({ id }) => id), ir: [], taxi: [], devy: [] },
          },
        })) })
        const season = await prisma.redraftSeason.create({ data: {
          leagueId: side.id, season: 2026, sport: side.sport, status: 'complete', totalWeeks: 14, playoffStartWeek: 15,
        } })
        await prisma.redraftRoster.createMany({ data: owners.map(({ team }, index) => ({
          id: side.id + '-projection-' + index, seasonId: season.id, leagueId: side.id,
          ownerId: side.tag + '-fixture-' + index, ownerName: team.ownerName, teamName: team.teamName,
        })) })
        await prisma.redraftRosterPlayer.createMany({ data: owners.flatMap(({ players }, index) =>
          players.slice(1,4).map(({ id }) => ({ rosterId: side.id + '-projection-' + index, playerId: id, playerName: id,
            position: 'RB', sport: side.sport, slotType: 'bench', acquisitionType: 'imported' })),
        ) })
        const settings = (await prisma.league.findUniqueOrThrow({ where: { id: side.id }, select: { settings: true } })).settings as Record<string, never>
        await prisma.league.update({ where: { id: side.id }, data: {
          settings: { ...settings, roster_positions: [
            side.sport === 'NFL' ? 'RB:1' : 'RB:2', 'DT:' + side.split, 'TE:1', 'DE:' + side.split, 'S:' + side.split,
            'SUPER_FLEX:' + side.superflex, ...(side.sport === 'NFL' ? ['LB:2'] : ['LB:1', 'OLB:1']),
            'IDP_FLEX:1', 'WR:2', 'FLEX:2', 'CB:' + side.split, 'BN:' + side.bench,
          ] },
          status: 'in_season', lifecycleState: 'in_season',
        } })
        policy.lifted = false
        await expect(convertImportedLeagueInPlace(prisma, { leagueId: side.id, userId: owner })).rejects.toMatchObject({
          blockers: [expect.objectContaining({ code: 'platform_not_allowed' })],
        })
        policy.lifted = true
        await expect(convertImportedLeagueInPlace(prisma, { leagueId: side.id, userId: owner })).rejects.toMatchObject({
          blockers: expect.arrayContaining([expect.objectContaining({ code: 'season_in_progress' })]),
        } satisfies Partial<NativeConversionRefusal>)
        await prisma.league.update({ where: { id: side.id }, data: { status: 'complete', lifecycleState: 'offseason' } })
        await expect(convertImportedLeagueInPlace(prisma, { leagueId: side.id, userId: owner })).rejects.toMatchObject({
          blockers: expect.arrayContaining([expect.objectContaining({ code: 'reserve_capacity' })]),
        })
        const source = (await prisma.league.findUniqueOrThrow({ where: { id: side.id }, select: { settings: true } })).settings as Record<string, never>
        await prisma.league.update({ where: { id: side.id }, data: { settings: { ...source, reserve_slots: 2, taxi_slots: 3, devy_slots: 4 } } })
        expect(await convertImportedLeagueInPlace(prisma, { leagueId: side.id, userId: owner })).toMatchObject({
          kind: 'converted', seats: side.size, players: side.players, roster: 'mapped',
        })
        const row = await prisma.league.findUniqueOrThrow({ where: { id: side.id }, select: { platform: true, irSlots: true, taxiSlots: true } })
        expect(row).toEqual({ platform: 'manual', irSlots: 2, taxiSlots: 3 })
        const projection = await prisma.redraftRosterPlayer.groupBy({ by: ['slotType'],
          where: { roster: { seasonId: season.id }, acquisitionType: 'drafted' }, _count: true,
        })
        expect(Object.fromEntries(projection.map(({ slotType, _count }) => [slotType, _count]))).toEqual({
          ir: side.size, taxi: side.size, devy: side.size,
        })
        expect(await getEffectiveTaxiSettings(side.id)).toMatchObject({ taxiSlotCount: 3 })
        const lineup = await getRosterTemplate(side.sport, 'dynasty', side.id)
        for (const slotName of ['DT', 'DE', 'CB', 'S']) {
          expect(lineup.slots.find((slot) => slot.slotName === slotName)).toMatchObject({
            starterCount: side.split, allowedPositions: [slotName],
          })
        }
        expect(await convertImportedLeagueInPlace(prisma, { leagueId: side.id, userId: owner })).toMatchObject({ kind: 'already_converted' })
        const nativeSeats = await prisma.roster.findMany({ where: { leagueId: side.id } })
        const nativePlayers = nativeSeats.flatMap(({ playerData }) => (playerData as { players: Array<{ id: string }> }).players.map(({ id }) => id))
        expect(new Set(nativePlayers).size).toBe(side.players)
        expect(nativePlayers.every((id) => id.startsWith(side.sport === 'NFL' ? 'nfl-' : 'cfbd-'))).toBe(true)
        if (side.sport === 'NCAAF') expect(lineup.slots.find(({ slotName }) => slotName === 'OLB')).toMatchObject({ starterCount: 1, allowedPositions: ['OLB'] })
        expect(lineup.slots.find(({ slotName }) => slotName === 'DEVY')?.devyCount).toBe(4)
        for (const nativeSeat of nativeSeats) {
          const sections = getNormalizedLineupSections(nativeSeat.playerData)
          const roster = nativeSeat.playerData as { players: Array<{ id: string }>; player_metadata: Record<string, { position: string }> }
          expect(sections.ir.map(({ id }) => id)).toEqual([roster.players[1]!.id])
          expect(sections.taxi.map(({ id }) => id)).toEqual([roster.players[2]!.id])
          expect(sections.devy.map(({ id }) => id)).toEqual([roster.players[3]!.id])
          expect(roster.player_metadata[roster.players[0]!.id]?.position).toBe(side.sport === 'NCAAF' ? 'OLB' : 'RB')
        }
        expect(await readRoadToGloryWorkbook(collegeId, owner)).toMatchObject({ ok: true, mappedRows: 2 })
      }
      const nativePair = await loadPairContext(collegeId, manager)
      expect(nativePair?.proTeams).toHaveLength(34)
      expect(nativePair?.collegeTeams).toHaveLength(140)
      expect(nativePair?.affiliations).toEqual({ ...assignments, 'college-140': 'pro-1' })
      expect(nativePair?.proKey).toBe('pro-1')
      const nativeView = await resolveCollegeProPair(collegeId, manager, { includeOperationalSummary: false, collegeTeamKey: 'college-137' })
      expect(nativeView?.sides.find(({ role }) => role === 'college')).toMatchObject({
        leagueId: collegeId, platform: 'manual', teamLabel: 'RTG College 137', playerCount: 35,
      })
      expect(await publishCollegeProSheetNow(proId, owner)).toEqual({ rows: 174, changed: true })
      expect(cells.find((row) => row[1] === 'college-140')?.[3]).toBe('Previous team name')
      expect(await publishCollegeProSheetNow(collegeId, owner)).toEqual({ rows: 174, changed: false })

      const [drafted, undrafted] = graduateIds as [string, string]
      await prisma.devyPlayer.createMany({ data: graduateIds.map((id, index) => ({
        cfbdId: id, name: `Draft Fixture ${id}`, normalizedName: `draft fixture ${id}`, school: 'Fixture University',
        position: 'WR', sport: 'NCAAF', sleeperId: index === 0 ? drafted : null,
      })) })
      for (const [index, collegeKey] of ['college-1', 'college-35'].entries()) {
        const college = await prisma.league.findUniqueOrThrow({ where: { id: collegeId }, select: { settings: true } })
        const aliases = (college.settings as { collegeProNativeTeamKeys: Record<string, string> }).collegeProNativeTeamKeys
        const rosterId = Object.keys(aliases).find((id) => aliases[id] === collegeKey)!
        const roster = await prisma.roster.findUniqueOrThrow({ where: { id: rosterId } })
        const athleteId = graduateIds[index]!
        await prisma.roster.update({ where: { id: rosterId }, data: {
          playerData: addPlayerToRosterData(roster.playerData, athleteId) as Prisma.InputJsonValue,
        } })
        if (roster.redraftRosterId) await prisma.redraftRosterPlayer.create({ data: {
          rosterId: roster.redraftRosterId, playerId: athleteId, playerName: `Draft Fixture ${athleteId}`,
          position: 'WR', slotType: 'bench', sport: 'NCAAF',
        } })
        expect(await updateFootballDraftPromotions(proId, owner, { type: 'declared', athleteId, year: 2099 })).toMatchObject({ ok: true, promoted: 0 })
      }
      await prisma.sportsDataCache.create({ data: {
        cacheKey: draftResultsKey, expiresAt: new Date('2100-01-01T00:00:00Z'),
        data: { year: 2099, picks: [{ collegeAthleteId: drafted, name: `Draft Fixture ${drafted}`, position: 'WR', nflTeam: 'DEN', round: 1, pick: 15 }] },
      } })
      createdDraftResults = true
      expect(await updateFootballDraftPromotions(proId, owner, { type: 'sync' })).toMatchObject({ ok: true, promoted: 1 })
      expect(await updateFootballDraftPromotions(proId, owner, { type: 'undrafted', athleteId: undrafted, year: 2099 })).toMatchObject({ ok: true, promoted: 1 })
      const graduated = await prisma.roster.findMany({ where: { leagueId: { in: [proId, collegeId] } } })
      expect(graduated.filter(({ playerData }) => getRosterPlayerIds(playerData).includes(undrafted))).toHaveLength(0)
      const holders = graduated.filter(({ playerData }) => getRosterPlayerIds(playerData).some((id) => id === drafted || id === `cfbd-udfa:${undrafted}`))
      expect(holders).toHaveLength(1)
      expect(holders[0]?.leagueId).toBe(proId)
      expect(getRosterPlayerIds(holders[0]?.playerData)).toEqual(expect.arrayContaining([drafted, `cfbd-udfa:${undrafted}`]))
      expect(await prisma.redraftRosterPlayer.findFirst({
        where: { playerId: `cfbd-udfa:${undrafted}`, rosterId: holders[0]?.redraftRosterId ?? '', droppedAt: null },
        select: { team: true, slotType: true },
      })).toMatchObject({ team: null, slotType: 'bench' })
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      await prisma.syncJobRun.deleteMany({ where: { jobScope: scope } })
      await prisma.franchiseLink.deleteMany({ where: { ownerUserId: owner } })
      await prisma.league.deleteMany({ where: { id: { in: [proId, collegeId] } } })
      if (createdDraftResults) await prisma.sportsDataCache.delete({ where: { cacheKey: draftResultsKey } })
      await prisma.devyPlayer.deleteMany({ where: { cfbdId: { in: graduateIds } } })
      await prisma.sportsPlayer.deleteMany({ where: { id: { in: graduateIds.map((id) => `cfbd-udfa:${id}`) } } })
      await prisma.playerIdentityMap.deleteMany({ where: { fantraxId: { in: identities } } })
      await prisma.fantraxLeague.deleteMany({ where: { userId: key } })
      await prisma.fantraxUser.deleteMany({ where: { id: key } })
      await prisma.appUser.deleteMany({ where: { id: { in: [owner, manager] } } })
    }
  }, 210_000)
})
