// @vitest-environment node
import { afterAll, describe, it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { claimFinalization, enqueueFinalization, prepareLeague, retryGrades } from '@/lib/live-draft-engine/finalizationJob'

const url = process.env.DRAFT_TEST_URL
if (url && !/^postgresql:\/\/draft_test@127\.0\.0\.1:\d+\/draft_phase_one_test$/.test(url)) throw new Error('Only isolated local test database permitted')
const db = new PrismaClient({ datasourceUrl: url || 'postgresql://localhost:1/disabled' })
// The isolated schema contains draft and roster tables. League settings and specialty hooks are fixtures.
const services = vi.hoisted(() => ({ specialty: vi.fn(), lifecycle: vi.fn(async () => ({ applied: false, from: 'post_draft' })) }))
vi.mock('@/lib/prisma', () => ({ get prisma() {
  return new Proxy(db, { get(target, key) {
    if (key === 'league') return { findUniqueOrThrow: async () => ({ season: 2026 }) }
    if (key === 'salaryCapLeagueConfig') return { findUnique: async () => null }
    return Reflect.get(target, key)
  } })
} }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: services.lifecycle }))
vi.mock('@/lib/redraft/finalizeDraftToRedraftSeason', () => ({ emitSeasonActivated: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({ initializeSpecialty: services.specialty }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/league/league-draft-template-payload', () => ({
  getDraftEligiblePositionsFromPayload: () => new Set(['QB','PG','C','SS','WR','G','GK']),
  getLeagueDraftTemplatePayload: async () => ({ totalRosterSlots: 1, template: { slots: [{ starterCount: 1, allowedPositions: [] }] } }),
}))
vi.mock('@/lib/post-draft-manager-ranking', () => ({ computeAndPersistDraftRankings: async () => { throw new Error('offline') } }))
afterAll(() => db.$disconnect())

async function createTestLeague() {
  await db.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Local test' }, update: {} })
  const user = await db.appUser.create({ data: { username: 'test' + randomUUID().slice(0, 15), email: randomUUID() + '@example.invalid' } })
  const league = await db.league.create({ data: {
    userId: user.id, name: 'Local journal', platform: 'allfantasy', platformLeagueId: randomUUID(),
    sport: 'NBA', season: 2026, leagueType: 'redraft', settings: {},
  } })
  return league.id
}

async function fixture() {
  const leagueId = await createTestLeague()
  const { id: sessionId } = await db.draftSession.create({ data: { leagueId, status:'completed', rounds:1, teamCount:1,
    slotOrder:[{slot:1,rosterId:'missing'}] } })
  await db.$transaction(tx => enqueueFinalization(tx,leagueId,sessionId))
  return {leagueId,sessionId}
}

describe.skipIf(!url)('PostgreSQL finalization journal', () => {
  it('serializes worker and commissioner claims', async () => {
    const {leagueId,sessionId}=await fixture()
    const claims=await Promise.all(Array.from({length:8},(_,i)=>claimFinalization(leagueId,sessionId,i%2?'actor':undefined)))
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.find(Boolean)?.attempt).toBe(1)
  })
  it('rolls back enqueue on an interrupted transaction', async () => {
    const leagueId = await createTestLeague()
    const {id}=await db.draftSession.create({data:{leagueId}})
    await expect(db.$transaction(async tx=>{
      await enqueueFinalization(tx,leagueId,id)
      throw new Error('interrupted')
    })).rejects.toThrow('interrupted')
    expect(await db.draftFinalization.findUnique({where:{sessionId:id}})).toBeNull()
  })
  it('recovers a stale lease after reconnect and records the actor', async () => {
    const {leagueId,sessionId}=await fixture()
    await claimFinalization(leagueId,sessionId)
    await db.draftFinalization.update({where:{sessionId},data:{nextAttempt:new Date(0)}})
    await db.$disconnect()
    const job=await prepareLeague(leagueId,sessionId,'commissioner')
    expect(job).toMatchObject({attempt:2,state:'blocked',issue:'membership',readyAt:null})
    expect(job?.audit).toHaveLength(1)
    expect(await claimFinalization(leagueId,sessionId)).toBeNull()
  })
  it('rejects cross-league claims and superseded retries', async () => {
    const {leagueId,sessionId}=await fixture()
    expect(await claimFinalization('other',sessionId)).toBeNull()
    await db.draftSession.create({data:{leagueId,createdAt:new Date(Date.now()+10000)}})
    expect((await prepareLeague(leagueId,sessionId))?.state).toBe('superseded')
  })
  it('never replays ready work, even if grading fails', async () => {
    const {leagueId,sessionId}=await fixture()
    await db.draftFinalization.update({where:{sessionId},data:{readyAt:new Date(),state:'ready',step:'done'}})
    await Promise.all([retryGrades(leagueId,sessionId),retryGrades(leagueId,sessionId)])
    expect(await prepareLeague(leagueId,sessionId,'actor')).toMatchObject({state:'ready',attempt:0,gradeAttempts:1,gradedAt:null})
  })
})

describe.skipIf(!url)('PostgreSQL generic roster checkpoint', () => {
  it.each([['NFL','QB'],['NBA','PG'],['NHL','C'],['MLB','SS'],['NCAAF','WR'],['NCAAB','G'],['SOCCER','GK']])(
    'persists %s and fences a second write', async (sportType,position) => {
      const { finalizeRosterAssignments } = await import('@/lib/live-draft-engine/RosterAssignmentService')
      const leagueId = await createTestLeague()
      const { id: rosterId } = await db.roster.create({ data: { leagueId, platformUserId: randomUUID(), playerData: {} } })
      const { id } = await db.draftSession.create({ data: { leagueId, status:'completed', sportType,
        picks: { create: [{ rosterId, overall:1, slot:1, round:1, playerId:'p', playerName:'Fixture', position }] },
      } })
      await db.draftFinalization.create({data:{sessionId:id,leagueId,state:'processing',step:'rosters',attempt:1}})
      const run = () => finalizeRosterAssignments(leagueId,id,{attempt:1,seats:[rosterId]})
      const results=await Promise.allSettled([run(),run()])
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
      expect(await db.roster.findUnique({where:{id:rosterId}})).toMatchObject({playerData:{players:['p']}})
      expect(await db.draftFinalization.findUnique({where:{sessionId:id}})).toMatchObject({step:'season'})
    })
})

describe.skipIf(!url)('PostgreSQL season verification with fixture bootstrap', () => {
  it('recovers after specialty failure, verifies persisted ownership, then protects a later drop', async () => {
    const leagueId = await createTestLeague()
    const season=await db.redraftSeason.create({data:{leagueId,season:2026,sport:'NBA',status:'active',totalWeeks:10,playoffStartWeek:9}})
    const team=await db.redraftRoster.create({data:{leagueId,seasonId:season.id,ownerId:(await db.league.findUniqueOrThrow({ where: { id: leagueId } })).userId,ownerName:'Owner',faabBalance:27}})
    const roster=await db.roster.create({data:{leagueId,redraftRosterId:team.id,platformUserId:team.ownerId,playerData:{players:['p']}}})
    const session=await db.draftSession.create({data:{leagueId,status:'completed',rounds:1,teamCount:1,
      slotOrder:[{slot:1,rosterId:roster.id}],picks:{create:[{slot:1,round:1,overall:1,rosterId:roster.id,playerName:'Fixture',playerId:'p',position:'G'}]}}})
    const key={leagueId,sessionId:session.id}
    await db.draftFinalization.create({data:{...key,seasonId:season.id,step:'specialty'}})
    services.specialty.mockClear()
    services.specialty.mockRejectedValueOnce(new Error('interrupted'))
    expect(await prepareLeague(leagueId,session.id)).toMatchObject({state:'retry',readyAt:null})
    expect(await prepareLeague(leagueId,session.id,'actor')).toMatchObject({state:'blocked',issue:'assignment'})
    expect(services.lifecycle).not.toHaveBeenCalled()
    const assignment=await db.redraftRosterPlayer.create({data:{rosterId:team.id,playerName:'Fixture',playerId:'p',position:'G',sport:'NBA',slotType:'bench'}})
    await Promise.all([prepareLeague(leagueId,session.id,'actor'),prepareLeague(leagueId,session.id,'actor')])
    expect(services.specialty).toHaveBeenCalledTimes(2)
    expect(services.lifecycle).toHaveBeenCalledTimes(1)
    await db.redraftRosterPlayer.update({where:{id:assignment.id},data:{droppedAt:new Date()}})
    expect(await prepareLeague(leagueId,session.id,'actor')).toMatchObject({state:'ready',attempt:3})
    expect(await db.redraftRosterPlayer.count({where:{rosterId:team.id,droppedAt:null}})).toBe(0)
    expect((await db.redraftRoster.findUniqueOrThrow({where:{id:team.id}})).faabBalance).toBe(27)
  })
})
