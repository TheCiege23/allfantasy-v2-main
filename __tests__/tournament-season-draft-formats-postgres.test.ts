// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { getAuctionStateFromSession, getBudgetsFromSession, nominatePlayer, placeBid, resolveAuctionWin } from '@/lib/live-draft-engine/auction/AuctionEngine'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import { buildSeasonBlueprint, defaultKbiSeasonBlueprint } from '@/lib/tournament/seasonBlueprint'
import { saveSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { seasonContractHash } from '@/lib/tournament/seasonCalendarVerification'
import { controlSeasonDraft } from '@/lib/tournament/seasonDraftControls'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { assessSeasonDraftCompletion } from '@/lib/tournament/seasonDraftReview'
import { provisionNextSeasonLeague } from '@/lib/tournament/seasonNativeProvisioning'
import { freezeSeasonOpeningField, joinSeasonTournament, openSeasonRegistration } from '@/lib/tournament/seasonRegistration'
import { provisionSeasonStage } from '@/lib/tournament/seasonRounds'
import { defaultSeasonRules } from '@/lib/tournament/seasonRules'
import { runSeasonTournament } from '@/lib/tournament/seasonTournamentAutomation'
import { POST as postPick } from '@/app/api/leagues/[leagueId]/draft/pick/route'

const auth = vi.hoisted(() => ({ userId: '' }))
// Direct route calls have no Next request scope. Drain deferred work after each response.
const deferred = vi.hoisted(() => [] as Array<() => Promise<void>>)
vi.mock('next/server', async original => ({
  ...await original<typeof import('next/server')>(),
  after: (work: () => Promise<void>) => { deferred.push(work) },
}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: auth.userId } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
const draftIntel = vi.hoisted(() => ({ publish: vi.fn(async () => []) }))
vi.mock('@/lib/draft-intelligence', () => ({
  publishDraftIntelForUpcomingManagers: draftIntel.publish,
  sendDraftIntelDm: vi.fn(),
}))
vi.mock('@/lib/draft-notifications', () => ({
  notifyOnTheClockAfterPick: vi.fn(async () => {}),
  notifyDraftLifecycle: vi.fn(async () => {}),
  notifyDraftIntelPickConfirmation: vi.fn(async () => {}),
  notifyDraftIntelOnClockUrgent: vi.fn(async () => {}),
  notifyDraftIntelPlayerTaken: vi.fn(async () => {}),
  notifyDraftIntelQueueReady: vi.fn(async () => {}),
  notifyDraftIntelTierBreak: vi.fn(async () => {}),
}))

const localUrl = 'postgresql://af_tournament_rehearsal@127.0.0.1:54936/tournament_rehearsal?schema=public'
const tenantId = 'tournament-rehearsal'
const hour = 3_600_000
const types = ['auction', 'offline', 'auto'] as const
type Mode = typeof types[number]
const positions = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'DST', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR']
const rehearsal = process.env.TOURNAMENT_LOCAL_DRAFT_FORMATS === '1' ? describe : describe.skip
const keepFixturePool = async () => ({ ready: true, refreshed: false, players: 252, blockers: [] })

function fixturePlan(mode: Mode) {
  const config = defaultKbiSeasonBlueprint(36, 'NFL')
  const origin = Date.now() + 21 * 24 * hour
  const at = (hours: number) => new Date(origin + hours * hour).toISOString()
  const rules = defaultSeasonRules('NFL', config.scoring)
  rules.calendar = {
    timezone: 'America/New_York', seasonLabel: 'Synthetic draft formats',
    sourceUrl: 'https://example.invalid/draft-formats', scheduleReviewed: true,
    regularSeasonStartsAt: at(0), regularSeasonEndsAt: at(config.finalWeek * 168),
    periods: Array.from({ length: config.finalWeek }, (_, index) => ({
      number: index + 1, startsAt: at(index * 168), endsAt: at(index * 168 + 120), finalizesAt: at(index * 168 + 144),
    })),
    drafts: [
      { stage: 1, startsAt: at(-72), completeBy: at(-36) },
      { stage: 2, startsAt: at(config.firstCutWeek * 168 + 12), completeBy: at(config.firstCutWeek * 168 + 36) },
      { stage: 3, startsAt: at(config.secondCutWeek * 168 + 12), completeBy: at(config.secondCutWeek * 168 + 36) },
    ],
    draftOverrides: [],
  }
  return buildSeasonBlueprint({ ...config, name: 'Draft format rehearsal ' + mode, draftType: mode, rules })
}

async function prepareRoom(mode: Mode) {
  const run = randomUUID().slice(0, 8)
  const owner = 'draft-' + run + '-owner'
  const entrants = Array.from({ length: 36 }, (_, index) => 'draft-' + run + '-' + (index + 1))
  await prisma.tenant.upsert({
    where: { id: tenantId }, update: {}, create: { id: tenantId, slug: tenantId, name: 'Synthetic Tournament Rehearsal' },
  })
  await prisma.appUser.createMany({
    data: [owner, ...entrants].map(id => ({ id, email: id + '@example.invalid', username: id, displayName: id })),
  })
  const plan = fixturePlan(mode)
  const tournamentId = await saveSeasonBlueprint(owner, plan.config)
  const window = plan.config.rules!.calendar.drafts[0]!
  const now = new Date(window.startsAt)
  const hash = seasonContractHash({ config: plan.config, source: 'synthetic-draft-formats' })
  const publication = await prisma.$transaction(async tx => {
    await tx.tournamentShell.update({ where: { id: tournamentId }, data: { status: 'rules_published' } })
    return tx.tournamentAuditLog.create({ data: {
      tournamentId, action: 'season_rules_published', actorType: 'commissioner', actorId: owner,
      targetType: 'tournament', targetId: tournamentId,
      data: { version: 1, config: plan.config, hash, sourceRevision: 'synthetic-draft-formats',
        calendar: { digest: 'synthetic-draft-formats', checkedAt: new Date().toISOString(), regularGames: 0,
          pendingGames: 0, excludedGames: [] } },
    } })
  })
  const invite = await openSeasonRegistration(owner, tournamentId, publication.id, new Date(Date.now() + 24 * hour).toISOString(), 0)
  const token = new URL(invite.invitePath, 'https://example.invalid').searchParams.get('invite')!
  for (const userId of entrants) {
    expect((await joinSeasonTournament(userId, tournamentId, token, publication.id, hash)).status).toBe('registered')
  }
  const { freezeId } = await freezeSeasonOpeningField(owner, tournamentId, publication.id)
  for (let index = 0; index < 3; index++) {
    expect((await provisionNextSeasonLeague(owner, tournamentId, freezeId)).created).toBe(true)
  }
  const field = (await provisionSeasonStage(tournamentId, 1, now))!
  expect(field.manifest.config.draftType).toBe(mode)
  expect(field.manifest.leagues.map(room => room.slots)).toEqual([12, 12, 12])
  const pool = field.manifest.leagues[0]!
  const binding = await prisma.tournamentLeague.findFirstOrThrow({ where: { tournamentId, slug: pool.key } })
  const leagueId = binding.leagueId!
  const draftId = binding.draftSessionId!
  const getSession = () => prisma.draftSession.findUniqueOrThrow({ where: { id: draftId } })
  const slots = (await getSession()).slotOrder as { slot: number; rosterId: string }[]
  const boardPlayers = positions.flatMap((position, round) => slots.map(({ slot }) => ({
    playerId: run + '-' + round + '-' + slot, playerName: 'Fixture ' + position + ' ' + round + ' ' + slot, position, team: 'BUF',
  })))
  const reservePlayers = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'].flatMap(position =>
    slots.map(({ slot }) => ({
      playerId: run + '-reserve-' + position + '-' + slot, playerName: 'Reserve ' + position + ' ' + slot, position, team: 'BUF',
    })))
  await prisma.$transaction(async tx => {
    await tx.tournamentAuditLog.create({ data: { tournamentId, actorType: 'system', action: 'season_draft_pool_checked',
      targetType: 'league', targetId: leagueId,
      data: { version: 1, manifestHash: field.manifest.manifestHash, ready: true, expiresAt: window.completeBy,
        players: [...boardPlayers, ...reservePlayers].map((player, index) => ({ ...player, rank: index + 1 })),
        source: 'synthetic-draft-formats' },
    } })
    await tx.tournamentAuditLog.create({ data: { tournamentId, actorType: 'system', action: 'season_opening_draft_released',
      targetType: 'league', targetId: leagueId, data: { version: 1, manifestHash: field.manifest.manifestHash,
        freezeId: field.id, publicationId: field.manifest.publicationId, draftId, key: pool.key, leagueId, seasonLaunchReady: false },
    } })
    await tx.league.update({ where: { id: leagueId }, data: { lifecycleState: 'pre_draft' } })
    await tx.tournamentLeague.update({ where: { leagueId }, data: { status: 'season_draft_ready' } })
    await tx.draftSession.update({ where: { id: draftId }, data: { status: 'pre_draft' } })
  })
  return { tournamentId, leagueId, owner, firstManager: pool.members[0]!.userId, getSession, slots, boardPlayers, now }
}

type Room = Awaited<ReturnType<typeof prepareRoom>>

async function enterOfflinePicks(room: Room) {
  const { leagueId, owner, firstManager, slots, boardPlayers, getSession } = room
  const firstPlayer = boardPlayers[0]!
  const postFirst = async (id: string) => {
    auth.userId = id
    const response = await postPick(new NextRequest('https://example.invalid/api/leagues/' + leagueId + '/draft/pick', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...firstPlayer, rosterId: slots[1]!.rosterId, source: 'commissioner', expectedOverall: 1 }),
    }), { params: Promise.resolve({ leagueId }) })
    for (const work of deferred.splice(0)) await work()
    return { status: response.status, body: await response.json() }
  }
  expect((await postFirst(firstManager)).status).toBe(403)
  expect(await controlSeasonDraft(leagueId, 'pause', owner, keepFixturePool)).toBe(true)
  expect(await submitPick({ ...firstPlayer, leagueId, rosterId: slots[0]!.rosterId, source: 'commissioner',
    madeByUserId: owner, commissionerOverride: true, expectedOverall: 1 })).toMatchObject({ success: false })
  expect(await controlSeasonDraft(leagueId, 'resume', owner, keepFixturePool)).toBe(true)
  expect(await getSession()).toMatchObject({ timerEndAt: null })
  const first = await postFirst(owner)
  expect(first.status, JSON.stringify(first.body)).toBe(200)
  expect(draftIntel.publish).not.toHaveBeenCalled()
  expect(await prisma.draftPick.findFirst({ where: { sessionId: (await getSession()).id, overall: 1 } }))
    .toMatchObject({ rosterId: slots[0]!.rosterId, playerId: firstPlayer.playerId })
  for (let index = 1; index < boardPlayers.length; index++) {
    const round = Math.floor(index / slots.length)
    const position = index % slots.length
    const slot = round % 2 === 0 ? position : slots.length - 1 - position
    expect(await submitPick({ ...boardPlayers[index]!, leagueId, rosterId: slots[slot]!.rosterId, source: 'commissioner',
      madeByUserId: owner, commissionerOverride: true, expectedOverall: index + 1 })).toMatchObject({ success: true })
  }
}

async function settleAuction(room: Room) {
  const { leagueId, slots, boardPlayers, getSession } = room
  for (let index = 0; index < boardPlayers.length; index++) {
    const session = await getSession()
    const state = getAuctionStateFromSession(session)!
    const nominator = (state.nominationOrder ?? slots)[state.nominationOrderIndex]!.rosterId
    const player = boardPlayers[index]!
    expect(await nominatePlayer(leagueId, player, nominator)).toMatchObject({ success: true })
    const order = state.nominationOrder ?? slots
    const winner = index === 0 ? order[1]!.rosterId : index === 1 ? order[0]!.rosterId : nominator
    if (index === 0) {
      expect(await placeBid(leagueId, winner, 100_000)).toMatchObject({ success: false })
      expect(await resolveAuctionWin(leagueId, { now: new Date() })).toMatchObject({ success: false })
    }
    expect(await placeBid(leagueId, winner, index < 2 ? 2 : 1)).toMatchObject({ success: true })
    const deadline = getAuctionStateFromSession(await getSession())!.bidTimerEndAt!
    const settlesAt = new Date(Date.parse(deadline) + 100)
    vi.setSystemTime(settlesAt)
    expect(await resolveAuctionWin(leagueId, { now: settlesAt })).toMatchObject({ success: true, sold: true, winnerRosterId: winner })
  }
  const session = await getSession()
  expect(Object.values(getBudgetsFromSession(session)).reduce((total, value) => total + value, 0))
    .toBe(slots.length * session.auctionBudgetPerTeam! - boardPlayers.length - 2)
}

rehearsal('tournament draft formats on disposable Postgres', () => {
  it.each(types)('runs a complete 12-manager %s draft and hands every pick to its scoring roster', async mode => {
    for (const key of ['DATABASE_URL', 'DIRECT_URL', 'COMMISH_APP_URL']) {
      const url = new URL(process.env[key] ?? 'postgresql://unconfigured')
      url.searchParams.delete('connection_limit')
      url.searchParams.delete('pool_timeout')
      expect(url.href === localUrl, key + ' must target the disposable rehearsal database').toBe(true)
    }
    expect(process.env.COMMISH_TENANT_ID).toBe(tenantId)
    const [identity] = await prisma.$queryRaw<{ database: string; port: number }[]>`SELECT current_database() AS database, inet_server_port() AS port`
    expect(identity).toEqual({ database: 'tournament_rehearsal', port: 54936 })
    const room = await prepareRoom(mode)
    const { tournamentId, leagueId, now, getSession, slots, boardPlayers, firstManager } = room
    const tick = () => runSeasonTournament(tournamentId, new Date(), { refreshDraft: keepFixturePool })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    try {
      await tick()
      const session = await getSession()
      expect(session.status).toBe('in_progress')
      if (mode === 'auction') {
        expect(session.timerEndAt).toBeInstanceOf(Date)
        await settleAuction(room)
      } else {
        expect(session.timerEndAt).toBeNull()
        if (mode === 'offline') {
          await enterOfflinePicks(room)
        } else {
          await tick()
          const before = await prisma.draftPick.count({ where: { sessionId: session.id } })
          expect(before).toBeGreaterThan(0)
          expect(await submitPick({ ...boardPlayers.at(-1)!, leagueId, rosterId: slots[0]!.rosterId,
            source: 'auto', madeByUserId: firstManager, expectedOverall: before + 1 })).toMatchObject({ success: false })
          for (let pass = 0; pass < 20 && (await getSession()).status !== 'completed'; pass++) await tick()
        }
      }
      expect(await assessSeasonDraftCompletion(leagueId)).toMatchObject({ state: 'completed', filledPicks: boardPlayers.length })
      await tick()
      await tick()
      const picks = await prisma.draftPick.findMany({ where: { sessionId: session.id }, orderBy: { overall: 'asc' } })
      const rosters = await prisma.roster.findMany({ where: { leagueId } })
      const scoringRosters = await prisma.redraftRoster.findMany({
        where: { leagueId, seasonId: seasonScoringId(leagueId) }, include: { players: true },
      })
      expect(scoringRosters).toHaveLength(slots.length)
      for (const roster of rosters) {
        const scoring = scoringRosters.find(row => row.id === roster.redraftRosterId)!
        const drafted = picks.filter(pick => pick.rosterId === roster.id)
        expect(scoring.ownerId).toBe(roster.managerUserId ?? roster.platformUserId)
        expect(drafted).toHaveLength(positions.length)
        expect(scoring.players.map(player => player.playerId).sort()).toEqual(drafted.map(pick => pick.playerId).sort())
      }
      expect(await prisma.tournamentLeague.findUnique({ where: { leagueId } })).toMatchObject({ status: 'draft_ready' })
    } finally {
      vi.useRealTimers()
    }
  }, 360_000)
})
