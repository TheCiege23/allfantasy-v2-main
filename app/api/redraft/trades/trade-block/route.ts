import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertLeagueMember } from '@/lib/league/league-access'
import {
  listLeagueTradeBlock,
  upsertTradeBlockItem,
  resolveCallerContext,
  TradeBlockValidationError,
} from '@/lib/trade-block/redraftTradeBlockService'
import { recordRedraftTradeSignalEvent } from '@/lib/trade-market/redraftTradeMarketEvents'
import { assembleDiscoveryLeague } from '@/lib/trade-discovery/assembleRosters'
import { createLeagueTradeGrader, gradeDeal } from '@/lib/decision-os/trade/leagueTradeGrader'
import { isPirateLeague, PIRATE_PICKS_DRAFT_ROOM_ONLY } from '@/lib/pirate/rules'
import { readPirateTradePresentation } from '@/lib/pirate/tradePresentation'
import { loadWaiverPoolEnrichment } from '@/lib/waiver-wire/waiverPoolEnrichment'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import type { PirateTradeBlockPanel } from '@/lib/pirate/tradeViewTypes'
import { tradeBlockOffers, type TradeBlockOffer } from '@/lib/trade-block/tradeBlockOffers'

export const dynamic = 'force-dynamic'

/** The block is short and newest-first; grading more cards than a manager scans is pure cost. */
const GRADED_BLOCK_OFFERS = 8

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized', code: 'unauthorized' }, { status: 401 })

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) return NextResponse.json({ error: 'leagueId required' }, { status: 400 })

  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden', code: 'forbidden' }, { status: gate.status })

  const items = await listLeagueTradeBlock(leagueId)
  if (req.nextUrl.searchParams.get('view') === 'pirate' && isPirateLeague(gate.league)) {
    const [market, caller, mirrors] = await Promise.all([
      readPirateTradePresentation(leagueId, gate.league, false),
      resolveCallerContext(leagueId, userId),
      prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true, faabRemaining: true } }),
    ])
    const names = market.season ? await prisma.redraftRoster.findMany({
      where: { seasonId: market.season.id }, select: { id: true, ownerName: true, teamName: true },
    }) : []
    const ownerById = new Map(names.map(row => [row.id, row.teamName || row.ownerName]))
    const mirrorById = new Map(mirrors.map(row => [row.redraftRosterId, row.id]))
    const faabAllowed = mirrors.some(row => row.faabRemaining != null) && resolveLeagueTradeSettings(gate.league).faabTradingAllowed
    const liveItems = items.flatMap(item => {
      const player = market.rosters.get(item.rosterId)?.get(item.playerId)
      return player ? [{ item, player }] : []
    })
    const players = await loadWaiverPoolEnrichment(gate.league.sport, liveItems.map(({ item, player }) => ({
      player_id: item.playerId, full_name: player.name, position: player.position, team: player.team, team_abbreviation: null,
    }))).catch(() => null)
    const panel: PirateTradeBlockPanel = {
      items: liveItems.map(({ item, player }) => ({
        id: item.id, rosterId: mirrorById.get(item.rosterId) ?? null, playerId: item.playerId, name: player.name,
        ownerName: ownerById.get(item.rosterId) ?? 'League manager', position: player.position, team: player.team,
        headshotUrl: players?.get(item.playerId)?.metadata.headshotUrl ?? null,
        teamLogoUrl: players?.get(item.playerId)?.metadata.teamLogoUrl ?? null,
        seasonStatsSummary: formatStoredPlayerSeasonStats(gate.league.sport, players?.get(item.playerId)?.sportsPlayerRecord?.stats),
        positions: Array.isArray(item.askingForPositions) ? item.askingForPositions.filter((value): value is string => typeof value === 'string') : [],
        wantsFaab: faabAllowed && item.wantsFaab, note: item.note, tradeHold: player.tradeHold, mine: item.rosterId === caller.rosterId,
      })),
      myPlayers: [...(market.rosters.get(caller.rosterId ?? '') ?? [])].map(([id, player]) => ({ id, name: player.name, position: player.position, team: player.team })),
      positions: [...new Set([...market.rosters.values()].flatMap(roster => [...roster.values()].map(player => player.position).filter(Boolean)))].sort(),
      faabAllowed,
    }
    return NextResponse.json(panel)
  }

  /*
   * 🛑 THE GRADE ON THE TRADE BLOCK (2026-09-28, lib/trade-block/tradeBlockOffers.ts). A block card was
   * a player with no deal on it. Each card ANOTHER manager listed now carries a suggested offer — the
   * finder's package from the viewer's roster for exactly that player — graded by the one grader from
   * the viewer's side. BOUNDED to GRADED_BLOCK_OFFERS cards; the league is assembled and the grader
   * loaded only when there is such a card; any failure leaves the block exactly as it was.
   */
  let offers: Record<string, TradeBlockOffer> = {}
  try {
    const ctx = await resolveCallerContext(leagueId, userId)
    const viewerRosterId = ctx.rosterId
    if (viewerRosterId && items.some((i) => i.rosterId !== viewerRosterId)) {
      const league = await assembleDiscoveryLeague(leagueId)
      if (league) {
        let grader: ReturnType<typeof createLeagueTradeGrader> | null = null
        const map = await tradeBlockOffers({
          items,
          viewerRosterId,
          rosters: league.rosters,
          sport: league.sport,
          draftPickTrading: league.draftPickTrading,
          grade: async (give, get) =>
            gradeDeal(await (grader ??= createLeagueTradeGrader({ leagueId, userId }).catch(() => null)), { give, get, viewerSide: true }),
          limit: GRADED_BLOCK_OFFERS,
        })
        offers = Object.fromEntries(map)
      }
    }
  } catch {
    /* The block stands without offers. */
  }

  return NextResponse.json({ items: items.map((i) => ({ ...i, suggestedOffer: offers[i.id] ?? null })) })
}

export async function POST(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized', code: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as {
    leagueId?: string
    playerId?: string
    playerName?: string
    position?: string | null
    team?: string | null
    askingForPositions?: string[]
    wantsFaab?: boolean
    wantsDraftPicks?: boolean
    packagePreference?: string | null
    note?: string | null
    expiresInDays?: number | null
  }
  const leagueId = body.leagueId?.trim()
  const playerId = body.playerId?.trim()
  if (!leagueId || !playerId || !body.playerName?.trim()) {
    return NextResponse.json({ error: 'leagueId, playerId, playerName required' }, { status: 400 })
  }

  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden', code: 'forbidden' }, { status: gate.status })

  const ctx = await resolveCallerContext(leagueId, userId)
  if (!ctx.rosterId || !ctx.seasonId) return NextResponse.json({ error: 'You do not have a roster in this league', code: 'no_roster' }, { status: 403 })

  const pirate = isPirateLeague(gate.league)
  if (pirate && body.wantsDraftPicks === true) {
    return NextResponse.json({ error: PIRATE_PICKS_DRAFT_ROOM_ONLY, code: 'pirate_pick_trading_disabled' }, { status: 422 })
  }
  if (pirate && body.note != null && (typeof body.note !== 'string' || body.note.length > 240)) {
    return NextResponse.json({ error: 'Use 240 characters or fewer for the listing note.', code: 'block_note_too_long' }, { status: 422 })
  }
  const existed = await prisma.redraftTradeBlockItem.findUnique({
    where: { leagueId_rosterId_playerId: { leagueId, rosterId: ctx.rosterId, playerId } },
    select: { id: true, status: true },
  })

  try {
    const item = await upsertTradeBlockItem({
      leagueId,
      rosterId: ctx.rosterId,
      playerId,
      playerName: body.playerName.trim(),
      position: body.position ?? null,
      team: body.team ?? null,
      askingForPositions: Array.isArray(body.askingForPositions) ? (pirate ? body.askingForPositions.filter(position => typeof position === 'string' && /^[A-Z0-9/+\-]{1,12}$/i.test(position)).slice(0, 16) : body.askingForPositions) : [],
      wantsFaab: pirate ? body.wantsFaab === true && resolveLeagueTradeSettings(gate.league).faabTradingAllowed : body.wantsFaab ?? false,
      wantsDraftPicks: !pirate && (body.wantsDraftPicks ?? false),
      packagePreference: body.packagePreference ?? null,
      note: body.note ?? null,
      expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400000) : null,
    })

    await recordRedraftTradeSignalEvent({
      leagueId,
      seasonId: ctx.seasonId,
      refId: item.id,
      eventType: existed && existed.status === 'active' ? 'trade_block_updated' : 'trade_block_added',
      actorUserId: userId,
      updatedAtMs: item.updatedAt.getTime(),
      payload: { playerId, position: item.position },
    })

    return NextResponse.json({ item })
  } catch (e) {
    if (e instanceof TradeBlockValidationError) return NextResponse.json({ error: e.message, code: e.code }, { status: 422 })
    return NextResponse.json({ error: 'Failed to update trade block', code: 'block_update_failed' }, { status: 400 })
  }
}
