import 'server-only'
import { ffcObservationDate, ffcObservationIsFresh } from '@/lib/adp/ffcObservation'

import { fetchAllFFCFormats } from '@/lib/adp-data'
import { confidenceForConsensus } from '@/lib/adp/consensusConfidence'
import {
  measureStaticAdpCoverage,
  staticSourceWeightFactor,
  type StaticAdpCoverage,
} from '@/lib/adp/staticAdpCoverage'
import { isAiAdpConsumerEnabled } from '@/lib/ai-adp-engine/aiAdpConsumerFlag'
import { loadMultiPlatformADP } from '@/lib/multi-platform-adp'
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
 * 🛑 FOUR OF THESE NAMES ARE NOT PROVIDERS. `fantrax`, `sleeper`, `espn` and `mfl` are COLUMNS
 * of one committed file, `data/nfl-adp-multiplatform.csv` - see the block comment at the CSV read
 * below. `ffc` is the only NFL source here that performs a live fetch.
 *
 * The weights used to say the opposite: `fantrax` 1.0 and `sleeper` 0.95 outranked `ffc` at 0.9,
 * so a hand-placed export last refreshed in March outvoted the one source fetched that morning on
 * every player it listed. `ffc` now leads on the ground that it is live, and the static columns
 * are additionally decayed by `staticSourceWeightFactor` whenever the file has aged out of the
 * draft class it should cover.
 *
 * `nffc`, `rolling_insights` and `ai_adp` are left where they were: the first is a CSV column the
 * NFL branch does not currently emit, and the other two are not produced by this importer's NFL
 * path at all, so moving them would be tuning on no evidence.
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

/** Sources whose values come from `data/nfl-adp-multiplatform.csv` rather than a live call. */
export const STATIC_CSV_SOURCES = new Set(['fantrax', 'sleeper', 'espn', 'mfl', 'nffc'])

/** Exported for the weight-ordering test - the ordering is the bug, so it needs an assertion. */
export function sourceWeight(source: string, staticFactor = 1): number {
  const base = SOURCE_WEIGHTS[source] ?? 0.8
  return STATIC_CSV_SOURCES.has(source) ? base * staticFactor : base
}

function buildConsensusRows(input: {
  sport: string
  season: number
  week: number
  rows: AdpRow[]
  previousMap: Map<string, number>
  /** 1 when the static export is current; < 1 when it has aged out. */
  staticFactor?: number
}): AdpRow[] {
  const { sport, season, week, rows, previousMap } = input
  const staticFactor = input.staticFactor ?? 1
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
      weight: sourceWeight(row.source, staticFactor),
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
  staticAdpCoverage: StaticAdpCoverage | null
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
  let staticAdpCoverage: StaticAdpCoverage | null = null
  let fantraxNba: FantraxNbaAdpRunStats | null = null
  const fantraxBySport: Record<string, FantraxNbaAdpRunStats> = {}

  for (const sport of sports) {
    const previousMap = await loadPreviousMap(sport)
    const rows: AdpRow[] = []

    if (sport === 'NFL') {
      /*
       * ð `fantrax` / `sleeper` / `espn` / `mfl` / `nffc` BELOW ARE NOT PROVIDER CALLS. They are
       * COLUMNS of one committed CSV â `data/nfl-adp-multiplatform.csv`, read here through
       * `loadMultiPlatformADP()` (fs.readFileSync, cached in-process). A row landing in
       * `AdpDataRecord` with `source: 'espn'` did not come from ESPN; it came from the ESPN
       * column of that file, whenever that file was last hand-updated.
       *
       * â  THIS CRON THEREFORE REPUBLISHES A STATIC FILE DAILY AND LOOKS HEALTHY DOING IT.
       * Measured 2026-08-28: the CSV was last changed 2026-03-08, before the April draft, so
       * every 2026 draft entrant is absent â yet `AdpDataRecord` held 93,622 rows for season
       * 2026 with `createdAt` of that morning. Freshness monitors key on `createdAt` and see
       * green. Rookies present by source made the split unmistakable:
       *
       *     ffc 28 (a LIVE fetch)   espn 1   sleeper 4   fantrax 0   mfl 0
       *
       * `scripts/check-static-data-freshness.mjs` dates the CSV against the newest class in
       * `data/nfl-draft-capital.json` for exactly this reason. It is not guarding a legacy
       * fallback â this file is the primary source for most of the NFL ADP stack.
       */
      const multi = loadMultiPlatformADP()
      /*
       * Measured from the file's CONTENT, never its mtime - a checkout restamps every file, so
       * mtime would call a years-old export minutes old. See lib/adp/staticAdpCoverage.ts.
       */
      staticAdpCoverage = measureStaticAdpCoverage(multi.map((p) => p.name))
      for (const player of multi) {
        const shared = {
          sport,
          playerId: buildPlayerId(sport, player.name, player.position, player.team),
          playerName: player.name,
          position: normalizePosition(player.position) ?? 'FLEX',
          team: normalizeTeamAbbrev(player.team) ?? player.team ?? 'FA',
          week,
          season,
        }

        const candidates: Array<{ format: string; scoring: string; source: string; adp: number | null }> = [
          { format: 'redraft', scoring: 'standard', source: 'fantrax', adp: player.redraft.fantrax },
          { format: 'redraft', scoring: 'standard', source: 'sleeper', adp: player.redraft.sleeper },
          { format: 'redraft', scoring: 'standard', source: 'espn', adp: player.redraft.espn },
          { format: 'redraft', scoring: 'standard', source: 'mfl', adp: player.redraft.mfl },
          { format: 'redraft', scoring: '2qb', source: 'sleeper', adp: player.twoQB.sleeper },
          { format: 'dynasty', scoring: 'standard', source: 'sleeper', adp: player.dynasty.sleeper },
          { format: 'dynasty', scoring: 'superflex', source: 'sleeper', adp: player.dynasty2QB.sleeper },
        ]

        for (const candidate of candidates) {
          if (candidate.adp == null || !Number.isFinite(candidate.adp)) continue
          const key = `${sport}:${candidate.format}:${candidate.scoring}:${shared.playerId}:${candidate.source}`
          rows.push({
            ...shared,
            format: candidate.format,
            scoring: candidate.scoring,
            source: candidate.source,
            adp: Number(candidate.adp),
            adpChange: previousMap.has(key) ? Number((Number(candidate.adp) - Number(previousMap.get(key))).toFixed(2)) : null,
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
          const playerId = buildPlayerId(sport, player.name, player.position, player.team)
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
      /*
       * Only the NFL branch reads the CSV, so every other sport keeps a factor of 1 rather than
       * inheriting a penalty measured against a file it never touched.
       */
      staticFactor: staticAdpCoverage ? staticSourceWeightFactor(staticAdpCoverage) : 1,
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
    /*
     * Reported so a run that silently republished a stale export is legible in the response
     * rather than only in a row count that looks identical either way. Null when no NFL branch ran.
     */
    staticAdpCoverage,
    ffcByFormat,
    fantraxNba,
    fantraxBySport,
  }
}
