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
    const leagueId = randomUUID()
    const users = Array.from({ length: 4 }, () => randomUUID())
    const head = users[0]!
    await prisma.appUser.createMany({ data: users.map(id => ({ id, username: id, email: id + '@test.invalid' })) })
    const start = async (user: string | null) => {
      session.id = user
      const response = await POST(new NextRequest('http://localhost/api/leagues/' + leagueId + '/season/start-new', {
        method: 'POST', body: JSON.stringify({ skipRookieDraft: true }),
      }), { params: Promise.resolve({ leagueId }) })
      if (!response) throw new Error("Season start returned no response")
      return response
    }
    try {
      await prisma.league.create({ data: {
        id: leagueId, userId: head, platform: 'manual', platformLeagueId: leagueId, name: 'Rollover',
        sport: 'NFL', leagueType: 'dynasty', isDynasty: true, season: 2026, leagueSize: 4,
        waiverBudget: 250,
        ...(mode === 'skip' ? { waiverSettings: { create: { faabBudget: 250, waiverEngineConfig: { faab_rollover_rule: 'reset' } } } } : {}),
        lifecycleState: 'offseason', status: 'complete',
      } })
      const season = await prisma.redraftSeason.create({ data: {
        leagueId, season: 2026, sport: 'NFL', status: 'complete', totalWeeks: 17, playoffStartWeek: 15,
      } })
      const ids: string[] = []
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
        const generic = await prisma.roster.create({ data: { leagueId, platformUserId: ownerId, faabRemaining: i * 35, waiverPriority: i + 1, playerData: { players: [playerId] }, redraftRosterId: roster.id } })
        ids.push(generic.id)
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
        ownerId: true, faabBalance: true, waiverPriority: true, wins: true, losses: true, pointsFor: true, players: { select: { playerId: true, droppedAt: true } },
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
      const balances = users.map((_, i) => mode === 'skip' ? 250 : i * 35)
      const verifyWaivers = async () => {
        const live = await prisma.roster.findMany({ where: { leagueId } })
        const seasonal = await prisma.redraftRoster.findMany({ where: { seasonId: next!.id } })
        for (const [i, id] of ids.entries()) {
          expect(live.find(r => r.id === id)).toMatchObject({ faabRemaining: balances[i], waiverPriority: i + 1 })
          expect(seasonal.find(r => r.id === team(i))).toMatchObject({ faabBalance: balances[i], waiverPriority: i + 1 })
        }
      }
      await verifyWaivers()
      const { applyTradeAssetsInTransaction } = await import('@/lib/league-trade-engine/tradeProcessor')
      const transfer = (amount: number) => prisma.$transaction(tx => applyTradeAssetsInTransaction(tx, {
        leagueId, proposerRosterId: ids[1]!, receiverRosterId: ids[2]!,
        assets: [{ itemType: 'faab', faabAmount: amount, fromRosterId: ids[1]!, toRosterId: ids[2]! }],
      }))
      await expect(transfer(999)).rejects.toThrow(/Insufficient FAAB/)
      await verifyWaivers()
      await transfer(5)
      balances[1] = balances[1]! - 5
      balances[2] = balances[2]! + 5
      await verifyWaivers()
      // A retry after an offseason debit must not issue a second budget.
      balances[1] = balances[1]! - 9
      await prisma.roster.update({ where: { id: ids[1]! }, data: { faabRemaining: balances[1] } })
      await prisma.redraftRoster.update({ where: { id: team(1) }, data: { faabBalance: balances[1] } })
      await ensureDynastyNextSeason(leagueId, season.id)
      await verifyWaivers()
      await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: team(0), playerId: players[0] }, data: { rosterId: team(1) } })
      await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: team(2), playerId: players[2] }, data: { droppedAt: new Date() } })
      const co = await prisma.leagueTeam.findFirstOrThrow({ where: { leagueId, isCoCommissioner: true } })
      await prisma.league.update({ where: { id: leagueId }, data: { settings: { co_commissioner_scopes: { [co.id]: ['league'] } } } })
      const linkedTo = async () => {
        const rows = await prisma.roster.findMany({ where: { id: { in: ids } }, select: { id: true, redraftRosterId: true } })
        return ids.map(id => rows.find(r => r.id === id)!.redraftRosterId)
      }
      const lastYear = await linkedTo()
      if (mode === 'skip') {
        const response = await start(users[1]!)
        expect(await response.json()).toMatchObject({ ok: true, seasonId: next!.id, via: 'skipped_rookie_draft' })
        // Lineups, trades and scoring reach a team's season through this link.
        expect(await linkedTo()).toEqual(users.map((_, i) => team(i)))
        expect(await (await start(head)).json()).toMatchObject({ ok: true, seasonId: next!.id, via: 'already_active', playersCarried: 0 })
        expect(await prisma.futureDraftPick.count({ where: { leagueId, status: 'active' } })).toBe(2)
      } else {
        const created = await createNextLeagueDraft(leagueId, head)
        expect(created).toMatchObject({ ok: true, kind: 'rookie', season: 2027, tradedPicksApplied: 1 })
        if (!created.ok) throw Error(created.message)
        expect(await createNextLeagueDraft(leagueId, head)).toMatchObject({ ok: false, code: 'DRAFT_STILL_OPEN' })
        expect(await linkedTo(), 'the link waits for the new season to start').toEqual(lastYear)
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
        // Resolve the actual slot after the pick changed hands, then exercise
        // both persisted roster representations twice, including an empty bench.
        const { resolvePickOwner } = await import('@/lib/live-draft-engine/PickOwnershipResolver')
        const { finalizeRosterAssignments } = await import('@/lib/live-draft-engine/RosterAssignmentService')
        const { syncCompletedDraftToRedraftSeason } = await import('@/lib/redraft/finalizeDraftToRedraftSeason')
        const board = await prisma.draftSession.findFirstOrThrow({ where: { leagueId, draftModeLabel: 'rookie' } })
        const slots = board.slotOrder as Parameters<typeof resolvePickOwner>[2]
        const slot = slots.find(row => row.rosterId === ids[0])!.slot
        const holder = resolvePickOwner(1, slot, slots, board.tradedPicks as unknown as Parameters<typeof resolvePickOwner>[3])
        expect(holder?.rosterId).toBe(ids[2])
        // Keep generic snapshots in sync with the offseason moves simulated above.
        for (const [index, owned] of [[], [players[1], players[0]], [], [players[3]]].entries()) {
          await prisma.roster.update({ where: { id: ids[index]! }, data: { playerData: { players: owned as string[] } } })
        }
        const rookie = randomUUID()
        await prisma.draftPick.create({ data: {
          sessionId: board.id, overall: slot, round: 1, slot, rosterId: holder!.rosterId,
          originalRosterId: ids[0], playerId: rookie, playerName: 'Rookie', position: 'RB', sportType: 'NFL',
        } })
        await prisma.draftSession.update({ where: { id: board.id }, data: { status: 'completed', completedAt: new Date() } })
        for (let pass = 0; pass < 2; pass++) {
          await finalizeRosterAssignments(leagueId, board.id)
          await syncCompletedDraftToRedraftSeason(leagueId)
          const rows = await prisma.redraftRosterPlayer.findMany({
            where: { roster: { seasonId: next!.id }, droppedAt: null }, select: { rosterId: true, playerId: true },
          })
          expect(rows).toHaveLength(4)
          expect(rows).toEqual(expect.arrayContaining([...active, { rosterId: team(2), playerId: rookie }]))
          const receiver = await prisma.roster.findUniqueOrThrow({ where: { id: holder!.rosterId } })
          expect(receiver.playerData).toMatchObject({ players: [rookie] })
        }
      }
      await verifyWaivers()
      expect(await history()).toEqual(before)
      expect(await prisma.redraftSeason.count({ where: { leagueId } })).toBe(2)
    } finally {
      session.id = null
      await prisma.league.deleteMany({ where: { id: leagueId } })
      await prisma.appUser.deleteMany({ where: { id: { in: users } } })
    }
  }, 300_000)
})
