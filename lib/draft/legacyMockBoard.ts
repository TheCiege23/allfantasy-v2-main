import type { DraftPlayerRow } from '@/app/draft/types'
import { loadSleeperAdpBoard } from '@/lib/draft/sleeperDraftBoard'
import { toImageUrl } from '@/lib/media/imageUrl'
import { isRookiesOnlyMockPool } from '@/lib/mock-draft-engine/mockPoolType'
import { prisma } from '@/lib/prisma'
import { normalizeToSupportedSport } from '@/lib/sport-scope'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function playerFromMockPool(value: unknown): DraftPlayerRow[] {
  const row = record(value)
  const id = text(row.playerId)
  const name = text(row.name)
  if (!id || !name) return []
  const stats = record(record(row.display).stats)
  return [{
    id,
    name,
    position: text(row.position),
    team: text(row.team),
    imageUrl: toImageUrl(row.headshotUrl),
    teamLogoUrl: toImageUrl(row.teamLogoUrl),
    status: text(row.injuryStatus) || null,
    adp: finiteNumber(row.adp),
    proj: null,
    bye: finiteNumber(row.byeWeek),
    keyStat: '',
    isRookie: row.isRookie === true,
    statSeason: text(row.statSeason) || null,
    nflDraftProjectionSplits: (row.nflDraftProjectionSplits ?? null) as DraftPlayerRow['nflDraftProjectionSplits'],
    display: { stats },
  }]
}

export async function getLegacyMockRoom(draftId: string) {
  return prisma.mockDraftRoom.findUnique({
    where: { id: draftId },
    select: { sport: true, playerPool: true, scoringType: true, numTeams: true },
  })
}

type LegacyMockRoom = NonNullable<Awaited<ReturnType<typeof getLegacyMockRoom>>>

export async function loadLegacyMockBoard(
  room: LegacyMockRoom,
  { take, rookiesOnly = false, includeDetails = true }: { take: number; rookiesOnly?: boolean; includeDetails?: boolean },
): Promise<{ sport: string; players: DraftPlayerRow[] }> {
  const sport = normalizeToSupportedSport(room.sport)
  const rookie = rookiesOnly || isRookiesOnlyMockPool(room.playerPool)
  const consensus = sport === 'NFL' && !rookie
    ? await loadSleeperAdpBoard({ sport, take }).catch(() => null)
    : null
  const enriched = includeDetails || !consensus
    ? await import('@/lib/mock-draft/mock-draft-pool-cache').then(({ getCachedMockDraftPool }) => getCachedMockDraftPool({
        sport,
        type: rookie ? 'dynasty' : 'redraft',
        pool: rookie ? 'rookie' : 'all',
        limit: take,
        scoring: room.scoringType,
        teamCount: room.numTeams,
      })).then(({ payload }) => payload.entries.flatMap(playerFromMockPool)).catch(() => [])
    : []

  if (!consensus?.length) {
    return { sport, players: rookie ? enriched.filter((player) => player.isRookie) : enriched }
  }

  // Keep NFL's existing Sleeper IDs and consensus order. Read the cached player row
  // only to fill out the matching athlete's image, crest, and actual season line.
  const byId = new Map(enriched.map((player) => [player.id, player]))
  return {
    sport,
    players: consensus.map((player) => {
      const detail = byId.get(player.id)
      return {
        ...detail,
        ...player,
        imageUrl: player.imageUrl ?? detail?.imageUrl ?? null,
        proj: null,
        bye: detail?.bye ?? null,
        keyStat: '',
      }
    }),
  }
}
