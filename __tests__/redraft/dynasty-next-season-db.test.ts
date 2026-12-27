// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'

const session = vi.hoisted(() => ({ id: null as string | null }))
vi.mock('next-auth', async importOriginal => ({
  ...await importOriginal<typeof import('next-auth')>(),
  getServerSession: async () => session.id ? { user: { id: session.id } } : null,
}))

const enabled = process.env.RUN_DYNASTY_ROLLOVER_DB === '1'

if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? '')
  const direct = new URL(process.env.DIRECT_URL ?? target.href)
  for (const connection of [target, direct]) {
    if (!['127.0.0.1', 'localhost'].includes(connection.hostname) || connection.pathname !== '/dynasty_rollover_audit') {
      throw new Error('The dynasty rollover test requires the disposable local dynasty_rollover_audit database')
    }
  }
}

describe.runIf(enabled)('dynasty next-season shell in PostgreSQL', () => {
  beforeAll(async () => {
    await prisma.tenant.upsert({
      where: { id: 'allfantasy' },
      create: { id: 'allfantasy', slug: 'allfantasy', name: 'Local dynasty database test' },
      update: {},
    })
  })
  afterAll(() => prisma.$disconnect())

  it('shares one shell across concurrent requests and preserves second-team managers', async () => {
    const id = randomUUID()
    const managerId = id + '-manager'
    const firstSeasonId = id + '-first'
    await prisma.appUser.create({ data: { id: managerId, username: managerId, email: managerId + '@test.invalid' } })
    try {
      await prisma.league.create({
        data: { id, userId: managerId, platform: 'manual', platformLeagueId: id, name: 'Dynasty rollover fixture', sport: 'NFL', leagueType: 'dynasty', isDynasty: true, season: 2026, leagueSize: 2 },
      })
      await prisma.redraftSeason.create({
        data: { id: firstSeasonId, leagueId: id, sport: 'NFL', season: 2026, status: 'complete', totalWeeks: 4, playoffStartWeek: 4 },
      })
      const secondOwner = 'roster:' + id
      await prisma.redraftRoster.createMany({
        data: [
          { seasonId: firstSeasonId, leagueId: id, ownerId: managerId, ownerName: 'Manager', teamName: 'First team' },
          { seasonId: firstSeasonId, leagueId: id, ownerId: secondOwner, managerUserId: managerId, ownerName: 'Manager', teamName: 'Second team' },
        ],
      })

      const [first, second] = await Promise.all([
        ensureNextRedraftSeasonShell(id, firstSeasonId),
        ensureNextRedraftSeasonShell(id, firstSeasonId),
      ])

      expect(first).toMatchObject({ season: 2027 })
      expect(second).toEqual(first)
      const season = await prisma.redraftSeason.findUniqueOrThrow({
        where: { leagueId_season: { leagueId: id, season: 2027 } },
        include: { rosters: true, schedule: true },
      })
      expect(season.rosters).toHaveLength(2)
      expect(season.rosters.find((roster) => roster.ownerId === secondOwner)?.managerUserId).toBe(managerId)
      expect(season.schedule).toHaveLength(3)
    } finally {
      await prisma.league.deleteMany({ where: { id } })
      await prisma.appUser.deleteMany({ where: { id: managerId } })
    }
  }, 30_000)

  it.each(['draft', 'skip'])('keeps history, offseason moves and traded picks on %s and retry', async mode => {
    const { createNextLeagueDraft } = await import('@/lib/live-draft-engine/createNextLeagueDraft')
    const { ensureDynastyNextSeason } = await import('@/lib/redraft/offseason/startDynastyNewSeason')
    const { POST } = await import('@/app/api/leagues/[leagueId]/season/start-new/route')
    const { NextRequest } = await import('next/server')
    const { readRolloverView } = await import('@/lib/season-rollover/rolloverService')
    const { loadWeekLineups } = await import('@/lib/redraft/weekLineupSlots')
    const { loadRookieOrderInput } = await import('@/lib/rookie-order/loadRookieOrderInput')
    const { enqueueFinalization, prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
    const leagueId = randomUUID()
    const users = Array.from({ length: 4 }, () => randomUUID())
    const head = users[0]!
    await prisma.appUser.createMany({ data: users.map(id => ({ id, username: id, email: id + '@test.invalid' })) })
    const start = (user: string | null) => {
      session.id = user
      return POST(new NextRequest('http://localhost/api/leagues/' + leagueId + '/season/start-new', {
        method: 'POST', body: JSON.stringify({ skipRookieDraft: true }),
      }), { params: Promise.resolve({ leagueId }) })
    }
    try {
      await prisma.league.create({ data: {
        id: leagueId, userId: head, platform: 'manual', platformLeagueId: leagueId, name: 'Rollover',
        sport: 'NFL', leagueType: 'dynasty', isDynasty: true, season: 2026, leagueSize: 4,
        lifecycleState: 'offseason', status: 'complete',
      } })
      const season = await prisma.redraftSeason.create({ data: {
        leagueId, season: 2026, sport: 'NFL', status: 'complete', totalWeeks: 17, playoffStartWeek: 15,
      } })
      const ids: string[] = []
      const lastSeason: string[] = []
      const players: string[] = []
      for (const [i, ownerId] of users.entries()) {
        const teamName = 'Team ' + i
        const roster = await prisma.redraftRoster.create({ data: {
          leagueId, seasonId: season.id, ownerId, teamName, ownerName: teamName, wins: 10 - i, losses: i + 4, pointsFor: 1100 - i * 50,
        } })
        const playerId = randomUUID()
        players.push(playerId)
        await prisma.redraftRosterPlayer.create({ data: {
          rosterId: roster.id, playerId, playerName: teamName + ' QB', sport: 'NFL', position: 'QB', slotType: 'bench',
        } })
        const generic = await prisma.roster.create({ data: { leagueId, platformUserId: ownerId, playerData: { players: [playerId] }, redraftRosterId: roster.id } })
        ids.push(generic.id)
        lastSeason.push(roster.id)
        const team = await prisma.leagueTeam.create({ data: {
          leagueId, externalId: generic.id, platformUserId: ownerId, claimedByUserId: ownerId, teamName, ownerName: teamName,
          isCommissioner: i === 0, isCoCommissioner: i === 1,
        } })
        if (i === 1) await prisma.league.update({ where: { id: leagueId }, data: { settings: { co_commissioner_scopes: { [team.id]: ['chat'] } } } })
      }
      await prisma.draftSession.create({ data: { leagueId, draftType: 'snake', rounds: 4, status: 'completed' } })
      const pick = { leagueId, round: 1, originalRosterId: ids[0]!, currentOwnerId: ids[2]!, traded: true }
      await prisma.futureDraftPick.createMany({ data: [2027, 2028].map(pickSeason => ({ ...pick, pickSeason })) })
      const history = () => prisma.redraftRoster.findMany({ where: { seasonId: season.id }, orderBy: { id: 'asc' }, select: {
        ownerId: true, wins: true, losses: true, pointsFor: true, players: { select: { playerId: true, droppedAt: true } },
      } })
      const before = await history()
      expect((await start(null)).status).toBe(401)
      for (const id of [users[1]!, users[2]!]) {
        expect(await readRolloverView(leagueId, id)).toMatchObject({ ok: false, status: 403 })
        expect((await start(id)).status).toBe(403)
      }
      expect(await prisma.redraftSeason.count({ where: { leagueId } })).toBe(1)
      expect(await readRolloverView(leagueId, head)).toMatchObject({ ok: true, view: { applies: true, kind: 'dynasty' } })
      const next = await ensureDynastyNextSeason(leagueId, season.id)
      expect(next).toMatchObject({ playersCarried: 4, season: 2027 })
      const incoming = await prisma.redraftRoster.findMany({ where: { seasonId: next!.id } })
      const team = (i: number) => incoming.find(r => r.ownerId === users[i])!.id

      // Every team is on its new season's roster from the moment the offseason opens, and stays there when an
      // older transition is repaired.
      const links = async () => {
        const rows = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true } })
        return ids.map(id => rows.find(r => r.id === id)!.redraftRosterId)
      }
      expect(await links()).toEqual(users.map((_, i) => team(i)))
      await prisma.roster.update({ where: { id: ids[3] }, data: { redraftRosterId: lastSeason[3] } })
      await ensureDynastyNextSeason(leagueId, season.id)
      expect(await links()).toEqual(users.map((_, i) => team(i)))

      // Last season is still found: the lineup it was scored on, and the team behind each place in its standings.
      await prisma.afRosterLineupAssignment.create({ data: { leagueId, rosterId: ids[0]!, season: 2026, week: 3, slotIndex: 0, section: 'starters', playerId: players[0]! } })
      const lineups = await loadWeekLineups(prisma, { redraftRosterIds: lastSeason, season: 2026, week: 3 })
      expect([...lineups.get(lastSeason[0]!) ?? []]).toEqual([[players[0], 'starters']])
      const standings = await loadRookieOrderInput(leagueId, { skipMaxPf: true })
      expect(lastSeason.map(id => standings!.rosterIdForTeam.get(id))).toEqual(ids)
      await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: team(0), playerId: players[0] }, data: { rosterId: team(1) } })
      await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: team(2), playerId: players[2] }, data: { droppedAt: new Date() } })
      const co = await prisma.leagueTeam.findFirstOrThrow({ where: { leagueId, isCoCommissioner: true } })
      await prisma.league.update({ where: { id: leagueId }, data: { settings: { co_commissioner_scopes: { [co.id]: ['league'] } } } })
      if (mode === 'skip') {
        const response = await start(users[1]!)
        expect(await response.json()).toMatchObject({ ok: true, seasonId: next!.id, via: 'skipped_rookie_draft' })
        expect(await (await start(head)).json()).toMatchObject({ ok: true, seasonId: next!.id, via: 'already_active', playersCarried: 0 })
        expect(await prisma.futureDraftPick.count({ where: { leagueId, status: 'active' } })).toBe(2)
      } else {
        const created = await createNextLeagueDraft(leagueId, head)
        expect(created).toMatchObject({ ok: true, kind: 'rookie', season: 2027, tradedPicksApplied: 1 })
        if (!created.ok) throw Error(created.message)
        expect(await createNextLeagueDraft(leagueId, head)).toMatchObject({ ok: false, code: 'DRAFT_STILL_OPEN' })
        for (const user of [head, users[1]!]) {
          const response = await start(user)
          expect(response.status).toBe(409)
          expect(await response.json()).toMatchObject({ code: 'ROOKIE_DRAFT_IN_PROGRESS' })
        }
        const draft = await prisma.draftSession.findUniqueOrThrow({ where: { id: created.sessionId } })
        const order = draft.slotOrder as Array<{ rosterId: string }>
        expect(order.map(slot => slot.rosterId)).toEqual([...ids].reverse())
        expect(draft.tradedPicks).toMatchObject([{ round: 1, originalRosterId: ids[0], newRosterId: ids[2] }])
        expect(await prisma.futureDraftPick.findMany({ where: { leagueId }, orderBy: { pickSeason: 'asc' } })).toMatchObject([
          { pickSeason: 2027, status: 'used', usedInDraftSessionId: draft.id },
          { pickSeason: 2028, status: 'active', usedInDraftSessionId: null, currentOwnerId: ids[2] },
        ])
      }
      const active = await prisma.redraftRosterPlayer.findMany({ where: { roster: { seasonId: next!.id }, droppedAt: null }, select: { rosterId: true, playerId: true } })
      expect(active).toHaveLength(3)
      expect(active).toEqual(expect.arrayContaining([0, 1, 3].map(i => ({ rosterId: team(i === 0 ? 1 : i), playerId: players[i] }))))
      if (mode === 'draft') {
        // The rookie draft finishes: its players join this season's rosters and the season starts.
        const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId, status: { not: 'completed' } } })
        const order = draft.slotOrder as Array<{ slot: number; rosterId: string }>
        const picks = Array.from({ length: draft.rounds * draft.teamCount }, (_, i) => {
          const round = Math.floor(i / draft.teamCount) + 1
          const slot = (i % draft.teamCount) + 1
          const original = order.find(s => s.slot === slot)!.rosterId
          const rosterId = round === 1 && original === ids[0] ? ids[2]! : original
          return { sessionId: draft.id, overall: i + 1, round, slot, rosterId, originalRosterId: original, playerId: 'rookie-' + leagueId + '-' + i, playerName: 'Rookie ' + i, position: 'RB' }
        })
        await prisma.draftPick.createMany({ data: picks })
        await prisma.draftSession.update({ where: { id: draft.id }, data: { status: 'completed', completedAt: new Date() } })
        // As it was for a season opened before the carry moved the links: every team still on last season's roster.
        for (const [i, id] of ids.entries()) await prisma.roster.update({ where: { id }, data: { redraftRosterId: lastSeason[i] } })
        await prisma.$transaction(tx => enqueueFinalization(tx, leagueId, draft.id))
        expect(await prepareLeague(leagueId, draft.id)).toMatchObject({ state: 'ready', issue: null })
        expect((await prisma.redraftSeason.findUniqueOrThrow({ where: { id: next!.id } })).status).toBe('active')
        const drafted = await prisma.redraftRosterPlayer.findMany({ where: { playerId: { startsWith: 'rookie-' + leagueId } }, select: { playerId: true, rosterId: true } })
        expect(drafted).toHaveLength(picks.length)
        for (const pick of picks) expect(drafted.find(d => d.playerId === pick.playerId)!.rosterId).toBe(team(ids.indexOf(pick.rosterId)))
      }
      expect(await links()).toEqual(users.map((_, i) => team(i)))
      expect(await history()).toEqual(before)
      expect(await prisma.redraftSeason.count({ where: { leagueId } })).toBe(2)
    } finally {
      session.id = null
      await prisma.league.deleteMany({ where: { id: leagueId } })
      await prisma.appUser.deleteMany({ where: { id: { in: users } } })
    }
  }, 600_000)
})
