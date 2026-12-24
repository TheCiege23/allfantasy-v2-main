// @vitest-environment node
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'

const url = process.env.PHASE_ONE_FULL_DB
if (url && !/^postgresql:\/\/draft_test@127\.0\.0\.1:\d+\/phase1_full_test$/.test(url)) {
  throw new Error('Full draft integration requires a disposable loopback database')
}
const db = new PrismaClient({ datasourceUrl: url || 'postgresql://localhost:1/disabled' })
// Only replace the connection. All writes and reads use the generated client and full schema.
vi.mock('@/lib/prisma', () => ({ get prisma() { return db } }))
// Keep external delivery disabled. Assert that only the winning board transition announces.
type Dispatch = import('@/lib/notifications/NotificationDispatcher').DispatchNotificationParams
const delivery = vi.hoisted(() => vi.fn(async (_message: Dispatch) => undefined))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: delivery }))
function announcements(leagueId:string) {
  return delivery.mock.calls.map(([payload])=>payload).filter(p=>p.leagueId===leagueId && p.type==='draft_ended')
}
afterAll(() => db.$disconnect())

async function createBoard(sport: 'NFL'|'NBA'|'NHL'|'MLB'|'NCAAB'|'NCAAF'|'SOCCER', position: string, type: string, teamCount = 2) {
  await db.tenant.upsert({where:{id:'allfantasy'},create:{id:'allfantasy',slug:'allfantasy',name:'Local test'},update:{}})
  const managers = await Promise.all(Array.from({ length: teamCount }, () => db.appUser.create({ data: { username: 'test'+randomUUID().slice(0,15), email: randomUUID()+'@example.invalid' } })))
  const league = await db.league.create({ data: {
    name: 'Local integration', ...(teamCount > 2 && { leagueSize: teamCount }), userId: managers[0].id, platform: 'allfantasy', platformLeagueId: randomUUID(),
    sport, season: 2026, leagueType: 'redraft', lifecycleState: 'drafting', settings: {},
  } })
  const leagueId = league.id
  const seats = await Promise.all(managers.map(async (user,i) => {
    const roster = await db.roster.create({ data: { leagueId, platformUserId: user.id, playerData: {}, faabRemaining: 37 } })
    const displayName = 'Team '+i
    await db.leagueTeam.create({ data: { leagueId, externalId: roster.id, platformUserId: user.id, claimedByUserId:user.id, ownerName:displayName, teamName:displayName } })
    return { slot:i+1, rosterId:roster.id, displayName }
  }))
  const auction = type === 'auction'
  const session = await db.draftSession.create({ data: {
    leagueId, status:'in_progress', teamCount, rounds:1, slotOrder:seats, draftType:type, sportType:sport,
    ...(auction ? { auctionBudgetPerTeam: 140, auctionBudgets: Object.fromEntries(seats.map(s=>[s.rosterId,120])), auctionState:{currentBid:0} } : {}),
    picks:{create:seats.map((s,i)=>({ rosterId:s.rosterId, round:1, overall:i+1, slot:i+1, position, playerName:'Fixture '+i,
      playerId:randomUUID(), amount:auction?20:null }))},
  }, include: { picks:true } })
  return { leagueId, session, seats }
}

describe.skipIf(!url)('full PostgreSQL draft completion', () => {
  it('replays batched assignments under a lease without reviving drops or trades', async () => {
    const { leagueId, session } = await createBoard('NFL','QB','snake')
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { writeDraftSelections } = await import('@/lib/redraft/writeDraftSelections')
    await completeDraftSession(leagueId, session.id)
    const job = await db.draftFinalization.update({
      where: { sessionId: session.id, state: 'ready' },
      data: { state: 'processing', step: 'season' },
    })
    const [one, two] = await db.redraftRoster.findMany({ where: { leagueId } })
    const rows = Array.from({ length: 61 }, () => ({
      rosterId: one.id, playerId: randomUUID(), playerName: 'Fixture', position: 'QB', sport: 'NFL', slotType: 'bench',
    }))
    const run = () => writeDraftSelections(job.seasonId!, job, rows)
    try {
      await expect(writeDraftSelections(job.seasonId!, { ...job, attempt: job.attempt + 1 }, rows)).rejects.toMatchObject({ code: 'P2025' })
      await expect(writeDraftSelections(job.seasonId!, job, [...rows, rows[0]])).rejects.toThrow('Duplicate')
      const added = await Promise.all([run(), run()])
      expect(added.flat()).toHaveLength(61)
      const first = added.flat().find(p => p.playerId === rows[0].playerId)!
      const last = added.flat().find(p => p.playerId === rows[60].playerId)!
      await db.redraftRosterPlayer.update({ where: { id: first.id }, data: { droppedAt: new Date() } })
      await db.redraftRosterPlayer.update({ where: { id: last.id }, data: { rosterId: two.id } })
      expect(await run()).toEqual([])
      expect(await db.redraftRosterPlayer.count({ where: { playerId: { in: rows.map(r => r.playerId) } } })).toBe(61)
    } finally {
      await db.draftFinalization.update({ where: { sessionId: session.id }, data: { state: 'ready', step: 'done', nextAttempt: null } })
    }
  }, 180000)

  it.each([
    ['NFL','QB','snake'],['NBA','PG','linear'],['NHL','C','snake'],['MLB','SS','linear'],
    ['NCAAB','PG','snake'],['NCAAF','QB','linear'],['SOCCER','GK','snake'],['NBA','PG','auction'],
  ] as const)('materializes %s %s %s and protects subsequent moves', async (sport,position,type) => {
    delivery.mockClear()
    const { leagueId, session, seats } = await createBoard(sport,position,type)
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
    await Promise.all([completeDraftSession(leagueId,session.id), completeDraftSession(leagueId,session.id)])
    const notices=announcements(leagueId)
    expect(notices).toHaveLength(1)
    expect(notices[0].dedupePrefix).toBe('draft_ended:'+leagueId+':'+session.id)
    const managers=await db.roster.findMany({where:{leagueId}})
    expect([...notices[0].userIds].sort()).toEqual(managers.map(m=>m.platformUserId).sort())
    const journal = await db.draftFinalization.findUniqueOrThrow({ where:{sessionId:session.id} })
    expect(journal, JSON.stringify(journal)).toMatchObject({ state:'ready',step:'done',issue:null })
    const seasons=await db.redraftSeason.findMany({where:{leagueId}})
    expect(seasons).toHaveLength(1)
    const seasonId=seasons[0].id
    expect(journal.seasonId).toEqual(seasonId)
    expect(seasons[0].status).toBe('active')
    expect((await db.league.findUniqueOrThrow({where:{id:leagueId}})).lifecycleState).toBe('post_draft')
    const schedule = await db.redraftMatchup.findMany({where:{seasonId},orderBy:{id:'asc'}})
    expect(schedule.length).toBeGreaterThan(0)
    for (const seat of seats) {
      const generic = await db.roster.findUniqueOrThrow({where:{id:seat.rosterId}})
      const pick = session.picks.find(p=>p.rosterId===seat.rosterId)!
      expect(generic.playerData).toMatchObject({players:[pick.playerId]})
      const rosterId=generic.redraftRosterId!
      const team=await db.redraftRoster.findUniqueOrThrow({where:{id:rosterId}})
      expect(team).toMatchObject({seasonId,faabBalance:37})
      const players=await db.redraftRosterPlayer.findMany({where:{rosterId,droppedAt:null}})
      expect(players.map(p=>p.playerId)).toEqual([pick.playerId])
      await db.redraftRosterPlayer.update({where:{id:players[0].id},data:{droppedAt:new Date()}})
      await db.redraftRoster.update({where:{id:rosterId},data:{faabBalance:13}})
      await prepareLeague(leagueId,session.id)
      expect(await db.redraftRosterPlayer.count({where:{rosterId,droppedAt:null}})).toBe(0)
      expect((await db.redraftRoster.findUniqueOrThrow({where:{id:rosterId}})).faabBalance).toBe(13)
    }
    expect(await db.redraftMatchup.findMany({where:{seasonId},orderBy:{id:'asc'}})).toEqual(schedule)
  },360000)

  it.each([3, 4, 7])('honors a keeper on a %iRR board through replay', async reversalRound => {
    const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake')
    const rounds = reversalRound + 1
    const picks = Array.from({ length: (rounds - 1) * 2 }, (_, i) => {
      const round = 2 + Math.floor(i / 2)
      const backward = round < reversalRound ? round % 2 === 0 : round % 2 === 1
      const slot = backward ? 2 - i % 2 : 1 + i % 2
      return {
        sessionId: session.id, overall: i + 3, round, slot, rosterId: seats[slot - 1].rosterId,
        playerId: randomUUID(), playerName: 'Player ' + i, position: round % 2 ? 'WR' : 'RB',
        source: round === reversalRound && slot === 1 ? 'keeper' : 'commissioner',
      }
    })
    const keeper = picks.find(p => p.source === 'keeper')!
    await db.league.update({ where: { id: leagueId }, data: { leagueType: 'keeper' } })
    await db.draftSession.update({ where: { id: session.id }, data: {
      rounds, reversalRound, thirdRoundReversal: false, draftModeLabel: 'keeper',
      keeperSelections: [{ roundCost: reversalRound, rosterId: keeper.rosterId,
        playerId: keeper.playerId, playerName: keeper.playerName, position: keeper.position }],
    } })
    await db.draftPick.createMany({ data: picks })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId, session.id)
    await completeDraftSession(leagueId, session.id)
    const job = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
    expect(job).toMatchObject({ state: 'ready', attempt: 1, issue: null })
    const assigned = await db.redraftRosterPlayer.findMany({ where: { roster: { leagueId } } })
    expect(assigned).toHaveLength(rounds * 2)
    expect(assigned.filter(p => p.playerId === keeper.playerId)).toHaveLength(1)
  }, 360000)

  it.each(['offline', 'auto', 'slow', 'keeper', 'startup', 'rookie', 'supplemental', 'dispersal'] as const)(
    'finalizes a persisted %s board without repeating assignments or announcements', async mode => {
      const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake')
      const followUp = ['rookie', 'supplemental', 'dispersal'].includes(mode)
      const dynasty = followUp || mode === 'startup'
      const first = session.picks.find(p => p.overall === 1)!
      const settings = { requested_draft_type: mode === 'auto' || mode === 'offline' ? mode : 'snake' }
      await db.league.update({ where: { id: leagueId }, data: {
        settings, isDynasty: dynasty, leagueType: dynasty ? 'dynasty' : mode === 'keeper' ? 'keeper' : 'redraft',
      } })
      await db.draftSession.update({ where: { id: session.id }, data: {
        draftModeLabel: mode, timerSeconds: mode === 'slow' ? 28800 : mode === 'offline' ? null : 90,
        ...(mode === 'keeper' && { keeperSelections: [{ roundCost: 1, rosterId: first.rosterId,
          playerId: first.playerId, playerName: first.playerName, position: first.position }] }),
      } })
      await db.draftPick.updateMany({ where: { sessionId: session.id }, data: {
        source: mode === 'auto' ? 'auto' : 'commissioner',
      } })
      if (mode === 'keeper') await db.draftPick.update({ where: { id: first.id }, data: { source: 'keeper' } })
      const veteran = { id: randomUUID(), name: 'Veteran', team: 'DAL', position: 'WR' }
      const taxi = { id: randomUUID(), name: 'Reserve', team: 'DAL', position: 'RB' }
      const prior = followUp ? await db.draftSession.create({ data: {
        leagueId, status: 'completed', teamCount: 2, rounds: 1, slotOrder: seats, draftType: 'snake',
        createdAt: new Date(session.createdAt.getTime() - 86400000), completedAt: new Date(session.createdAt.getTime() - 1000),
      } }) : null
      if (prior) await db.roster.update({ where: { id: first.rosterId }, data: { playerData: {
        players: [veteran.id, taxi.id], starters: [veteran.id],
        lineup_sections: { starters: [veteran], bench: [], taxi: [taxi], ir: [], devy: [] },
      } } })
      const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
      await completeDraftSession(leagueId, session.id)
      const job = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
      expect(job).toMatchObject({ state: 'ready', issue: null })
      const schedule = await db.redraftMatchup.findMany({ where: { leagueId }, orderBy: { id: 'asc' } })
      expect(schedule.length).toBeGreaterThan(0)
      const roster = await db.roster.findUniqueOrThrow({ where: { id: first.rosterId } })
      if (prior) {
        expect(roster.playerData).toMatchObject({ lineup_sections: {
          starters: [expect.objectContaining({ id: veteran.id })], taxi: [expect.objectContaining({ id: taxi.id })],
          bench: [expect.objectContaining({ id: first.playerId })],
        } })
        expect(await db.draftSession.findUniqueOrThrow({ where: { id: prior.id } })).toEqual(prior)
      }
      await completeDraftSession(leagueId, session.id)
      expect(await db.redraftMatchup.findMany({ where: { leagueId }, orderBy: { id: 'asc' } })).toEqual(schedule)
      expect(await db.roster.findUniqueOrThrow({ where: { id: first.rosterId } })).toEqual(roster)
      for (const p of session.picks) {
        if (!p.playerId) throw new Error('Fixture requires player identity')
        expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId }, playerId: p.playerId } })).toBe(1)
      }
      expect(announcements(leagueId)).toHaveLength(1)
    }, 360000,
  )

  it.each(['big_brother', 'king_of_the_hill'] as const)(
    'keeps %s configuration and assignments intact across a manager replacement and replay', async variant => {
      const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake')
      const bigBrother = variant === 'big_brother'
      const settings = { aliasTags: bigBrother ? [] : [variant], draft_type: 'snake' }
      await db.league.update({ where: { id: leagueId }, data: {
        leagueType: bigBrother ? variant : 'redraft', settings,
      } })
      const config = bigBrother ? await db.bigBrotherLeagueConfig.create({ data: { leagueId } }) : null
      const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
      const { prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
      await completeDraftSession(leagueId, session.id)
      const where = { sessionId: session.id }
      const job = await db.draftFinalization.findUniqueOrThrow({ where })
      expect(job).toMatchObject({ state: 'ready', issue: null })
      const replacement = await db.appUser.create({ data: {
        username: 'test' + randomUUID().slice(0, 15), email: randomUUID() + '@example.invalid',
      } })
      const rosterId = seats[0].rosterId
      const roster = await db.roster.update({ where: { id: rosterId }, data: { platformUserId: replacement.id } })
      const changed = await db.leagueTeam.updateMany({ where: { leagueId, externalId: rosterId },
        data: { claimedByUserId: replacement.id, platformUserId: replacement.id } })
      expect(changed.count).toBe(1)
      await prepareLeague(leagueId, session.id, 'fixture')
      await completeDraftSession(leagueId, session.id)
      expect(await db.roster.findUniqueOrThrow({ where: { id: rosterId } })).toEqual(roster)
      expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId } } })).toBe(2)
      expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ attempt: job.attempt, state: 'ready' })
      expect(announcements(leagueId)).toHaveLength(1)
      const stored = await db.league.findUniqueOrThrow({ where: { id: leagueId } })
      expect(stored.settings).toMatchObject(settings)
      if (config) expect(await db.bigBrotherLeagueConfig.findUniqueOrThrow({ where: { leagueId } })).toEqual(config)
      else {
        const { readFormatRules } = await import('@/lib/trade-intel/leagueFormatRules')
        expect(readFormatRules({ leagueType: 'redraft', aliasTags: settings.aliasTags }).concept).toBe(variant)
      }
    }, 360000,
  )

  it('permits exactly two server-authorized copies on different rosters and survives replay', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const [first, second] = [...session.picks].sort((a, b) => a.overall - b.overall)
    await db.draftPick.delete({ where: { id: second.id } })
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const request = {
      leagueId, playerId: first.playerId!, playerName: first.playerName, position: first.position,
      rosterId: second.rosterId, source: 'commissioner' as const, expectedOverall: 2,
    }
    expect((await submitPick(request)).success).toBe(false)
    await db.draftSession.update({ where: { id: session.id }, data: { playerCopies: 2 } })
    expect(await submitPick(request)).toMatchObject({ success: true })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId, session.id)
    const job = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
    expect(job).toMatchObject({ state: 'ready', issue: null })
    const players = await db.redraftRosterPlayer.findMany({ where: { roster: { leagueId }, playerId: request.playerId } })
    expect(players).toHaveLength(2)
    expect(new Set(players.map(p => p.rosterId)).size).toBe(2)
  }, 360000)

  it.each([true, false])('settles FAAB and a future pick atomically when eligible (dynasty=%s)', async (dynasty) => {
    const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake')
    const [b, a] = seats.map(s => s.rosterId)
    await db.league.update({ where: { id: leagueId }, data: {
      platform: 'manual', leagueType: dynasty ? 'dynasty' : 'redraft', isDynasty: dynasty,
    } })
    const year = 2027
    const future = await db.futureDraftPick.create({ data: {
      leagueId, pickSeason: year, round: 1, originalRosterId: b, currentOwnerId: b,
    } })
    const assets = [
      { id: 'future', assetType: 'draft_pick', pickId: 'fdp:' + year + ':1:' + b, sourceRosterId: b, isAvailable: true },
      { id: 'budget', assetType: 'faab', faabAmount: 7, sourceRosterId: a, isAvailable: true },
    ]
    await db.draftSession.update({ where: { id: session.id }, data: {
      draftModeLabel: 'dispersal', dispersalPoolConfig: { assets },
    } })
    for (const p of session.picks) {
      await db.draftPick.update({ where: { id: p.id }, data: {
        playerId: assets[2 - p.overall].id, assetType: 'dispersal_asset', position: 'ASSET',
      } })
    }
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId, session.id)
    await completeDraftSession(leagueId, session.id)
    const journal = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
    if (!dynasty) {
      expect(journal.readyAt).toBeNull()
      expect(journal.step).toBe('verify')
      expect((await db.roster.findMany({ where: { leagueId } })).map(r => r.faabRemaining)).toEqual([37, 37])
      expect((await db.redraftRoster.findMany({ where: { leagueId } })).map(r => r.faabBalance)).toEqual([37, 37])
      return
    }
    expect(journal.state).toBe('ready')
    expect(await db.futureDraftPick.findUniqueOrThrow({ where: { id: future.id } })).toMatchObject({ currentOwnerId: a })
    const balances = await Promise.all([a, b].map(id => db.roster.findUniqueOrThrow({ where: { id } })))
    expect(balances.map(x => x.faabRemaining)).toEqual([30, 44])
    expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId } } })).toBe(0)
  }, 360000)

  it('blocks transactions through a failed board check and releases them after repair', async () => {
    const { leagueId, session } = await createBoard('NFL','QB','snake')
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
    const { assertLifecycleActionAllowed } = await import('@/server/services/leagueLifecycleService')
    const { userId } = await db.league.findUniqueOrThrow({where:{id:leagueId}})
    const where = {id:session.picks[0].id}
    await db.draftPick.update({where,data:{playerId:null}})
    await completeDraftSession(leagueId,session.id)
    const pending = await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})
    expect(pending).toMatchObject({state:'blocked',readyAt:null})
    expect(await db.redraftSeason.count({where:{leagueId}})).toBe(0)
    for (const action of ['trade_act','roster_edit','waiver_claim_submit'] as const) {
      expect(await assertLifecycleActionAllowed(leagueId,action,userId)).toMatchObject({
        ok:false,err:{code:'DRAFT_PREPARATION_PENDING',status:409},
      })
    }
    await db.draftPick.update({where,data:{playerId:session.picks[0].playerId}})
    expect(await prepareLeague(leagueId,session.id,userId)).toMatchObject({state:'ready',attempt:2})
    const allowed = await assertLifecycleActionAllowed(leagueId,'trade_act',userId)
    if (!allowed.ok) expect(allowed.err.code).not.toBe('DRAFT_PREPARATION_PENDING')
  },360000)
  it.each(['internal_test', 'manual'])('uses the stored league source for %s trend eligibility', async platform => {
    const { leagueId, session } = await createBoard('NFL','QB','snake')
    await db.league.update({ where: { id: leagueId }, data: { platform } })
    const last = session.picks.find(p => p.overall === 2)!
    await db.draftPick.delete({ where: { id: last.id } })
    const signals = await import('@/lib/player-trend/signal-integration')
    const signal = vi.spyOn(signals, 'recordTrendSignalByPlayerId').mockResolvedValue(undefined)
    try {
      const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
      const result = await submitPick({
        leagueId, playerId: randomUUID(), playerName: 'Fixture', position: 'QB',
        team: 'FA', source: 'commissioner', expectedOverall: 2, rosterId: last.rosterId,
      })
      expect(result.success).toBe(true)
      expect(signal).toHaveBeenCalledTimes(platform === 'manual' ? 1 : 0)
    } finally {
      signal.mockRestore()
    }
  }, 360000)

  it('binds competing manager clicks to one snake turn even when the same roster picks next', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const last = session.picks.find(p => p.overall === 2)!
    await db.draftSession.update({ where: { id: session.id }, data: { rounds: 2 } })
    await db.draftPick.delete({ where: { id: last.id } })
    const roster = await db.roster.findUniqueOrThrow({ where: { id: last.rosterId } })
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const click = (name: string, expectedOverall: number) => submitPick({
      leagueId, playerId: randomUUID(), playerName: name, position: 'WR', team: 'FA',
      source: 'user', madeByUserId: roster.platformUserId!, expectedOverall, rosterId: last.rosterId,
    })
    const results = await Promise.all([click('First', 2), click('Second', 2)])
    expect(results.filter(r => r.success), JSON.stringify(results)).toHaveLength(1)
    expect(await click('Late', 2)).toMatchObject({ success: false, code: 'DRAFT_PICK_STALE_OVERALL' })
    expect(await db.draftPick.count({ where: { sessionId: session.id } })).toBe(2)
    expect(await click('Next', 3)).toMatchObject({ success: true })
  }, 360000)

  it.each([2, 12])('commits one final pick when %i independent requests race', async count => {
    const { leagueId, session } = await createBoard('NFL','QB','snake')
    const last = session.picks.find(p=>p.overall === 2)!
    await db.draftPick.delete({where:{id:last.id}})
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const results = await Promise.all(Array.from({length: count}, (_, name) => submitPick({
      leagueId, playerId:randomUUID(), playerName:'Fixture '+name, position:'QB',
      team:'FA', source:'commissioner', expectedOverall:2, rosterId:last.rosterId,
    })))
    expect(results.filter(r=>r.success),JSON.stringify(results)).toHaveLength(1)
    expect(await db.draftPick.count({where:{sessionId:session.id}})).toBe(2)
    expect(await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})).toMatchObject({state:'ready'})
    expect(announcements(leagueId)).toHaveLength(1)
  },360000)

  it('retains readiness when notification delivery fails and never reannounces on a duplicate completion',async()=>{
    const {leagueId,session}=await createBoard('NFL','QB','snake')
    const {completeDraftSession}=await import('@/lib/live-draft-engine/DraftSessionService')
    delivery.mockRejectedValueOnce(new Error('simulated delivery outage'))
    await completeDraftSession(leagueId,session.id)
    await completeDraftSession(leagueId,session.id)
    expect(announcements(leagueId)).toHaveLength(1)
    expect(await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})).toMatchObject({state:'ready'})
  },360000)

  it('refreshes during season preparation and finishes once despite a recap outage', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const { completeDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
    const artifacts = await import('@/lib/league/format-artifact-service')
    const where = { sessionId: session.id }
    let during: unknown
    const recap = vi.spyOn(artifacts, 'ensureDraftRecapArtifact').mockImplementationOnce(async () => {
      const snapshot = await buildSessionSnapshot(leagueId, new Date(), undefined, { skipRepair: true })
      const job = await db.draftFinalization.findUniqueOrThrow({ where })
      during = { picks: snapshot?.picks.length, readyAt: job.readyAt, state: job.state }
      throw new Error('simulated draft recap outage')
    })
    try {
      await completeDraftSession(leagueId, session.id)
      await completeDraftSession(leagueId, session.id)
      expect(recap).toHaveBeenCalledExactlyOnceWith(leagueId, session.id)
      expect(during).toEqual({ picks: 2, readyAt: null, state: 'processing' })
      expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ state: 'ready', attempt: 1 })
      expect(announcements(leagueId)).toHaveLength(1)
    } finally {
      recap.mockRestore()
    }
  }, 360000)

  it('advances a pending finalization via the authenticated scheduler and records its scan', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const where = { sessionId: session.id }
    await db.draftSession.update({ where: { id: session.id }, data: { status: 'completed', completedAt: new Date() } })
    await db.draftFinalization.create({ data: { ...where, leagueId, nextAttempt: new Date(0) } })
    const key = randomUUID()
    vi.stubEnv('CRON_SECRET', key)
    vi.stubEnv('DRAFT_TICK_CRON_ENABLED', 'false')
    try {
      const { GET } = await import('@/app/api/cron/draft-tick/route')
      const tick = (token: string) => GET(new Request('http://localhost/api/cron/draft-tick', {
        headers: { authorization: 'Bearer ' + token },
      }) as never)
      expect((await tick('invalid')).status).toBe(401)
      expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ state: 'pending', attempt: 0 })
      const startedAt = new Date()
      const response = await tick(key)
      expect(response.status).toBe(200)
      const { recovery } = await response.json()
      expect(recovery.scanned).toBeGreaterThan(0)
      expect(recovery.errors).toBe(0)
      const run = await db.syncJobRun.findFirstOrThrow({ where: { jobName: 'cron-draft-tick', startedAt: { gte: startedAt } }, orderBy: { startedAt: 'desc' } })
      expect(run.metadata).toMatchObject({ recovery })
      const ready = await db.draftFinalization.findUniqueOrThrow({ where })
      expect(ready).toMatchObject({ state: 'ready', attempt: 1, readyAt: expect.any(Date) })
      expect((await tick(key)).status).toBe(200)
      expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ attempt: 1, readyAt: ready.readyAt })
      expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId }, droppedAt: null } })).toBe(2)
    } finally { vi.unstubAllEnvs() }
  }, 360000)

  it('recovers a controlled pending board once across competing scans and a later tick', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const where = { sessionId: session.id }
    const { recoverDrafts } = await import('@/lib/live-draft-engine/finalizationJob')
    await db.$transaction(async tx => {
      await tx.draftSession.update({ where: { id: session.id }, data: { status: 'completed', completedAt: new Date() } })
      await tx.draftFinalization.create({ data: { ...where, leagueId, nextAttempt: new Date(0) } })
    })
    expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ state: 'pending', step: 'board', attempt: 0, readyAt: null })
    expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId } } })).toBe(0)
    const scans = await Promise.all([recoverDrafts(), recoverDrafts()])
    expect(scans.some(s => s.scanned > 0)).toBe(true)
    const ready = await db.draftFinalization.findUniqueOrThrow({ where })
    expect(ready).toMatchObject({ state: 'ready', step: 'done', attempt: 1, readyAt: expect.any(Date), issue: null })
    await recoverDrafts()
    expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ attempt: 1, readyAt: ready.readyAt })
    expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId }, droppedAt: null } })).toBe(2)
    expect(announcements(leagueId)).toHaveLength(0)
  }, 360000)

  it('configures copies and owned lots before the draft and settles only submitted assets', async () => {
    const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake')
    const { commissionerInventory } = await import('@/lib/live-draft-engine/commissionerInventory')
    const { visibleLots } = await import('@/lib/live-draft-engine/draftInventory')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const league = await db.league.update({ where: { id: leagueId }, data: { platform: 'manual', leagueType: 'dynasty', isDynasty: true } })
    await db.draftPick.deleteMany({ where: { sessionId: session.id } })
    await db.draftSession.update({ where: { id: session.id }, data: { status: 'pre_draft' } })
    const season = await db.redraftSeason.create({ data: { leagueId, season: 2026, sport: 'NFL', status: 'setup', totalWeeks: 17, playoffStartWeek: 15 } })
    for (const seat of seats) {
      const r = await db.roster.findUniqueOrThrow({ where: { id: seat.rosterId } })
      const team = await db.redraftRoster.create({ data: { leagueId, seasonId: season.id, ownerId: r.platformUserId!, ownerName: seat.displayName, faabBalance: 37 } })
      await db.roster.update({ where: { id: r.id }, data: { redraftRosterId: team.id } })
    }
    const [a,b] = seats.map(s => s.rosterId)
    const view = await commissionerInventory(leagueId, league.userId)
    const budget = view.options.find(o => o.max === 37 && o.label.startsWith('Team 1'))!
    const pick = view.options.find(o => !o.max && o.label.startsWith('Team 0') && o.label.includes('2027'))!
    expect(budget).toBeDefined()
    expect(pick).toBeDefined()
    const request = { sessionId: session.id, version: view.version, copies: 2, selections: [{ key: budget.key, amount: 7 }, { key: pick.key }] }
    const save = (data = request) => commissionerInventory(leagueId, league.userId, data)
    await expect(save({ ...request, copies: 3 })).rejects.toThrow(/copies|copy/)
    await expect(save({ ...request, selections: [{ key: budget.key, amount: 38 }] })).rejects.toThrow(/FAAB/)
    await expect(save({ ...request, selections: [{ key: pick.key }, { key: pick.key }] })).rejects.toThrow(/Duplicate/)
    await expect(save({ ...request, selections: [{ key: 'unowned' }] })).rejects.toThrow(/unavailable/)
    const saved = await save()
    expect(saved.copies).toBe(2)
    expect(saved.options.filter(o => o.selected)).toHaveLength(2)
    await expect(save()).rejects.toThrow(/changed/)
    const clear = await save({ ...request, version: saved.version, selections: [] })
    expect((await db.draftSession.findUniqueOrThrow({ where: { id: session.id } })).draftModeLabel).toBeNull()
    await save({ ...request, version: clear.version })
    expect(await db.leagueAuditLog.count({ where: { leagueId, actionType: 'draft_inventory_updated' } })).toBe(3)
    const board = await db.draftSession.update({ where: { id: session.id }, data: { status: 'in_progress' }, include: { picks: true } })
    await expect(save()).rejects.toThrow(/before/)
    const lots = visibleLots(board)
    expect(lots).toHaveLength(2)
    const { buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
    const snapshot = await buildSessionSnapshot(leagueId, new Date(), undefined, { skipRepair: true })
    expect(snapshot?.playerCopies).toBe(2)
    expect(snapshot?.dispersalAssets).toEqual(lots)
    const invalid = { leagueId, rosterId: a, playerName: 'Forged', position: 'QB', expectedOverall: 1, source: 'user' as const }
    expect(await submitPick({ ...invalid, playerId: lots[0].id })).toMatchObject({ success: false })
    expect(await submitPick({ ...invalid, playerId: lots.find(l => l.sourceRosterId === a)!.id,
      assetType: 'dispersal_asset' })).toMatchObject({ success: false })
    for (const [index, rosterId] of [a,b].entries()) {
      const lot = lots.find(l => l.sourceRosterId !== rosterId)!
      expect(await submitPick({ leagueId, rosterId, playerId: lot.id, playerName: 'Forged', position: 'ASSET',
        assetType: 'dispersal_asset', expectedOverall: index + 1, source: 'user' })).toMatchObject({ success: true })
    }
    expect(await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })).toMatchObject({ state: 'ready' })
    expect(await db.draftPick.count({ where: { sessionId: session.id, playerName: 'Forged' } })).toBe(0)
    expect((await db.roster.findUniqueOrThrow({ where: { id: a } })).faabRemaining).toBe(44)
    expect((await db.roster.findUniqueOrThrow({ where: { id: b } })).faabRemaining).toBe(30)
    expect(await db.futureDraftPick.count({ where: { leagueId, currentOwnerId: b, originalRosterId: a } })).toBe(1)
  }, 360000)

  it.each(['season', 'specialty', 'verify'])('reclaims a crashed worker at %s without overwriting subsequent FAAB',async checkpoint=>{
    const {leagueId,session,seats}=await createBoard('NFL','QB','snake')
    await db.draftSession.update({where:{id:session.id},data:{status:'completed',completedAt:new Date()}})
    await db.draftFinalization.create({data:{leagueId,sessionId:session.id}})
    const exitCode=await new Promise<number|null>((resolve,reject)=>{
      const child=spawn(process.execPath,['--conditions=react-server','--import','tsx','__tests__/draft/phase-one-crash-worker.cjs',leagueId,session.id,checkpoint],{
        env:{...process.env,DATABASE_URL:url,DIRECT_URL:url,TEST_DATABASE_URL:url},
        stdio:'inherit',windowsHide:true,timeout:285000,
      })
      child.once('error',reject)
      child.once('exit',resolve)
    })
    expect(exitCode).toBe(73)
    const where={sessionId:session.id}
    expect(await db.draftFinalization.findUniqueOrThrow({where})).toMatchObject({attempt:1,state:'processing',step:checkpoint})
    const {recoverDrafts}=await import('@/lib/live-draft-engine/finalizationJob')
    await db.roster.update({where:{id:seats[0].rosterId},data:{faabRemaining:11}})
    await db.draftFinalization.update({where,data:{nextAttempt:new Date(0)}})
    await Promise.all([recoverDrafts(),recoverDrafts()])
    expect(await db.draftFinalization.findUniqueOrThrow({where})).toMatchObject({state:'ready',attempt:2})
    const roster=await db.roster.findUniqueOrThrow({where:{id:seats[0].rosterId}})
    expect(roster.faabRemaining).toBe(11)
    expect(await db.redraftRosterPlayer.count({where:{roster:{leagueId},droppedAt:null}})).toBe(2)
  },360000)

  it('drains more than one recovery batch in order without duplicate assignments', async () => {
    const jobs: { leagueId: string; sessionId: string }[] = []
    for (let i = 0; i < 7; i++) {
      const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
      const sessionId = session.id
      await db.draftSession.update({ where: { id: sessionId }, data: { status: 'completed', completedAt: new Date() } })
      // Sort before any grading retries left by other tests in this disposable database.
      await db.draftFinalization.create({ data: { leagueId, sessionId, nextAttempt: new Date(-10000 + i) } })
      jobs.push({ leagueId, sessionId })
    }
    const { recoverDrafts } = await import('@/lib/live-draft-engine/finalizationJob')
    const states = () => db.draftFinalization.findMany({
      where: { sessionId: { in: jobs.map(j => j.sessionId) } }, select: { state: true, attempt: true },
    })
    expect(await recoverDrafts()).toEqual({ scanned: 5, errors: 0 })
    expect((await states()).filter(j => j.state === 'ready')).toHaveLength(5)
    expect((await states()).filter(j => j.state === 'pending')).toHaveLength(2)
    await Promise.all([recoverDrafts(), recoverDrafts()])
    expect(await states()).toEqual(jobs.map(() => ({ state: 'ready', attempt: 1 })))
    for (const { leagueId } of jobs) {
      expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId }, droppedAt: null } })).toBe(2)
    }
  }, 360000)

  it('hands a native best ball tournament to weekly scoring without duplicating entries', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake', 4)
    const { id: contestId } = await db.bestBallContest.create({ data: {
      name: 'Local scoring handoff', sport: 'NFL', podSize: 4, rosterSize: 1, rounds: 1,
    } })
    await db.league.update({ where: { id: leagueId }, data: {
      bbContestId: contestId, bestBallMode: true, settings: {
        best_ball_settings: { contestStructure: 'tournament', regularSeasonLength: 14, tournamentAdvancementRounds: 0 },
      },
    } })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { runNativeTournamentWeek } = await import('@/lib/bestball/nativeTournament')
    await completeDraftSession(leagueId, session.id)
    const job = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
    expect(job.state).toBe('ready')
    const seasonId = job.seasonId!
    const where = { seasonId, week: 1, isMedianMatchup: false }
    expect(await db.redraftMatchup.count({ where })).toBe(2)
    expect(await runNativeTournamentWeek(seasonId, 1)).toBe('waiting_for_final_scores')
    await db.redraftMatchup.updateMany({ where, data: { status: 'final', homeScore: 92, awayScore: 81 } })
    for (let i = 0; i < 2; i++) {
      expect(await runNativeTournamentWeek(seasonId, 1)).toBe('scored')
      await completeDraftSession(leagueId, session.id)
      const entries = await db.bestBallEntry.findMany({ where: { contestId } })
      expect(entries.map(e => e.totalPoints).sort()).toEqual([81, 81, 92, 92])
      expect(entries.every(e => Array.isArray(e.weeklyScores) && e.weeklyScores.length === 1)).toBe(true)
      expect(await db.bestBallPod.count({ where: { contestId, draftSessionId: session.id, status: 'active' } })).toBe(1)
    }
  }, 360000)

  it('fences missing Survivor Guillotine setup, then recovers balanced tribes exactly once', async () => {
    const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake', 22)
    const { defaultSGConfig } = await import('@/lib/survivor-guillotine/config')
    const where = { sessionId: session.id }
    await db.redraftSeason.create({ data: { leagueId, sport: 'NFL', season: 2026, status: 'setup', totalWeeks: 17, playoffStartWeek: 18 } })
    await db.league.update({ where: { id: leagueId }, data: { leagueVariant: 'survivor_guillotine' } })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
    await completeDraftSession(leagueId, session.id)
    expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({
      state: 'retry', step: 'specialty', readyAt: null,
    })
    await db.survivorGuillotineLeague.create({ data: { leagueId, config: {
      ...defaultSGConfig('NFL'), tribeFormation: 'random',
    } } })
    await db.draftFinalization.update({ where, data: { nextAttempt: new Date(0) } })
    await Promise.all([prepareLeague(leagueId, session.id), prepareLeague(leagueId, session.id)])
    expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ state: 'ready', attempt: 2 })
    const read = () => db.survivorGuillotineLeague.findUniqueOrThrow({ where: { leagueId } })
    const { tribes, revision } = await read()
    const members = tribes as { rosterId: string; tribeId: string }[]
    expect(members.map(m => m.rosterId).sort()).toEqual(seats.map(s => s.rosterId).sort())
    expect(members.filter(m => m.tribeId === 'tribe-0')).toHaveLength(11)
    expect(members.filter(m => m.tribeId === 'tribe-1')).toHaveLength(11)
    await completeDraftSession(leagueId, session.id)
    expect(await read()).toMatchObject({ tribes, revision })
    expect(await db.redraftRosterPlayer.count({ where: { roster: { leagueId }, droppedAt: null } })).toBe(22)
  }, 360000)

  it('initializes native Survivor once and preserves its tribes, chats and ready marker on replay', async () => {
    const { leagueId, session, seats } = await createBoard('NFL', 'QB', 'snake', 12)
    await db.league.update({ where: { id: leagueId }, data: { leagueVariant: 'survivor', survivorMode: true, platform: 'manual',
      settings: { survivorFoundationSettingsVersion: 1, tribeCount: 2, tribeAssignmentMode: 'random', idolsEnabled: false, commissionerParticipationMode: 'participating_player' },
    } })
    await db.survivorLeagueConfig.create({ data: { leagueId, tribeCount: 2, tribeSize: 6, idolCount: 0 } })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId, session.id)
    const where = { sessionId: session.id }
    expect(await db.draftFinalization.findUniqueOrThrow({ where })).toMatchObject({ state: 'ready' })
    const snapshot = async () => ({
      tribes: await db.survivorTribe.findMany({ where: { leagueId }, orderBy: { id: 'asc' }, select: { id: true } }),
      members: await db.survivorTribeMember.findMany({ where: { rosterId: { in: seats.map(s => s.rosterId) } },
        orderBy: { rosterId: 'asc' }, select: { tribeId: true, rosterId: true } }),
      channels: await db.survivorChatChannel.findMany({ where: { leagueId }, orderBy: { id: 'asc' }, select: { id: true } }),
      markers: await db.survivorAuditEntry.count({ where: { leagueId, relatedEntityId: session.id, action: 'draft_setup_ready' } }),
    })
    const before = await snapshot()
    expect(before.tribes).toHaveLength(2)
    expect(before.members.map(m => m.rosterId)).toEqual(seats.map(s => s.rosterId).sort())
    expect(before.channels.length).toBeGreaterThanOrEqual(2)
    expect(before.markers).toBe(1)
    await completeDraftSession(leagueId, session.id)
    expect(await snapshot()).toEqual(before)
  }, 360000)

  it('initializes a guillotine season once without scheduling head-to-head opponents',async()=>{
    const {leagueId,session}=await createBoard('NFL','QB','snake')
    await db.league.update({where:{id:leagueId},data:{leagueVariant:'guillotine',guillotineMode:true}})
    await db.guillotineLeagueConfig.create({data:{leagueId}})
    const {completeDraftSession}=await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId,session.id)
    await completeDraftSession(leagueId,session.id)
    const journal=await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})
    expect(journal).toMatchObject({state:'ready'})
    expect(await db.guillotineSeason.findMany({where:{leagueId}})).toMatchObject([{redraftSeasonId:journal.seasonId,totalTeamsStarted:2,currentTeamsActive:2}])
    expect(await db.redraftMatchup.count({where:{leagueId}})).toBe(0)
  },360000)

  it('resumes after Zombie activation without resetting the week or rerolling the Whisperer', async () => {
    const { leagueId, session } = await createBoard('NFL', 'QB', 'snake')
    const { userId } = await db.league.update({ where: { id: leagueId }, data: { leagueVariant: 'zombie' } })
    const zombie = await db.zombieLeague.create({ data: { leagueId, status: 'active', season: 2025, currentWeek: 4 } })
    const role = await db.whispererRecord.create({ data: {
      zombieLeagueId: zombie.id, userId, displayName: 'Manager', selectionMode: 'random',
      ambushesUsed: 1, ambushesRemaining: 2,
    } })
    const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { prepareLeague } = await import('@/lib/live-draft-engine/finalizationJob')
    await completeDraftSession(leagueId, session.id)
    const job = await db.draftFinalization.findUniqueOrThrow({ where: { sessionId: session.id } })
    expect(job).toMatchObject({ state: 'retry', issue: 'specialty', readyAt: null })
    await db.zombieLeague.update({ where: { leagueId }, data: { season: 2026 } })
    expect(await prepareLeague(leagueId, session.id, 'fixture')).toMatchObject({ state: 'ready', seasonId: job.seasonId })
    expect(await db.zombieLeague.findUniqueOrThrow({ where: { leagueId } })).toMatchObject({ currentWeek: 4, status: 'active' })
    expect(await db.whispererRecord.findUniqueOrThrow({ where: { zombieLeagueId: zombie.id } })).toEqual(role)
  }, 360000)

  it('blocks a salary-cap auction until contracts match prices and owners',async()=>{
    const {leagueId,session}=await createBoard('NFL','QB','auction')
    const config=await db.salaryCapLeagueConfig.create({data:{leagueId,startupDraftType:'auction'}})
    const {completeDraftSession}=await import('@/lib/live-draft-engine/DraftSessionService')
    const {prepareLeague}=await import('@/lib/live-draft-engine/finalizationJob')
    await completeDraftSession(leagueId,session.id)
    expect(await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})).toMatchObject({state:'blocked',issue:'contract'})
    await db.playerContract.createMany({data:session.picks.map(p=>({
      leagueId,configId:config.id,rosterId:p.rosterId,playerId:p.playerId!,salary:20,yearsTotal:2,yearSigned:2026,status:'active',source:'auction',
    }))})
    expect(await prepareLeague(leagueId,session.id,'fixture')).toMatchObject({state:'ready'})
    expect(await db.playerContract.count({where:{leagueId}})).toBe(2)
  },360000)

  it.each([['devy_pick','NCAA_DEVY_ACTIVE'],['c2c_college','COLLEGE_ACTIVE']] as const)('requires %s rights and keeps college players off the pro roster',async(assetType,state)=>{
    const {leagueId,session}=await createBoard('NFL','QB','snake')
    const pick=session.picks[0]
    if (!pick.playerId) throw new Error('College fixture requires a player ID')
    await db.draftPick.update({where:{id:pick.id},data:{assetType}})
    const {completeDraftSession}=await import('@/lib/live-draft-engine/DraftSessionService')
    const {prepareLeague}=await import('@/lib/live-draft-engine/finalizationJob')
    await completeDraftSession(leagueId,session.id)
    expect(await db.draftFinalization.findUniqueOrThrow({where:{sessionId:session.id}})).toMatchObject({state:'blocked',issue:'rights'})
    await db.devyRights.create({data:{leagueId,rosterId:pick.rosterId,devyPlayerId:pick.playerId,state}})
    expect(await prepareLeague(leagueId,session.id,'fixture')).toMatchObject({state:'ready'})
    expect(await db.redraftRosterPlayer.count({where:{roster:{leagueId},playerId:pick.playerId}})).toBe(0)
    expect(await db.devyRights.count({where:{leagueId}})).toBe(1)
  },360000)
  it('persists one inbox item per opted-in manager across a delivery retry', async () => {
    const {leagueId, session} = await createBoard('NFL','QB','snake')
    const managers = await db.leagueTeam.findMany({where:{leagueId},orderBy:{teamName:'asc'}})
    const enabled = managers[0].claimedByUserId!
    for (const manager of managers) {
      const userId = manager.claimedByUserId!
      const notificationPreferences = {
        globalEnabled: userId === enabled,
        categories: {draft_alerts:{enabled:true,inApp:true,email:false,sms:false,push:false}},
      }
      await db.userProfile.upsert({where:{userId},create:{userId,notificationPreferences},update:{notificationPreferences}})
    }
    const {completeDraftSession} = await import('@/lib/live-draft-engine/DraftSessionService')
    await completeDraftSession(leagueId,session.id)
    const [message] = announcements(leagueId)
    expect(message.userIds).toHaveLength(2)
    const {dispatchNotification} = await vi.importActual<typeof import('@/lib/notifications/NotificationDispatcher')>('@/lib/notifications/NotificationDispatcher')
    const local = {...message,skipChannels:{email:true,sms:true,push:true}}
    await dispatchNotification(local)
    await dispatchNotification(local)
    const inbox = await db.platformNotification.findMany({where:{leagueId,type:'draft_ended'}})
    expect(inbox).toMatchObject([{
      userId: enabled,sourceKey:'draft_ended:'+leagueId+':'+session.id+':'+enabled,
    }])
  },360000)
})
