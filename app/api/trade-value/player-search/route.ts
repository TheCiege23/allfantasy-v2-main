import { NextRequest, NextResponse } from 'next/server'
import { getFantasyCalcValuesDbFirst } from '@/lib/fantasycalc-db'
import { loadLeagueBaseChart } from '@/lib/trade-value/leagueBaseChart'
import { searchPlayers } from '@/lib/data/players'
import { collapseSamePersonRows } from '@/lib/data/samePersonRows'
import { SUPPORTED_SPORTS, normalizeToSupportedSport, type SupportedSport } from '@/lib/sport-scope'
import { rateLimit, getClientIp } from '@/lib/rate-limit'
import { resolveHeadshotUrl } from '@/lib/draft-sports-models/player-asset-resolver'
import { directionFor } from '@/lib/trade-intel/playerStock'
import { playerUnpricedReason } from '@/lib/trade-value/unpricedReason'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { loadLeagueForTrade } from '@/lib/trade-value-console/league-loader'
import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import { loadWaiverPoolEnrichment } from '@/lib/waiver-wire/waiverPoolEnrichment'
import { getStoredTeamLogoResolver } from '@/lib/sport-teams/storedTeamLogos'
import { teamLogoUrl } from '@/lib/core-app/teamLogo'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resolveNativeRosterPlayers } from '@/lib/player-identity/resolveNativeRosterPlayers'
import { resolveSleeperRosterPlayers } from '@/lib/player-identity/resolveSleeperRosterPlayers'
import { resolveProviderRosterPlayers } from '@/lib/player-identity/resolveProviderRosterPlayers'
import type { LeagueTradeChart } from '@/lib/trade-value-console/leagueTradePricing'
import { prisma } from '@/lib/prisma'
import { searchOpenMarketDevy } from '@/lib/devy/openMarketDevy'
import { afJson, readAfIntelligenceAccess } from '@/lib/core-app/afIntelligenceGate'

let fcCache: { players: Awaited<ReturnType<typeof getFantasyCalcValuesDbFirst>>; at: number } | null = null
const FC_TTL = 5 * 60 * 1000

async function searchNflFantasyCalc(q: string, chart: LeagueTradeChart | null) {
  const now = Date.now()
  if (!chart && (!fcCache || now - fcCache.at > FC_TTL)) {
    const fresh = await getFantasyCalcValuesDbFirst({ isDynasty: true, numQbs: 1, numTeams: 12, ppr: 1 })
    fcCache = { players: fresh, at: now }
  }
  const normalize = (s: string) =>
    s.toLowerCase().replace(/['.]/g, '').replace(/\bjr\b|\bsr\b|\biii\b|\bii\b|\biv\b/g, '').trim()
  const nq = normalize(q)
  const marketRows = (chart?.fcPlayers ?? fcCache?.players ?? [])
    .filter((p) => normalize(p.player.name).includes(nq))
    .slice(0, 8)
    .map((p) => ({
      kind: 'player' as const,
      sport: 'NFL' as const,
      /*
       * 🛑 THESE THREE WERE HARDCODED null AND THE DATA WAS ALREADY IN HAND.
       * `FantasyCalcPlayerIdentity` carries `sleeperId`, and `FantasyCalcPlayer` carries
       * `trend30Day` — the same number `ingestPlayerValues` writes into
       * `PlayerValueSnapshot.trend30d`, so a player shows the SAME arrow whether he was
       * picked off a roster or found by search. No name-join, no extra query.
       */
      playerId: p.player.sleeperId || null,
      providerIdentity: p.player.sleeperId ? { provider: 'sleeper' as const, id: p.player.sleeperId, position: p.player.position } : undefined,
      name: p.player.name,
      position: p.player.position,
      team: p.player.maybeTeam ?? '',
      headshotUrl: resolveHeadshotUrl(p.player.sleeperId || null, 'NFL'),
      /*
       * ⚠ NULL WHEN THERE IS NO READING, never 'flat'. `directionFor` answers 'flat' for a
       * non-finite input, which is the right answer for a measured zero and the WRONG answer
       * for a player nobody has measured — so the finite check happens here, not there.
       */
      stock: Number.isFinite(p.trend30Day) ? directionFor(p.trend30Day, p.value) : null,
      stockDelta: Number.isFinite(p.trend30Day) ? p.trend30Day : null,
      value: p.value,
      rank: p.overallRank,
      source: 'fantasycalc',
    }))
  const marketIds = new Set(marketRows.map(row => row.playerId))
  const leagueRows = [...(chart?.nflCtx.leagueValueBySleeperId ?? [])]
    .filter(([id, row]) => !marketIds.has(id) && row.name && normalize(row.name).includes(nq))
    .map(([id, row]) => ({
      kind: 'player' as const, sport: 'NFL' as const, playerId: id,
      providerIdentity: { provider: 'sleeper' as const, id, position: row.position },
      name: row.name!, position: row.position, team: '',
      headshotUrl: resolveHeadshotUrl(id, 'NFL'), stock: null, stockDelta: null,
      value: row.value, rank: null, source: row.basis,
    }))
  return enrichTradeSearchPresentation('NFL', [...marketRows, ...leagueRows].slice(0, 12))
}

async function enrichTradeSearchPresentation<T extends {
  name: string
  position: string | null
  team: string | null
  headshotUrl?: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  rollingInsightsId?: string | null
}>(sport: string, rows: T[]) {
  const display = await loadWaiverPoolEnrichment(sport, rows.map((row, index) => ({
    player_id: String(index),
    full_name: row.name,
    position: row.position ?? '',
    team: row.team,
    team_abbreviation: null,
    image_url: row.headshotUrl,
    rollingInsightsId: row.rollingInsightsId,
  }))).catch(() => null)
  return rows.map(({ rollingInsightsId: _rollingInsightsId, ...row }, index) => {
    const player = display?.get(String(index))
    const seasonStatsSummary = formatStoredPlayerSeasonStats(sport, player?.sportsPlayerRecord?.stats)
    return {
      ...row,
      headshotUrl: player?.metadata.headshotUrl ?? row.headshotUrl ?? null,
      teamLogoUrl: player?.metadata.teamLogoUrl ?? row.teamLogoUrl ?? teamLogoUrl(sport, row.team),
      seasonStatsSummary: seasonStatsSummary.length ? seasonStatsSummary : row.seasonStatsSummary ?? [],
    }
  })
}

/**
 * Why a non-NFL search row carries no value. The row came back from the player table, so the player
 * is identified; the NFL branch never needs this, because every row there comes FROM the value feed.
 */
function unpricedReasonForRow(row: { dynastyValue?: number | null; position?: string | null; sport?: string | null }) {
  return playerUnpricedReason({ identified: true, position: row.position, sport: row.sport, marketLoaded: true })
}

/**
 * One non-NFL search row. It carries NO value: the player table's `dynasty_value` is a list position
 * squeezed to 1–100 and its projections are raw provider rows, so the number this used to show
 * (`sportsRecordToPricedAsset`) was not a trade value — and the analysis no longer prices it either
 * (`resolveAssets`, trade grade audit 2026-10-09). The picker and the grade must say the same thing.
 */
function nonNflSearchRow(
  row: Awaited<ReturnType<typeof searchPlayers>>[number],
  sport: SupportedSport,
  storedLogo: (team: string) => string | null,
) {
  return {
    kind: 'player' as const,
    sport,
    playerId: row.id,
    name: row.name,
    position: row.position,
    team: row.team,
    headshotUrl: row.headshotUrl ?? row.headshotUrlLg ?? row.headshotUrlSm,
    teamLogoUrl: storedLogo(row.team) ?? teamLogoUrl(sport, row.team),
    seasonStatsSummary: formatStoredPlayerSeasonStats(sport, row.stats),
    value: null as number | null,
    unpricedReason: unpricedReasonForRow(row),
    rank: null as number | null,
    source: row.dataSource,
  }
}

async function searchOtherSport(query: string, sport: SupportedSport, limit: number) {
  const [rows, resolveLogo] = await Promise.all([
    searchPlayers(query, sport).then((players) => collapseSamePersonRows(players, sport)),
    getStoredTeamLogoResolver(sport),
  ])
  return enrichTradeSearchPresentation(sport, rows.slice(0, limit).map((row) => nonNflSearchRow(row, sport, resolveLogo)))
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req as any) || 'unknown'
  const rl = rateLimit(`trade-value-search:${ip}`, 80, 60_000)
  if (!rl.success) {
    return NextResponse.json({ error: 'Rate limited' }, { status: 429 })
  }

  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const sportParam = req.nextUrl.searchParams.get('sport')?.trim() ?? 'ALL'
  if (q.length < 2) {
    return NextResponse.json([])
  }

  try {
    const leagueId = req.nextUrl.searchParams.get('leagueId')?.trim()
    if (leagueId) {
      const session = await getServerSession(authOptions)
      const userId = (session?.user as { id?: string } | undefined)?.id
      if (!userId) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
      const leagueRow = await loadLeagueForTrade({ leagueId, userId })
      if (!leagueRow) return NextResponse.json({ error: 'League unavailable' }, { status: 404 })
      if (sportParam !== 'ALL' && normalizeToSupportedSport(sportParam) !== leagueRow.sport) return NextResponse.json([])
      const metrics = await loadLeaguePlayerMetrics({ leagueId, searchName: q, limit: 12, afIntelligence: (await readAfIntelligenceAccess(userId)).unlocked })
      if (!metrics) return await afJson(userId, [])
      // A projection key is not a roster ID. Resolve only the IDs linked by the league's quote book.
      const ids = metrics.rows.flatMap((row) => row.rosterPlayerId ? [row.rosterPlayerId] : [])
      const platform = String(leagueRow.platform ?? '')
      const identities = await (ids.length === 0 ? Promise.resolve(null)
        : platform === 'sleeper' ? resolveSleeperRosterPlayers(ids, metrics.sport)
        : isNativePlatform(platform) ? resolveNativeRosterPlayers(ids, metrics.sport)
        : resolveProviderRosterPlayers(platform, ids, metrics.sport)).catch(() => null)
      // A player AllFantasy has too few recent trades for shows the chart price his grade will use.
      const chartPrice = metrics.sport === 'NFL' && platform === 'sleeper' &&
        metrics.rows.some((row) => row.rosterPlayerId && row.tradeValue == null && row.dynastyTradeValue == null)
        ? await loadLeagueBaseChart(leagueRow) : null
      const rows = metrics.rows.map((row) => {
        const identity = row.rosterPlayerId ? identities?.get(row.rosterPlayerId) : null
        const afValue = row.dynastyTradeValue ?? row.tradeValue
        const chartValue = afValue == null ? chartPrice?.(row.rosterPlayerId, row.position) ?? null : null
        return {
          kind: 'player', sport: metrics.sport, playerId: row.rosterPlayerId ?? row.playerId, name: row.playerName,
          position: row.position, team: identity?.team ?? row.team ?? null, headshotUrl: identity?.imageUrl ?? null,
          rollingInsightsId: identity && 'rollingInsightsId' in identity ? identity.rollingInsightsId : null,
          value: afValue ?? chartValue,
          valueUnit: chartValue == null ? row.tradeValueUnit : 'market points', rank: row.rank, weeklyProjection: row.weekly,
          source: chartValue == null ? 'allfantasy' : 'fantasycalc',
          ...(platform === 'sleeper' && row.rosterPlayerId ?
            { providerIdentity: { provider: 'sleeper', id: row.rosterPlayerId, position: row.position } } : {}),
        }
      })
      return await afJson(userId, await enrichTradeSearchPresentation(metrics.sport, rows))
    }
    if (sportParam === 'NFL') {
      const fc = await searchNflFantasyCalc(q.toLowerCase(), null)
      /*
       * With no league, college prospects come back too — the open analyzer's "college player for a pro
       * player" (`lib/devy/openMarketDevy.ts`). Their value is on the devy board's own dynasty Superflex
       * scale; the grade rescales to the chart it grades on. Inside a league the league's devy rights
       * decide who is tradable, so this stays NFL-only there.
       */
      if (!leagueId) {
        const devy = await searchOpenMarketDevy(prisma, q, { limit: 5 })
        return NextResponse.json([...fc, ...devy])
      }
      return NextResponse.json(fc)
    }

    if (sportParam === 'ALL') {
      const nfl = await searchNflFantasyCalc(q.toLowerCase(), null)
      const restSports = SUPPORTED_SPORTS.filter((s) => s !== 'NFL')
      const rest = await Promise.all(
        restSports.map((sport) => searchOtherSport(q, sport, 5)),
      )
      return NextResponse.json([...nfl, ...rest.flat()].slice(0, 24))
    }

    const sp = normalizeToSupportedSport(sportParam)
    // One row per athlete: the table holds him once per source (`collapseSamePersonRows`).
    return NextResponse.json(await searchOtherSport(q, sp, 12))
  } catch {
    return NextResponse.json([])
  }
}
