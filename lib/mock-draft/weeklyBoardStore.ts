import 'server-only'

import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isSupportedSport, type SupportedSport } from '@/lib/sport-scope'
import { leagueAccentFor } from '@/lib/draft-room/leagueAccent'
import { isRookieDraftEligible } from '@/lib/draft-room/dynastyRookieRule'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { MockManagerHistory } from './historyProfile'
import { readMockNews } from './historyLoader'
import { buildSourceFingerprint } from './mock-draft-pool-cache'
import { mockBestBallPool, getRosterSlots } from './mockCpu'
import { readMockRosterDepth } from './mockRosterDepth'
import { arrayFromUnknown, numberFromUnknown, readLeagueMockPreview, recordFromUnknown, stringFromUnknown } from './readLeagueMockPreview'
import { compareMockWithCompletedDraft } from './weeklyBoardAccuracy'
import { compareWeeklyMockPicks, simulateWeeklyMock } from './simulateWeeklyMock'
import { loadSportAwareDraftPlayerPool } from './sport-player-pool'
import { weeklyMockBoardSchema, type WeeklyMockBoard, type WeeklyMockBoardState } from './weeklyBoardTypes'

const weekMs = 7 * 86_400_000
const keyFor = (leagueId: string) => 'mock-history-boards:v1:' + leagueId
const previewSchema = z.object({
  leagueId: z.string(),
  leagueConcept: z.string().nullable().optional(),
  season: z.number().int().nullable().optional(),
  sport: z.custom<SupportedSport>((value) => typeof value === 'string' && value === value.toUpperCase() && isSupportedSport(value)),
  scoring: z.string(),
  rounds: z.number().int().min(1).max(35),
  teamCount: z.number().int().min(2).max(64),
  isDynasty: z.boolean(),
  superflex: z.boolean(),
  draftType: z.enum(['snake', 'linear']),
  draftMode: z.string().nullable().optional(),
  draftSessionId: z.string().optional(),
  playerPool: z.string().nullable().optional(),
  hasExplicitDraftOrder: z.boolean(),
  reversalRound: z.number().int().nullable().optional(),
  rosterSlots: z.array(z.string()).max(100).optional(),
  managers: z.array(z.object({
    slot: z.number().int(), managerId: z.string(), managerName: z.string(), rosterId: z.number(), isOrphan: z.boolean(),
  })).max(64),
  keeperReservations: z.array(z.object({
    round: z.number(), slot: z.number(), teamSlot: z.number(), playerId: z.string().nullable(),
    playerName: z.string(), position: z.string(), team: z.string().nullable(),
  })).optional(),
  pickTransfers: z.array(z.object({ round: z.number(), slot: z.number(), ownerSlot: z.number() })).optional(),
})

const archiveSchema = z.object({
  status: z.enum(['waiting', 'ready', 'rankings_unavailable', 'unsupported']),
  boards: z.array(weeklyMockBoardSchema).max(4),
})

export async function readWeeklyMockBoards(leagueId: string, includeResults = false): Promise<WeeklyMockBoardState> {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: keyFor(leagueId) }, select: { data: true } })
  const parsed = archiveSchema.safeParse(row?.data)
  if (!parsed.success) return { status: 'waiting', boards: [] }
  if (!includeResults) return parsed.data
  const { boards, status } = parsed.data
  const draftIds = [...new Set(boards.flatMap((board) => board.draftSessionId ? [board.draftSessionId] : []))]
  const completed = draftIds.length ? await prisma.draftSession.findMany({
    where: { id: { in: draftIds }, leagueId, status: 'completed', startedAt: { not: null } },
    select: { id: true, startedAt: true,
      picks: { select: { overall: true, playerId: true, playerName: true, position: true, assetType: true }, take: 600 } },
  }).catch(() => []) : []
  const byDraft = new Map(completed.map((draft) => [draft.id, draft]))
  const resultsBySavedDate = Object.fromEntries(boards.flatMap((board) => {
    const draft = board.draftSessionId ? byDraft.get(board.draftSessionId) : undefined
    const result = draft ? compareMockWithCompletedDraft(board, draft) : null
    return result ? [[board.savedAt, result] as const] : []
  }))
  return { status, boards, resultsBySavedDate }
}

export function storeWeeklyMockBoards(tx: Prisma.TransactionClient, leagueId: string, archive: WeeklyMockBoardState, now: Date) {
  const cacheKey = keyFor(leagueId)
  const expiresAt = new Date(now.getTime() + 52 * weekMs)
  return tx.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data: archive, expiresAt }, update: { data: archive, expiresAt } })
}

type Setup = z.infer<typeof previewSchema>

function parsePracticePool(payload: unknown, rookies: boolean) {
  return arrayFromUnknown(recordFromUnknown(payload)?.entries).flatMap((raw) => {
    const entry = recordFromUnknown(raw)
    const id = stringFromUnknown(entry?.playerId) ?? stringFromUnknown(entry?.sleeperId)
    const name = stringFromUnknown(entry?.name)
    const position = stringFromUnknown(entry?.position)?.toUpperCase()
    if (!entry || !id || !name || !position || (rookies && entry.isRookie !== true)) return []
    return [{
      id, name, position, team: stringFromUnknown(entry.team) ?? '', adp: numberFromUnknown(entry.adp),
      projectedPts: numberFromUnknown(entry.value) ?? 0, ownership: numberFromUnknown(entry.timesDrafted) ?? 95, isRookie: entry.isRookie === true,
    }]
  })
}

async function readBoardPlayers(setup: Setup, season: number, pool: WeeklyMockBoard['pool'], bestBall: boolean, now: Date) {
  const limit = Math.min(600, Math.max(100, setup.teamCount * setup.rounds + 35))
  const practicePoolSeason = String(season)
  const base = {
    sport: setup.sport, type: setup.isDynasty ? 'dynasty' : 'redraft', pool, draftType: setup.draftType,
    scoring: setup.scoring, teamCount: setup.teamCount, bestBall,
  }
  const scopes = [buildSourceFingerprint({ ...base, season: practicePoolSeason })]
  if (season === now.getUTCFullYear()) scopes.push(buildSourceFingerprint(base))
  const cache = await prisma.draftPoolCache.findFirst({
    where: { leagueId: 'mock:' + setup.leagueId, sourceFingerprint: { in: scopes }, syncedAt: { gte: new Date(now.getTime() - weekMs) } },
    orderBy: [{ syncedAt: 'desc' }, { cacheKey: 'asc' }],
    select: { payload: true },
  })
  const cached = parsePracticePool(cache?.payload, pool === 'rookie')
  if (cached.length >= setup.teamCount * setup.rounds - (setup.keeperReservations?.length ?? 0)) {
    return { players: cached, rankingSource: 'practice_pool' as const }
  }

  const stored = await loadSportAwareDraftPlayerPool({
    sport: setup.sport, leagueId: setup.leagueId, limit, format: setup.isDynasty ? 'dynasty' : 'redraft', rookiesOnly: pool === 'rookie',
  })
  const players = stored.flatMap((p) => {
    if (!p.playerId || (pool === 'vet' && p.yearsExp === 0)) return []
    return [{
      id: p.playerId, name: p.name, position: p.position.toUpperCase(), team: p.team ?? '', adp: p.adp ?? null,
      projectedPts: 0, ownership: 95, isRookie: isRookieDraftEligible(p, setup.sport),
    }]
  })
  return { players, rankingSource: 'stored_pool' as const }
}

export async function buildWeeklyMockBoard(input: {
  leagueId: string; userId: string; now: Date; profiles: Record<string, MockManagerHistory>;
}): Promise<{ board?: WeeklyMockBoard; archive: WeeklyMockBoardState }> {
  const { leagueId, userId, now, profiles } = input
  const [previous, league, response] = await Promise.all([
    readWeeklyMockBoards(leagueId),
    prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, season: true } }),
    readLeagueMockPreview(userId, new URLSearchParams({ leagueId })),
  ])
  const parsed = previewSchema.safeParse(recordFromUnknown(await response.json())?.league)
  if (!response.ok || !parsed.success || !league || parsed.data.leagueId !== leagueId) {
    return { archive: { ...previous, status: 'unsupported' } }
  }

  const setup = parsed.data
  const concept = leagueAccentFor(setup.leagueConcept ?? null, { isDynasty: setup.isDynasty }).concept
  if (!['redraft', 'keeper', 'dynasty', 'best_ball'].includes(concept)) {
    return { archive: { ...previous, status: 'unsupported' } }
  }
  const mode = setup.isDynasty ? 'dynasty' : concept === 'keeper' ? 'keeper' : 'redraft'
  const pool = mode === 'dynasty'
    ? (setup.draftMode === 'startup' ? 'combined' : setup.playerPool === 'veterans_only' ? 'vet' : 'rookie')
    : 'vet'
  const season = setup.season ?? league.season
  const bestBall = concept === 'best_ball'
  const rounds = pool === 'rookie' && !setup.hasExplicitDraftOrder ? Math.min(setup.rounds, 4) : setup.rounds
  const settings = { ...setup, rounds, bestBall }
  const [rankings, news, positions] = await Promise.all([
    readBoardPlayers(settings, season, pool, bestBall, now),
    readMockNews(setup.sport, now).catch(() => []),
    pool === 'rookie' ? readMockRosterDepth(leagueId, setup.sport, league.platform).catch(() => undefined) : undefined,
  ])
  const result = simulateWeeklyMock({
    seed: leagueId + ':' + season + ':' + mode, mode, official: setup.hasExplicitDraftOrder, settings,
    managers: setup.managers, players: bestBall ? mockBestBallPool(rankings.players, getRosterSlots(settings)) : rankings.players,
    reservations: setup.keeperReservations ?? [], transfers: setup.pickTransfers ?? [], profiles, news,
    ...(positions ? { dynastyRosterDepth: { keyedBy: isNativePlatform(league.platform) ? 'manager' : 'team', positions } } : {}),
  })
  if (!result) return { archive: { ...previous, status: 'rankings_unavailable' } }

  const last = previous.boards[0]
  const changeCount = last ? compareWeeklyMockPicks(last.picks, result.picks).length : null
  const version = createHash('sha256').update(JSON.stringify([season, setup.draftType, mode, pool, result])).digest('hex')
  const board = weeklyMockBoardSchema.parse({
    savedAt: now.toISOString(), version, season, mode, pool, rounds, changeCount, draftType: setup.draftType,
    ...(setup.draftSessionId && isNativePlatform(league.platform) ? { draftSessionId: setup.draftSessionId } : {}),
    order: setup.hasExplicitDraftOrder ? 'official' : 'projected', rankingSource: rankings.rankingSource, ...result,
  })
  return { board, archive: { status: 'ready', boards: [board, ...previous.boards].slice(0, 4) } }
}
