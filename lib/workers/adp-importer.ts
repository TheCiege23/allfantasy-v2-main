import 'server-only'
import { ffcObservationDate, ffcObservationIsFresh } from '@/lib/adp/ffcObservation'

import { fetchAllFFCFormats } from '@/lib/adp-data'
import { confidenceForConsensus } from '@/lib/adp/consensusConfidence'
import { measureAdpClassCoverage, type AdpClassCoverage } from '@/lib/adp/adpClassCoverage'
import { loadNflMarketBoard, marketPlayerKey } from '@/lib/adp/nflMarketBoard'
import { isAiAdpConsumerEnabled } from '@/lib/ai-adp-engine/aiAdpConsumerFlag'
import { prisma } from '@/lib/prisma'
import { SUPPORTED_SPORTS, normalizeToSupportedSport } from '@/lib/sport-scope'
import { normalizePlayerName, normalizePosition, normalizeTeamAbbrev } from '@/lib/team-abbrev'

function currentSeason(): number {
  return new Date().getFullYear()
}

function currentWeekOfYear(): number {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1))
  const diffDays = Math.floor((now.getTime() - start.getTime()) / 86_400_000)
  return Math.max(1, Math.ceil((diffDays + start.getUTCDay() + 1) / 7))
}

function buildPlayerId(sport: string, name: string, position?: string | null, team?: string | null): string {
  const slug = normalizePlayerName(name).replace(/\s+/g, '-')
  return `${sport}:${slug}:${normalizePosition(position) ?? 'FLEX'}:${normalizeTeamAbbrev(team) ?? team ?? 'FA'}`
}

type AdpRow = {
  sport: string
  format: string
  scoring: string
  playerId: string
  playerName: string
  position: string
  team: string
  adp: number
  adpChange: number | null
  providerCount?: number | null
  adpSpread?: number | null
  confidenceScore?: number | null
  providerBreakdown?: Record<string, number>
  week: number
  season: number
  source: string
  createdAt?: Date
}

/*
 * `ffc` and `sleeper` are the two NFL sources, and both are live: FFC's mock drafts and the Sleeper
 * market board. FFC leads because it measures real drafts at a known league size. `fantrax` prices the
 * NBA, MLB and NHL. `nffc`, `espn`, `mfl` and `rolling_insights` are no longer written by this importer
 * and stay only so older rows still weigh something.
 */
const SOURCE_WEIGHTS: Record<string, number> = {
  ffc: 1.0,
  fantrax: 0.95,
  sleeper: 0.92,
  rolling_insights: 0.92,
  nffc: 0.9,
  espn: 0.9,
  mfl: 0.88,
  ai_adp: 0.85,
}

/** Exported for the weight-ordering test. */
export function sourceWeight(source: string): number {
  return SOURCE_WEIGHTS[source] ?? 0.8
}

function buildConsensusRows(input: {
  sport: string
  season: number
  week: number
  rows: AdpRow[]
  previousMap: Map<string, number>
}): AdpRow[] {
  const { sport, season, week, rows, previousMap } = input
  const grouped = new Map<string, AdpRow[]>()

  for (const row of rows) {
    if (row.source === 'consensus') continue
    const key = `${row.sport}:${row.format}:${row.scoring}:${row.playerId}`
    const bucket = grouped.get(key) ?? []
    bucket.push(row)
    grouped.set(key, bucket)
  }

  const consensusRows: AdpRow[] = []

  for (const bucket of grouped.values()) {
    if (!bucket.length) continue
    const weighted = bucket.map((row) => ({
      row,
      weight: sourceWeight(row.source),
    }))
    const weightSum = weighted.reduce((sum, item) => sum + item.weight, 0)
    if (weightSum <= 0) continue

    const consensusAdp = weighted.reduce((sum, item) => sum + item.row.adp * item.weight, 0) / weightSum
    const providerBreakdown = Object.fromEntries(bucket.map((row) => [row.source, Number(row.adp.toFixed(2))]))
    const providerCount = Object.keys(providerBreakdown).length
    /*
     * Spread is measured ACROSS PROVIDERS, not across rows. Two rows from the same source
     * are one opinion, and taking their range would manufacture a disagreement that no two
     * platforms actually had. Null when there is only one opinion to hold.
     */
    const providerValues = Object.values(providerBreakdown)
    const spread =
      providerValues.length >= 2 ? Math.max(...providerValues) - Math.min(...providerValues) : null

    const base = bucket[0]
    const key = `${sport}:${base.format}:${base.scoring}:${base.playerId}:consensus`
    const adpValue = Number(consensusAdp.toFixed(2))

    consensusRows.push({
      sport,
      format: base.format,
      scoring: base.scoring,
      playerId: base.playerId,
      playerName: base.playerName,
      position: base.position,
      team: base.team,
      adp: adpValue,
      adpChange: previousMap.has(key) ? Number((adpValue - Number(previousMap.get(key))).toFixed(2)) : null,
      providerCount,
      adpSpread: spread == null ? null : Number(spread.toFixed(2)),
      confidenceScore: confidenceForConsensus(providerCount, spread),
      providerBreakdown,
      week,
      season,
      source: 'consensus',
    })
  }

  return consensusRows
}

async function loadPreviousMap(sport: string): Promise<Map<string, number>> {
  const rows = await prisma.adpDataRecord.findMany({
    where: { sport },
    orderBy: [{ season: 'desc' }, { week: 'desc' }, { createdAt: 'desc' }],
    take: 4000,
  })

  const map = new Map<string, number>()
  for (const row of rows) {
    const key = `${row.sport}:${row.format}:${row.scoring}:${row.playerId}:${row.source}`
    if (!map.has(key)) map.set(key, row.adp)
  }
  return map
}

export type NflMarketBoardRunStats = { season: number; players: number; coverage: AdpClassCoverage }

export type FantraxNbaAdpRunStats =
  | { ok: true; priced: number; matched: number; ambiguous: number; unmatched: number; duplicates: number; unmatchedSample: string[] }
  | { ok: false; reason: string }

export async function runAdpImporter(options?: {
  sports?: string[]
  /**
   * Opt in to the provider fetches that are new since the DB-first rule — today, Fantrax NBA ADP.
   * Only the scheduled `/api/cron/adp-refresh` passes it. This importer is ALSO run from request
   * paths (the draft pool's "no ADP yet" fallback, `lib/data/adp.ts`), and those must not reach a
   * provider; left unset, they simply write nothing new for NBA.
   */
  allowProviderFetch?: boolean
}): Promise<{
  imported: number
  sports: string[]
  season: number
  week: number
  providerRowsRead: number
  providerRowsWritten: number
  consensusRowsAttempted: number
  consensusRowsWritten: number
  skippedRows: number
  providerRowsReadBySport: Record<string, number>
  providerRowsWrittenBySport: Record<string, number>
  consensusRowsAttemptedBySport: Record<string, number>
  consensusRowsBySport: Record<string, number>
  /** The NFL market board this run read. `null` when the NFL ran and no board was available. */
  nflMarketBoard?: NflMarketBoardRunStats | null
  ffcByFormat: Record<string, { rows: number; observedThrough: string | null; fresh: boolean; answered: boolean }>
  /** Null when the NBA Fantrax fetch did not run (sport not requested, or no `allowProviderFetch`). */
  fantraxNba: FantraxNbaAdpRunStats | null
  /** Every Fantrax ADP fetch that ran (NBA, MLB, NHL), keyed by sport. */
  fantraxBySport: Record<string, FantraxNbaAdpRunStats>
}> {
  const season = currentSeason()
  const week = currentWeekOfYear()
  const sports = Array.from(
    new Set((options?.sports?.length ? options.sports : SUPPORTED_SPORTS).map((sport) => normalizeToSupportedSport(sport)))
  )

  const ffcByFormat: Record<string, { rows: number; observedThrough: string | null; fresh: boolean; answered: boolean }> = {}
  let imported = 0
  let providerRowsRead = 0
  let providerRowsWritten = 0
  let consensusRowsAttempted = 0
  let consensusRowsWritten = 0
  const providerRowsReadBySport: Record<string, number> = {}
  const providerRowsWrittenBySport: Record<string, number> = {}
  const consensusRowsAttemptedBySport: Record<string, number> = {}
  const consensusRowsBySport: Record<string, number> = {}
  let nflMarketBoard: NflMarketBoardRunStats | null | undefined
  let fantraxNba: FantraxNbaAdpRunStats | null = null
  const fantraxBySport: Record<string, FantraxNbaAdpRunStats> = {}

  for (const sport of sports) {
    const previousMap = await loadPreviousMap(sport)
    const rows: AdpRow[] = []

    if (sport === 'NFL') {
      /*
       * Until 2026-12-27 this read `data/nfl-adp-multiplatform.csv` and wrote its columns as if Sleeper,
       * ESPN, MFL and Fantrax had just answered. It now reads the live Sleeper board we save. No board
       * means no `sleeper` rows and a failed heartbeat (app/api/cron/adp-refresh), never an old file.
       */
      const board = await loadNflMarketBoard({ refresh: options?.allowProviderFetch === true }).catch((err: unknown) => {
        console.error('[adp-importer] NFL market board not loaded:', err instanceof Error ? err.message : err)
        return null
      })
      nflMarketBoard = board && {
        season: board.season,
        players: board.players.length,
        coverage: measureAdpClassCoverage(board.listedNames),
      }
      const marketIds = new Map<string, string | null>()
      for (const player of board?.players ?? []) {
        const playerId = buildPlayerId(sport, player.name, player.position, player.team)
        const person = marketPlayerKey(player.name, normalizePosition(player.position))
        // Two players share this name and position: neither may lend his id to another feed's row.
        marketIds.set(person, marketIds.has(person) ? null : playerId)
        const candidates: Array<{ format: string; scoring: string; adp: number | null }> = [
          // The feed stops pricing standard near pick 300. Past that the half-PPR price keeps the order,
          // or a deep mock draft, which reads the standard board, would run out of players.
          { format: 'redraft', scoring: 'standard', adp: player.adp.standard ?? player.adp.halfPPR },
          { format: 'redraft', scoring: 'halfPPR', adp: player.adp.halfPPR },
          { format: 'redraft', scoring: 'ppr', adp: player.adp.ppr },
          { format: 'redraft', scoring: '2qb', adp: player.adp.twoQB },
          { format: 'dynasty', scoring: 'standard', adp: player.adp.dynastyPPR ?? player.adp.dynastyStandard },
          { format: 'dynasty', scoring: 'superflex', adp: player.adp.dynasty2QB },
        ]
        for (const { format, scoring, adp } of candidates) {
          if (adp === null) continue
          const key = `${sport}:${format}:${scoring}:${playerId}:sleeper`
          rows.push({
            sport,
            format,
            scoring,
            playerId,
            playerName: player.name,
            position: normalizePosition(player.position) ?? 'FLEX',
            team: normalizeTeamAbbrev(player.team) ?? player.team,
            adp,
            adpChange: previousMap.has(key) ? Number((adp - Number(previousMap.get(key))).toFixed(2)) : null,
            week,
            season,
            source: 'sleeper',
          })
        }
      }

      const ffc = await fetchAllFFCFormats(12).catch(() => ({} as Awaited<ReturnType<typeof fetchAllFFCFormats>>))
      const ffcFormats = [
        ['standard', 'redraft', 'standard'],
        ['ppr', 'redraft', 'ppr'],
        ['half-ppr', 'redraft', 'halfPPR'],
        ['2qb', 'redraft', '2qb'],
        ['dynasty', 'dynasty', 'standard'],
      ] as const

      for (const [ffcKey, format, scoring] of ffcFormats) {
        const payload = ffc[ffcKey]
        const observed = ffcObservationDate(payload?.meta)
        ffcByFormat[ffcKey] = { rows: payload?.players?.length ?? 0, observedThrough: observed?.toISOString() ?? null, fresh: ffcObservationIsFresh(payload?.meta), answered: payload?.meta != null }
        for (const player of payload?.players ?? []) {
          // The live board knows a traded player's team; one id per person keeps his two prices together.
          const playerId = marketIds.get(marketPlayerKey(player.name, normalizePosition(player.position)))
            ?? buildPlayerId(sport, player.name, player.position, player.team)
          const key = `${sport}:${format}:${scoring}:${playerId}:ffc`
          rows.push({
            sport,
            format,
            scoring,
            playerId,
            playerName: player.name,
            position: normalizePosition(player.position) ?? 'FLEX',
            team: normalizeTeamAbbrev(player.team) ?? player.team ?? 'FA',
            adp: player.adp,
            adpChange: previousMap.has(key) ? Number((player.adp - Number(previousMap.get(key))).toFixed(2)) : null,
            week,
            season,
            source: 'ffc',
            ...(observed ? { createdAt: observed } : {}),
          })
        }
      }
    } else {
      /*
       * Gated like every other AI ADP read â see lib/ai-adp-engine/aiAdpConsumerFlag.ts.
       * This one needs its own check because it queries the table DIRECTLY rather than
       * through `getAiAdp`, so the service-level gate does not cover it. It emits rows with
       * `source: 'ai_adp'` at SOURCE_WEIGHTS 0.85, i.e. it feeds the blended consensus.
       *
       * (Reached only in the non-NFL branch, and `adp_data` is 100% NFL today, so this is
       * currently unreachable in practice â gated anyway, because "unreachable today" is not
       * a property worth relying on.)
       */
      /*
       * 🛑 NBA HAD NO ADP SOURCE AT ALL, so every NBA board and autopick sorted ALPHABETICALLY.
       * Fantrax's `getAdp?sport=NBA` is a real market. Rows carry OUR name/position/team from the
       * matched identity (Fantrax's position disagrees with ours on 70% of players) — see
       * lib/adp/fantraxNbaAdp.ts. Scoring is `standard`: Fantrax publishes one board, and the pool
       * falls back to any scoring for non-NFL sports when the league's own has no rows.
       */
      /*
       * MLB and NHL had no market ADP either — the same alphabetical fallback. They read the same
       * Fantrax `getAdp` board (matched on Fantrax's own id first; see lib/adp/fantraxNbaAdp.ts).
       */
      if ((sport === 'NBA' || sport === 'MLB' || sport === 'NHL') && options?.allowProviderFetch) {
        const { loadFantraxAdp } = await import('@/lib/adp/fantraxNbaAdp')
        const load = await loadFantraxAdp(sport).catch((err: unknown) => ({
          ok: false as const,
          reason: err instanceof Error ? err.message : String(err),
        }))
        let stats: FantraxNbaAdpRunStats
        if (!load.ok) {
          stats = { ok: false, reason: load.reason }
        } else {
          const { matched, ambiguous, unmatched, duplicates } = load.result
          stats = {
            ok: true,
            priced: load.priced,
            matched: matched.length,
            ambiguous: ambiguous.length,
            unmatched: unmatched.length,
            duplicates,
            unmatchedSample: [...unmatched, ...ambiguous].slice(0, 10),
          }
          for (const m of matched) {
            const playerId = `${sport}:af:${m.identityId}`
            const key = `${sport}:redraft:standard:${playerId}:fantrax`
            rows.push({
              sport,
              format: 'redraft',
              scoring: 'standard',
              playerId,
              playerName: m.playerName,
              position: m.position,
              team: m.team,
              adp: m.adp,
              adpChange: previousMap.has(key) ? Number((m.adp - Number(previousMap.get(key))).toFixed(2)) : null,
              week,
              season,
              source: 'fantrax',
            })
          }
        }
        fantraxBySport[sport] = stats
        if (sport === 'NBA') fantraxNba = stats
      }

      const snapshots = isAiAdpConsumerEnabled()
        ? await prisma.aiAdpSnapshot.findMany({
            where: { sport },
            select: { leagueType: true, formatKey: true, snapshotData: true },
          })
        : []

      for (const snapshot of snapshots) {
        const entries = Array.isArray(snapshot.snapshotData) ? snapshot.snapshotData : []
        for (const entry of entries as Array<Record<string, unknown>>) {
          const name = String(entry.playerName ?? entry.name ?? '').trim()
          if (!name) continue
          const playerId = buildPlayerId(sport, name, String(entry.position ?? ''), String(entry.team ?? ''))
          const key = `${sport}:${snapshot.leagueType}:${snapshot.formatKey}:${playerId}:ai_adp`
          rows.push({
            sport,
            format: snapshot.leagueType,
            scoring: snapshot.formatKey,
            playerId,
            playerName: name,
            position: normalizePosition(String(entry.position ?? '')) ?? 'FLEX',
            team: normalizeTeamAbbrev(String(entry.team ?? '')) ?? String(entry.team ?? 'FA'),
            adp: Number(entry.adp ?? 999),
            adpChange: previousMap.has(key) ? Number((Number(entry.adp ?? 999) - Number(previousMap.get(key))).toFixed(2)) : null,
            week,
            season,
            source: 'ai_adp',
          })
        }
      }
    }

    if (rows.length === 0) continue
    providerRowsRead += rows.length
    providerRowsReadBySport[sport] = (providerRowsReadBySport[sport] ?? 0) + rows.length

    const consensusRows = buildConsensusRows({
      sport,
      season,
      week,
      rows,
      previousMap,
    })
    consensusRowsAttempted += consensusRows.length
    consensusRowsAttemptedBySport[sport] = (consensusRowsAttemptedBySport[sport] ?? 0) + consensusRows.length

    const providerInsert = await prisma.adpDataRecord.createMany({
      data: rows,
      skipDuplicates: true,
    })
    const consensusInsert = await prisma.adpDataRecord.createMany({
      data: consensusRows,
      skipDuplicates: true,
    })
    providerRowsWritten += providerInsert.count
    consensusRowsWritten += consensusInsert.count
    providerRowsWrittenBySport[sport] = (providerRowsWrittenBySport[sport] ?? 0) + providerInsert.count
    consensusRowsBySport[sport] = (consensusRowsBySport[sport] ?? 0) + consensusInsert.count
    imported += providerInsert.count + consensusInsert.count
  }

  return {
    imported,
    sports,
    season,
    week,
    providerRowsRead,
    providerRowsWritten,
    consensusRowsAttempted,
    consensusRowsWritten,
    providerRowsReadBySport,
    providerRowsWrittenBySport,
    consensusRowsAttemptedBySport,
    consensusRowsBySport,
    skippedRows:
      providerRowsRead + consensusRowsAttempted - providerRowsWritten - consensusRowsWritten,
    nflMarketBoard,
    ffcByFormat,
    fantraxNba,
    fantraxBySport,
  }
}
