import { weeklyInputs, nflFeeds } from './feeds'
import { prisma } from '@/lib/prisma'
import type { CanonicalImportBundle, NormalizedImportResult } from '@/lib/league-import/types'
import { queueUnmatchedPlayerIds } from '@/lib/player-identity/playerIdReviewQueue'
import { resolvePlayers } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'
import { InMemoryResolutionCache } from '@/lib/shared-services/player-identity/ResolutionCache'
import { importedPlayerIds, importSnapshot, replayImport, type ImportSnapshot } from './importSnapshot'

export async function captureImport(leagueId: string, data: NormalizedImportResult, bundle: CanonicalImportBundle) {
  const provider = data.source.source_provider
  const sport = data.league.sport.toUpperCase()
  const ids = importedPlayerIds(data)
  // Avoid carrying prior cached resolutions across a registry correction.
  const matches = await resolvePlayers(ids.map(sourceId => {
    const hint = data.player_map?.[sourceId]
    return { provider, sourceId, sport, nameHint: hint?.name, positionHint: hint?.position, teamHint: hint?.team }
  }), { cache: new InMemoryResolutionCache() }).catch(() => [])
  const { current_week: week, season } = data.league
  const verifiedIds = [...new Set(matches.flatMap(m => m.confidence === 'direct' &&
    !m.player?.canonicalPlayerId.startsWith('sportsplayer:') && m.player?.providerIds.sleeper
    ? [m.player.providerIds.sleeper] : []))]
  const asOf = new Date()
  const projections = sport === 'NFL' && season && week && week > 0 && week <= 18 &&
    verifiedIds.length && verifiedIds.length <= 600
    ? await weeklyInputs(nflFeeds(), { sport, season, week, asOf }, verifiedIds).catch(() => null)
    : null
  const snapshot = importSnapshot(leagueId, data, bundle, matches, new Date(), projections)
  const missing = snapshot.players.filter(p => !p.canonicalId && p.evidence !== 'unchecked')
  if (missing.length) {
    await queueUnmatchedPlayerIds(provider, sport, missing.map(p => ({
      id: p.id, name: data.player_map?.[p.id]?.name ?? null,
    }))).catch(() => undefined)
  }
  return { ...bundle, dataSnapshot: snapshot }
}

/** Importer-private. Do not fall back to current settings or today's identity map. */
export async function loadImportAt(input: { userId: string; leagueId: string; season: number; asOf: Date }) {
  const { userId, leagueId, season, asOf } = input
  if (!userId || !leagueId || !Number.isInteger(season) || !Number.isFinite(asOf.getTime())) return null
  const row = await prisma.importRunAttempt.findFirst({
    where: { status: 'completed', completedAt: { lte: asOf },
      run: { userId, leagueId, season, league: { userId } } },
    orderBy: [{ completedAt: 'desc' }, { attemptNumber: 'desc' }, { id: 'desc' }],
    select: { completedAt: true, canonicalSummary: true },
  })
  const snapshot = (row?.canonicalSummary as { dataSnapshot?: ImportSnapshot } | null)?.dataSnapshot
  if (!snapshot || snapshot.leagueId !== leagueId || snapshot.rules?.season !== season || !row?.completedAt) return null
  const replay = replayImport(snapshot, row.completedAt, asOf)
  if (!replay) return null
  // The type picker runs after the provider import. Only apply a confirmation
  // that existed at the requested time. It can predate a later re-import.
  const [confirmation, patch] = await Promise.all([
    prisma.leagueAuditLog.findFirst({
      where: { leagueId, actionType: 'league_type_confirmed', createdAt: { lte: asOf },
        afterState: { path: ['season'], equals: season } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true, afterState: true },
    }),
    prisma.leagueAuditLog.findFirst({
      where: { leagueId, actionType: 'settings_patch', createdAt: { gt: row.completedAt, lte: asOf },
        afterState: { path: ['rules', 'season'], equals: season } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true, afterState: true },
    }),
  ])
  return { ...replay, confirmation, patch }
}
