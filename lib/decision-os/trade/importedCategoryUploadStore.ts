import 'server-only'

import { prisma } from '@/lib/prisma'
import { uploadedCategorySchema, type UploadedCategory } from './importedCategoryUpload'

const key = (userId: string, leagueId: string) => `trade-category-upload:${userId}:${leagueId}`
const THIRTY_DAYS = 30 * 86_400_000

export async function readCategoryUpload(userId: string, league: { id: string; platform: string; platformLeagueId: string; season: number }, now = new Date()) {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: key(userId, league.id) },
    select: { data: true, expiresAt: true } })
  if (!row || row.expiresAt <= now) return null
  const entry = row.data as { sourceLeagueId?: unknown; snapshot?: unknown } | null
  if (entry?.sourceLeagueId !== league.platformLeagueId) return null
  const parsed = uploadedCategorySchema.safeParse(entry.snapshot)
  if (!parsed.success) return null
  const record = parsed.data
  return record.leagueId === league.id && record.platform === league.platform && record.season === league.season ? record : null
}

export async function saveCategoryUpload(userId: string, sourceLeagueId: string, snapshot: UploadedCategory) {
  const cacheKey = key(userId, snapshot.leagueId)
  const expiresAt = new Date(Date.parse(snapshot.asOf) + THIRTY_DAYS)
  const data = { sourceLeagueId, snapshot }
  await prisma.sportsDataCache.upsert({ where: { cacheKey },
    create: { cacheKey, data, expiresAt }, update: { data, expiresAt } })
}

export async function removeCategoryUpload(userId: string, leagueId: string) {
  await prisma.sportsDataCache.deleteMany({ where: { cacheKey: key(userId, leagueId) } })
}
