import { toCanonicalImportPreviewJson } from '@/lib/league-import/canonicalImportNormalizer'
import { orchestrateImportPreview } from '@/lib/league-import/importOrchestrator'
import { buildImportedLeaguePreview } from '@/lib/league-import/ImportedLeaguePreviewBuilder'

type SleeperImportPreviewFailureCode =
  | 'LEAGUE_NOT_FOUND'
  | 'NORMALIZATION_FAILED'
  | 'CONNECTION_REQUIRED'
  | 'UNAUTHORIZED'
  | 'UNSUPPORTED_SPORT'

interface SleeperImportPreviewSuccess {
  success: true
  preview: ReturnType<typeof buildImportedLeaguePreview>
  canonical: ReturnType<typeof toCanonicalImportPreviewJson>
}

interface SleeperImportPreviewFailure {
  success: false
  error: string
  code: SleeperImportPreviewFailureCode
}

export async function getSleeperImportPreview(args: {
  sourceId: string
  userId?: string
}): Promise<SleeperImportPreviewSuccess | SleeperImportPreviewFailure> {
  if (!args.userId) {
    return { success: false, error: 'Unauthorized', code: 'UNAUTHORIZED' }
  }

  const out = await orchestrateImportPreview({
    provider: 'sleeper',
    sourceId: args.sourceId,
    userId: args.userId,
  })

  if (!out.ok) {
    return {
      success: false,
      error: out.error,
      code: (out.code as SleeperImportPreviewFailureCode) ?? 'NORMALIZATION_FAILED',
    }
  }

  // The quick feed intentionally omits older weeks. Only upgrade pending buckets when
  // this commissioner's existing connection still passes the stored season proofs.
  const normalized = out.normalized
  if (normalized?.league?.sport?.toUpperCase() === 'NFL' && normalized.previous_seasons?.length) {
    try {
      const { prisma } = await import('@/lib/prisma')
      const { readSleeperHistoryHealth } = await import('./historyHealth')
      const { readHistoryProof, weekMatches, rosterHistoryMatches, tradesMatch } = await import('./SleeperHistoryVerification')
      const existing = await prisma.league.findFirst({
        where: { userId: args.userId, platform: 'sleeper', platformLeagueId: args.sourceId, sport: 'NFL', season: Number(normalized.league.season) },
        select: { id: true, settings: true },
      })
      const health = readSleeperHistoryHealth(existing?.settings)
      if (existing && health.verified && health.coverage) {
        const rows = await readHistoryProof(existing.id)
        const seasons = new Map(normalized.previous_seasons.map(s => [s.source_league_id, Number(s.season)]))
        seasons.set(args.sourceId, Number(normalized.league.season))
        const chain = [...seasons].map(([id, year]) => rows.find(r => r.ext === id && r.season === year))
        const lineups = rows.reduce((n, r) => n + (r.players ?? 0), 0)
        const trades = rows.reduce((n, r) => n + (r.trades ?? 0), 0)
        if (chain.length === rows.length && chain.every(Boolean)) {
          const coverage = { ...normalized.coverage }
          const live = ['in_season', 'post_season'].includes(normalized.league.status ?? '')
          // A changing championship score does not change the archived roster. Keep
          // full week verification for past seasons and for season finalization.
          const rosterOk = lineups === health.coverage.verifiedLineups && chain.every(r =>
            r && !r.weeks?.issues?.length && (live && r.ext === args.sourceId
              ? rosterHistoryMatches(r, r.ext) : weekMatches(r, r.ext)))
          const tradesOk = trades === health.coverage.verifiedTradeIds &&
            chain.every(r => r && tradesMatch(r, r.ext) && r.proof?.unresolved === 0)
          if (rosterOk && coverage.historicalRosterSnapshots.pendingHistory) {
            coverage.historicalRosterSnapshots = { state: 'full', count: lineups, note: 'Saved Sleeper lineups verified.' }
          }
          if (tradesOk && coverage.tradeHistory.pendingHistory) {
            coverage.tradeHistory = { state: 'full', count: trades, note: 'Saved Sleeper trades verified.' }
          }
          return { success: true, preview: buildImportedLeaguePreview({ ...normalized, coverage }), canonical: out.canonicalPreview }
        }
      }
    } catch {
      // Leave partial coverage visible if verification is unavailable.
    }
  }

  return {
    success: true,
    preview: out.preview,
    canonical: out.canonicalPreview,
  }
}
