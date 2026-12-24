import 'server-only'

import { prisma } from '@/lib/prisma'
import { saveYahooOfferReviewCache } from './yahooOfferReviewCache'
import { toDeclaredSleeperId } from '@/lib/core-app/declaredSleeperId'
import { isYahooPlayerKey } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIds'
import { resolveNflPlayerRefs, resolveYahooProPlayerRefs } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'
import { yahooProSport } from '@/lib/league-import/yahoo/yahooProSports'
import { fetchYahooPendingTrades } from '@/lib/league-import/yahoo/YahooLeagueFetchService'
import type { PendingProviderTrade, PendingTradeAsset } from './scanPendingSleeperTrades'

/**
 * Pending Yahoo trades, scanned for ONE league — the Sleeper scan's counterpart.
 *
 * The inbox already knew how to say "we have not read this platform". It now
 * reads one more of them, in the same shape and with the same discipline: the
 * result reports whether the scan RAN, because an empty list means four
 * different things and only one of them is "nothing is waiting".
 *
 * ⚠ READ-ONLY, LIKE SLEEPER, FOR A DIFFERENT REASON. Sleeper's public API has
 * no write endpoint at all. Yahoo's does — it can accept and reject — but this
 * product holds read scopes only and has never asked for more. Either way the
 * honest control is a link out, not an Accept button.
 *
 * ⚠ THE VIEWER'S TEAM COMES FROM OUR OWN TABLES, NOT FROM YAHOO. `LeagueTeam`
 * already records it at import, and asking Yahoo again would cost a round trip
 * to re-derive something we stored. It also keeps the identity rule in one
 * place: claimed team first, then the platform id on the row.
 */

export type PendingYahooScan = {
  trades: PendingProviderTrade[]
  scanned: boolean
  reason: string | null
}

type YahooTrade = {
  players?: Record<string, { name: string; position: string | null; team: string | null }>
  transactionId: string
  status: string
  createdAt: string | null
  teamKeys: string[]
  adds: Record<string, string>
  drops: Record<string, string>
}

/**
 * Pure: split one Yahoo trade into what leaves and what arrives, from one
 * team's point of view. Exported for tests.
 *
 * ⚠ `adds` AND `drops` ARE KEYED BY PLAYER, VALUED BY TEAM. A player whose
 * `adds` entry names this team is arriving; one whose `drops` entry names it is
 * leaving. Reading the maps the other way round silently reverses every offer
 * on screen, which reads as a plausible trade rather than as a bug.
 */
export function splitYahooTradeForTeam(args: {
  trade: Pick<YahooTrade, 'adds' | 'drops'>
  teamKey: string
  nameOf?: (playerId: string) => { name: string; position: string | null; team: string | null } | null
}): { assetsGiven: PendingTradeAsset[]; assetsReceived: PendingTradeAsset[] } {
  const assetsGiven: PendingTradeAsset[] = []
  const assetsReceived: PendingTradeAsset[] = []
  const lookup = args.nameOf ?? (() => null)

  for (const [playerId, toTeam] of Object.entries(args.trade.adds ?? {})) {
    if (String(toTeam) !== args.teamKey) continue
    const known = lookup(playerId)
    assetsReceived.push({
      playerId,
      /* The raw id is a poor label, but it is a TRUE one — better than a blank. */
      playerName: known?.name ?? playerId,
      position: known?.position ?? '—',
      team: known?.team ?? '—',
    })
  }

  for (const [playerId, fromTeam] of Object.entries(args.trade.drops ?? {})) {
    if (String(fromTeam) !== args.teamKey) continue
    const known = lookup(playerId)
    assetsGiven.push({
      playerId,
      playerName: known?.name ?? playerId,
      position: known?.position ?? '—',
      team: known?.team ?? '—',
    })
  }

  return { assetsGiven, assetsReceived }
}

/**
 * The offered players' ids as this league's rosters store them: `sleeper:<id>` (NFL) or
 * `rolling_insights:<id>` (basketball, baseball, hockey) for a player the import could identify
 * (`resolveYahooConnectedPlayerIds`), Yahoo's own key for anyone else. An offer left in Yahoo's keys would
 * name players who are on no stored roster.
 */
async function rosterIdsForOffers(leagueId: string, trades: readonly YahooTrade[]): Promise<Map<string, string>> {
  const named = new Map(trades.flatMap((t) => Object.entries(t.players ?? {})))
  const refs = [...named].flatMap(([id, p]) =>
    isYahooPlayerKey(id) ? [{ id, name: p.name, position: p.position ?? '', team: p.team ?? '' }] : [])
  if (refs.length === 0) return new Map()
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } })
  const pro = yahooProSport(league?.sport)
  if (pro) return (await resolveYahooProPlayerRefs(pro, refs)).ids
  if (String(league?.sport ?? '').toUpperCase() !== 'NFL') return new Map()
  const found = await resolveNflPlayerRefs(refs)
  return new Map([...found].map(([id, sleeperId]) => [id, toDeclaredSleeperId(sleeperId)]))
}

export async function scanPendingYahooTrades(args: {
  /** `League.id`, for the team lookup. */
  leagueId: string
  /** `League.platformLeagueId` — Yahoo's own league key. */
  platformLeagueId: string
  userId: string
}): Promise<PendingYahooScan> {
  const { leagueId, platformLeagueId, userId } = args
  if (!platformLeagueId?.trim()) {
    return { trades: [], scanned: false, reason: 'this league has no Yahoo league key on file' }
  }

  /* Claimed team first, then the platform id on the row — one identity rule. */
  const team = await prisma.leagueTeam
    .findFirst({
      where: { leagueId, claimedByUserId: userId },
      select: { externalId: true, teamName: true },
    })
    .catch(() => null)
  const storedTeamKey = team?.externalId ? String(team.externalId) : null
  if (!storedTeamKey) {
    return {
      trades: [],
      scanned: false,
      reason: 'claim your team in this league so we know whose offers to read',
    }
  }

  const result = await fetchYahooPendingTrades(userId, platformLeagueId, storedTeamKey)
  if (!result.ok) return { trades: [], scanned: false, reason: result.reason }

  const teamKey = result.teamKey ?? storedTeamKey
  const out: PendingProviderTrade[] = []
  const reviewable: PendingProviderTrade[] = []
  const rosterIds = await rosterIdsForOffers(leagueId, result.trades).catch(() => new Map<string, string>())
  const asRostered = (assets: PendingTradeAsset[]) =>
    assets.map((a) => ({ ...a, playerId: (a.playerId && rosterIds.get(a.playerId)) || a.playerId }))
  for (const t of result.trades) {
    if (!t.teamKeys?.includes(teamKey)) continue
    /*
     * 🛑 NAMES COME FROM YAHOO'S OWN PAYLOAD, NEVER FROM `SportsPlayer.externalId`. This used to
     * look the ids up there on the belief that Yahoo keys were stored at import. They are not: 0 of
     * 139,610 rows hold one (2026-09-30), so a `461.p.30123` key never named anyone — and a bare
     * `player_id` fallback matched a Rolling Insights or backfill row of that number, a stranger.
     * A miss leaves the id showing, which is worse to look at and still true.
     */
    const nameOf = (playerId: string) => t.players?.[playerId] ?? null
    const { assetsGiven, assetsReceived } = splitYahooTradeForTeam({ trade: t, teamKey, nameOf })
    if (assetsGiven.length === 0 && assetsReceived.length === 0) continue

    /*
     * ⚠ YAHOO DOES NOT NAME A PROPOSER IN THIS PAYLOAD, so direction cannot be
     * claimed. Guessing it would render a manager's own outgoing offer as
     * incoming, with given and received reversed relative to how they built it
     * — a wrong answer that looks like a right one. Everything unclaimed is
     * shown as incoming and labelled by the other side's team, which is the
     * fact we do have.
     */
    const otherKey = t.teamKeys.find((k) => k !== teamKey) ?? null
    const offer: PendingProviderTrade = {
      transactionId: t.transactionId,
      proposedBy: otherKey ? `Team ${otherKey.split('.t.')[1] ?? otherKey}` : 'Another team',
      proposedByViewer: false,
      proposedAt: t.createdAt,
      assetsGiven: asRostered(assetsGiven),
      assetsReceived: asRostered(assetsReceived),
      readOnly: true,
      provider: 'yahoo',
      viewerRosterExternalId: teamKey,
      counterpartyRosterExternalId: otherKey,
    }
    out.push(offer)
    if (otherKey && new Set(t.teamKeys).size === 2 && [...Object.values(t.adds), ...Object.values(t.drops)]
      .every((id) => id === teamKey || id === otherKey)) reviewable.push(offer)
  }

  await saveYahooOfferReviewCache(leagueId, userId, reviewable, new Date()).catch(() => undefined)
  return { trades: out, scanned: true, reason: null }
}
