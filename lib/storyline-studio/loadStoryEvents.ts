import { findSportsPlayersForLeague } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import type { PrismaClient } from '@prisma/client'

import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { loadLeagueEvidence } from './leagueEvidence'
import { readStorylineRoleChanges } from './lineupChanges'
import { normalizeStoryTransactions } from './transactionStories'
import { object } from '@/lib/core-app/commissioner/parityWorkflow'
import { readVerifiedFantraxTrades } from '@/lib/league-import/fantrax/readVerifiedTrades'
import { matchingPublisherUrl } from './sourceLinks'
import { readFormatStories } from './specialtyStories'
import { readStoryPlayerIdentity } from './storyPlayerIdentity'
import type { StoryData, StoryEvent, StoryTablePlace, TeamKey } from './types'

type NativeScope = {
  teamForRoster: ReadonlyMap<string, TeamKey>
  seasonForId: ReadonlyMap<string, number>
  currentRosterIds: string[]
  inactiveTeams: ReadonlySet<TeamKey>
}
type TeamRow = { id: string; externalId: string | null; platformUserId: string | null }
type RosterRow = { id: string; platformUserId: string; redraftRosterId: string | null; playerData: unknown }

type Base = {
  events: StoryEvent[]
  playerNames: Map<string, string>
  owners: Map<string, Set<TeamKey>>
  table: StoryTablePlace[]
}

// A provider or optional history table may have gaps. Leave that source empty while other stories load.
async function rows<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read()
  } catch {
    return []
  }
}

function rosterTeam(roster: RosterRow, teams: readonly TeamRow[], data: StoryData): TeamKey | undefined {
  const byId = teams.filter((team) => team.externalId === roster.id || team.id === roster.id)
  if (byId.length === 1 && byId[0].externalId && data.teams.has(byId[0].externalId)) return byId[0].externalId
  const byOwner = teams.filter((team) => team.platformUserId === roster.platformUserId)
  if (byOwner.length === 1 && byOwner[0].externalId && data.teams.has(byOwner[0].externalId)) return byOwner[0].externalId
}

function addOwner(owners: Base['owners'], playerId: string, team: TeamKey) {
  const keys = owners.get(playerId) ?? new Set<TeamKey>()
  keys.add(team)
  owners.set(playerId, keys)
}

export function lineupChangesFromScores(data: StoryData, unavailable: ReadonlySet<TeamKey>): StoryEvent[] {
  if (!data.window || data.window.bestBall || data.window.phase !== 'weekly' || data.week == null) return []
  const latest = Math.max(0, ...data.playerWeeks.filter((row) => row.season === data.season && row.week <= data.week!).map((row) => row.week))
  if (!latest || latest < data.week - 1) return []
  const previous = new Map<TeamKey, Map<string, boolean>>()
  for (const row of data.playerWeeks) {
    if (row.season !== data.season || row.week !== latest - 1 || unavailable.has(row.team)) continue
    const players = previous.get(row.team) ?? new Map()
    players.set(row.playerId, row.starter)
    previous.set(row.team, players)
  }
  return data.playerWeeks.flatMap((row): StoryEvent[] => {
    if (row.season !== data.season || row.week !== latest) return []
    const previousRole = previous.get(row.team)?.get(row.playerId)
    if (previousRole == null || previousRole === row.starter) return []
    return [{
      id: [row.team, row.playerId, row.week].join(':'), kind: 'lineup', source: data.sources.playerWeeks,
      team: row.team, at: null, season: row.season, week: row.week, comparedWeek: row.week - 1,
      playerId: row.playerId, started: row.starter,
    }]
  })
}

export async function loadNativeStoryEvents(db: PrismaClient, data: StoryData, scope: NativeScope): Promise<Base> {
  const window = data.window!
  const seasonIds = [...scope.seasonForId].filter(([, year]) => year >= data.season - 3).map(([id]) => id)
  const timestamp = { gte: new Date(window.since), lte: new Date(window.now) }
  const leagueId = data.leagueId
  const readMoves = window.phase === 'weekly' && !window.bestBall
  const [generic, genericTrades, redraftTrades, wire, claims, moves, genericMoves, currentPlayers, chops] = await Promise.all([
    rows(() => db.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true, playerData: true } })),
    rows(() => db.afLeagueTrade.findMany({
      where: { leagueId, status: 'processed', processedAt: { gte: new Date(Date.UTC(data.season - 3, 0)), lte: timestamp.lte } },
      select: { id: true, processedAt: true, items: { select: { itemType: true, itemReference: true, fromRosterId: true, toRosterId: true, metadata: true } } },
      orderBy: { processedAt: 'desc' }, take: 200,
    })),
    rows(() => db.redraftTradeProposal.findMany({
      where: { leagueId, seasonId: { in: seasonIds }, status: 'accepted', processedAt: { not: null, lte: new Date(window.now) } },
      select: { id: true, seasonId: true, processedAt: true, assets: { select: { assetType: true, playerId: true, playerName: true, fromRosterId: true, toRosterId: true, pickSeason: true, pickRound: true, pickNumber: true } } },
      orderBy: { processedAt: 'desc' }, take: 600,
    })),
    rows(() => db.waiverTransaction.findMany({
      where: { leagueId, processedAt: timestamp },
      select: { id: true, rosterId: true, addPlayerId: true, faabSpent: true, processedAt: true },
      orderBy: { processedAt: 'desc' }, take: 250,
    })),
    rows(() => db.redraftWaiverClaim.findMany({
      where: { leagueId, seasonId: { in: seasonIds }, status: 'approved', processedAt: timestamp },
      select: { id: true, rosterId: true, seasonId: true, addPlayerId: true, addPlayerName: true, bidAmount: true, processedAt: true },
      orderBy: { processedAt: 'desc' }, take: 250,
    })),
    readMoves ? rows(() => db.redraftRosterMoveHistory.findMany({
      where: { leagueId, season: data.season, source: 'user', createdAt: timestamp },
      select: { id: true, rosterId: true, season: true, week: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: 200,
    })) : [],
    readMoves ? rows(() => db.afRosterMoveHistory.findMany({
      where: { leagueId, season: data.season, source: 'user_save', createdAt: timestamp },
      select: { id: true, rosterId: true, season: true, week: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: 200,
    })) : [],
    rows(() => db.redraftRosterPlayer.findMany({
      where: { rosterId: { in: scope.currentRosterIds }, droppedAt: null },
      select: { rosterId: true, playerId: true, playerName: true, position: true, isKept: true },
    })),
    window.format === 'elimination' && window.phase === 'weekly' ? rows(() => db.guillotineRosterState.findMany({
      where: { leagueId, choppedAt: { not: null } },
      select: { rosterId: true, choppedAt: true, choppedInPeriod: true },
    })) : [],
  ])
  const reversalIds = redraftTrades.map((trade) => trade.id)
  const reversed = reversalIds.length ? await rows(() => db.tradeReversal.findMany({
    where: { leagueId, tradeId: { in: reversalIds } },
    select: { tradeId: true },
  })) : []
  const reversedIds = new Set(reversed.map((trade) => trade.tradeId))
  const playerNames = new Map(data.playerNames)
  const owners = new Map<string, Set<TeamKey>>()
  const events: StoryEvent[] = []
  const genericTeam = new Map<string, TeamKey>()
  for (const roster of generic) {
    const linked = roster.redraftRosterId ? scope.teamForRoster.get(roster.redraftRosterId) : undefined
    const byOwner = 'owner:' + roster.platformUserId
    const team = linked ?? (data.teams.has(byOwner) ? byOwner : data.teams.has('roster:' + roster.id) ? 'roster:' + roster.id : undefined)
    if (team) genericTeam.set(roster.id, team)
  }
  const unavailable = new Set(scope.inactiveTeams)
  const redraftTeam = (rosterId: string) => scope.teamForRoster.get(rosterId)
  for (const chop of chops) {
    const team = genericTeam.get(chop.rosterId) ?? redraftTeam(chop.rosterId)
    if (!team) continue
    unavailable.add(team)
    events.push({
      kind: 'elimination', team, id: chop.rosterId + ':' + chop.choppedInPeriod, at: chop.choppedAt?.getTime() ?? null,
      week: chop.choppedInPeriod, season: data.season, source: 'guillotine_roster_states',
    })
  }
  const active = (team: TeamKey | undefined): team is TeamKey => Boolean(team && data.teams.has(team) && !unavailable.has(team))
  for (const row of currentPlayers) {
    const team = redraftTeam(row.rosterId)
    if (!active(team)) continue
    addOwner(owners, row.playerId, team)
    if (row.playerName?.trim()) playerNames.set(row.playerId, row.playerName.trim())
  }
  for (const roster of generic) {
    const team = genericTeam.get(roster.id)
    if (!active(team) || (roster.redraftRosterId && scope.currentRosterIds.includes(roster.redraftRosterId))) continue
    for (const playerId of getRosterPlayerIds(roster.playerData)) addOwner(owners, String(playerId), team)
  }
  const addPick = (id: string, team: TeamKey, from: TeamKey, season: number, at: number, source: string, pickYear: unknown, round: unknown, pickNumber?: number | null) => {
    if (typeof pickYear !== 'number' || !Number.isInteger(pickYear) || pickYear < season
      || typeof round !== 'number' || !Number.isInteger(round) || round < 1) return
    events.push({ kind: 'picks', id, team, from, season, at, source, pickYear, round, pickNumber: pickNumber ?? undefined })
  }
  for (const trade of redraftTrades) {
    const season = scope.seasonForId.get(trade.seasonId)
    if (season == null || !trade.processedAt || reversedIds.has(trade.id)) continue
    for (const asset of trade.assets) {
      const { playerId } = asset
      const team = redraftTeam(asset.toRosterId)
      const from = redraftTeam(asset.fromRosterId)
      if (!active(team) || !active(from)) continue
      if (asset.assetType === 'draft_pick') {
        addPick(trade.id, team, from, season, trade.processedAt.getTime(), 'redraft_trade_assets', asset.pickSeason, asset.pickRound, asset.pickNumber)
      }
      if (asset.assetType !== 'player' || !playerId) continue
      if (asset.playerName?.trim()) playerNames.set(playerId, asset.playerName.trim())
      events.push({ kind: 'trade', id: trade.id, playerId, team, from, assetCount: trade.assets.length, season,
        at: trade.processedAt.getTime(), source: 'redraft_trade_proposals and redraft_trade_assets' })
    }
  }
  for (const trade of genericTrades) {
    if (!trade.processedAt) continue
    // The generic ledger has timestamps, not a fantasy-season foreign key.
    const year = trade.processedAt.getUTCFullYear()
    const recent = trade.processedAt >= timestamp.gte
    for (const asset of trade.items) {
      const playerId = asset.itemReference
      const team = genericTeam.get(asset.toRosterId)
      const from = genericTeam.get(asset.fromRosterId)
      if (!active(team) || !active(from)) continue
      const metadata = asset.metadata && typeof asset.metadata === 'object' && !Array.isArray(asset.metadata) ? asset.metadata : {}
      if (asset.itemType === 'draft_pick') {
        addPick(trade.id, team, from, recent ? data.season : year, trade.processedAt.getTime(), 'af_league_trade_items', metadata.pickSeason, metadata.pickRound)
      }
      if (asset.itemType !== 'player' || !playerId) continue
      const label = metadata.playerName
      if (typeof label === 'string' && label.trim()) playerNames.set(playerId, label.trim())
      events.push({ kind: 'trade', id: trade.id, playerId, team, from, assetCount: trade.items.length, season: recent ? data.season : year,
        at: trade.processedAt.getTime(), source: 'af_league_trades and af_league_trade_items' })
    }
  }
  for (const claim of claims) {
    const team = redraftTeam(claim.rosterId)
    const season = scope.seasonForId.get(claim.seasonId)
    if (!active(team) || season == null || !claim.processedAt) continue
    if (claim.addPlayerName?.trim()) playerNames.set(claim.addPlayerId, claim.addPlayerName.trim())
    events.push({ kind: 'waiver', id: claim.id, team, playerId: claim.addPlayerId, season, faab: claim.bidAmount ?? undefined,
      at: claim.processedAt.getTime(), source: 'redraft_waiver_claims' })
  }
  for (const waiver of wire) {
    const team = genericTeam.get(waiver.rosterId)
    if (!active(team)) continue
    events.push({ kind: 'waiver', id: waiver.id, team, playerId: waiver.addPlayerId, season: data.season, faab: waiver.faabSpent ?? undefined,
      at: waiver.processedAt.getTime(), source: 'waiver_transactions' })
  }
  const lineup = new Map<string, StoryEvent>()
  for (const [history, resolve, source] of [[moves, redraftTeam, 'redraft_roster_move_history'], [genericMoves, (id: string) => genericTeam.get(id), 'af_roster_move_history']] as const) {
    for (const move of history) {
      const team = resolve(move.rosterId)
      if (!active(team)) continue
      for (const change of readStorylineRoleChanges(move.metadata)) {
        const id = [team, change.playerId, move.week].join(':')
        const at = move.createdAt.getTime()
        if ((lineup.get(id)?.at ?? 0) >= at) continue
        lineup.set(id, { ...change, kind: 'lineup', id, team, season: move.season, week: move.week, at, source })
      }
    }
  }
  for (const event of lineupChangesFromScores(data, unavailable)) if (!lineup.has(event.id)) lineup.set(event.id, event)
  events.push(...lineup.values())
  data.playerNames = playerNames
  await loadLeagueEvidence(db, data, new Map([...scope.teamForRoster, ...genericTeam]), new Map(scope.seasonForId))
  // Use public current rosters, never pending keeper choices or a manager's draft queue.
  if (data.week != null && window.phase === 'weekly') {
    const prior = data.playerWeeks.filter(p => p.starter && p.season === data.season && p.week === data.week! - 1)
    for (const kind of ['keeper', 'defense'] as const) {
      const candidates = currentPlayers.flatMap(r => {
        const team = redraftTeam(r.rosterId)
        if (!active(team) || !r.playerName || (kind === 'keeper' ? !r.isKept :
          data.sport !== 'NFL' || !/^(DL|DB|DE|DT|EDGE|LB|ILB|OLB|CB|S|SS|FS|IDP)$/i.test(r.position))) return []
        const result = prior.find(p => p.playerId === r.playerId && p.team === team)
        return result ? [{ result, name:r.playerName }] : []
      }).sort((a,b) => b.result.points-a.result.points)
      if (!candidates.length) continue
      const { result, name } = candidates[0]
      const team = data.teams.get(result.team)!.name
      const details = { team, player:name, score:String(result.points), week:result.week }
      const source = 'redraft_roster_players / ' + data.sources.playerWeeks
      data.highlights?.push({kind, id:kind+':'+result.week+':'+result.playerId, score:95,
        season:data.season, week:data.week, teams:[result.team], players:[result.playerId], matchup:null,
        facts:Object.entries(details).map(([key,value]) => ({key,value,source})),
        text:(kind === 'keeper' ? 'Keeper watch' : 'IDP spotlight')+' · '+name+' put up '+result.points+' for '+team+' in week '+result.week+'. '+(kind === 'keeper' ? 'Worth the keeper cost?' : 'Who can match that on defense?'),
        spanish:(kind === 'keeper' ? 'Jugador retenido' : 'Defensa individual')+' · '+name+' sumó '+result.points+' para '+team+' en la semana '+result.week+'. ¿Podrá repetirlo?',
      })
    }
  }
  return { events, owners, playerNames: new Map(data.playerNames), table: [...data.table ?? []] }
}

export async function loadImportedStoryEvents(
  db: PrismaClient, data: StoryData, platform: string | null,
  toTeam: (season: number, rosterId: string | number | null | undefined) => TeamKey | null,
  teamRows: readonly TeamRow[],
  unavailable: ReadonlySet<TeamKey>,
  platformLeagueId?: string | null,
): Promise<Base> {
  const leagueId = data.leagueId
  const [facts, rosters, standings, fantrax] = await Promise.all([
    Promise.all([data.season, data.season - 1, data.season - 2, data.season - 3].map((season) => rows(() => db.transactionFact.findMany({
      where: { leagueId, season, type: { in: ['trade', 'waiver', 'waiver_add', 'waiver_claim'] } },
      orderBy: [{ createdAt: 'desc' }, { transactionId: 'asc' }], take: 1200,
      select: { transactionId: true, type: true, season: true, weekOrPeriod: true, playerId: true, rosterId: true, payload: true, createdAt: true },
    })))).then((result) => result.flat()),
    rows(() => db.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true, playerData: true } })),
    data.window?.phase === 'weekly' && ['roto', 'season-points'].includes(data.window.format)
      ? rows(() => db.seasonStandingFact.findMany({ where: { leagueId, season: data.season, rank: { not: null } }, select: { rank: true, teamId: true } }))
      : [],
    platform === 'fantrax' && platformLeagueId
      ? rows(async () => (await readVerifiedFantraxTrades(db, platformLeagueId, data.season,
        teamRows.flatMap(({ externalId, platformUserId }) => externalId ? [{ id: externalId, platformUserId }] : []))) ?? [])
      : [],
  ])
  const validTeam = (season: number, id: string | number) => {
    const key = toTeam(season, id)
    return key && data.teams.has(key) && !unavailable.has(key) ? key : null
  }
  const events = normalizeStoryTransactions(facts, platform, validTeam, true)
  for (const trade of fantrax) {
    if (trade.at > (data.window?.now ?? Date.now())) continue
    const assets = trade.sides.reduce((count, side) => count + side.players.length + (Array.isArray(side.picks) ? side.picks.length : 0), 0)
    for (const side of trade.sides) {
      const team = validTeam(data.season, side.to)
      const from = validTeam(data.season, side.from)
      if (!team || !from || team === from) continue
      const event = { id: trade.id, at: trade.at, week: trade.week, season: data.season, source: 'fantrax_trade_export', from, team }
      for (const playerId of side.players) events.push({ ...event, kind: 'trade', playerId, assetCount: assets })
      for (const value of Array.isArray(side.picks) ? side.picks : []) {
        const pick = object(value)
        const pickYear = Number(pick.season)
        const round = Number(pick.round)
        if (Number.isInteger(pickYear) && pickYear >= data.season && Number.isInteger(round) && round > 0) {
          events.push({ ...event, kind: 'picks', pickYear, round })
        }
      }
    }
  }
  events.push(...lineupChangesFromScores(data, unavailable))
  const owners = new Map<string, Set<TeamKey>>()
  for (const roster of rosters) {
    const team = rosterTeam(roster, teamRows, data)
    if (!team || unavailable.has(team)) continue
    for (const playerId of getRosterPlayerIds(roster.playerData)) addOwner(owners, String(playerId), team)
  }
  const table = standings.flatMap(({ rank, teamId }) => {
    const team = validTeam(data.season, teamId)
    return team && rank != null ? [{ team, rank, source: 'dw_season_standing_facts' }] : []
  })
  return { events, owners, table, playerNames: new Map(data.playerNames) }
}

export async function completeStoryEvidence(db: PrismaClient, data: StoryData, base: Base, platform: string | null = 'manual'): Promise<StoryData> {
  const window = data.window!
  const ownedIds = [...base.owners.keys()]
  const identity = await readStoryPlayerIdentity(db, data.sport, platform, ownedIds, base.playerNames)
  const newsSince = window.now - (window.phase === 'weekly' ? 7 : 30) * 86_400_000
  const [players, news] = await Promise.all([
    (async () => {
      const ids = [...new Set(base.events.flatMap((event) => 'playerId' in event && !base.playerNames.has(event.playerId) ? [event.playerId] : []))]
      return findSportsPlayersForLeague(data.sport, platform, ids, { db }).catch(() => new Map<string, { name: string }>())
    })(),
    identity.ids.length ? rows(() => db.playerNewsRecord.findMany({
      where: { sport: { equals: data.sport, mode: 'insensitive' }, playerId: { in: identity.ids }, fantasyRelevant: true,
        impact: { equals: 'high', mode: 'insensitive' }, publishedAt: { gte: new Date(newsSince), lte: new Date(window.now) } },
      select: { id: true, playerId: true, playerName: true, headline: true, source: true, publishedAt: true },
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 40,
    })) : [],
  ])
  for (const [id, player] of players) {
    const label = player.name?.trim()
    if (label && !base.playerNames.has(id)) base.playerNames.set(id, label)
  }
  const articles = news.length ? await rows(() => db.sportsNews.findMany({
    where: { sport: { equals: data.sport, mode: 'insensitive' }, title: { in: [...new Set(news.map((row) => row.headline))] },
      sourceUrl: { not: null }, publishedAt: { gte: new Date(newsSince - 120_000), lte: new Date(window.now + 120_000) } },
    select: { title: true, source: true, sourceUrl: true, publishedAt: true }, take: 100,
  })) : []
  const seen = new Set<string>()
  for (const row of news) {
    const headline = row.headline.trim()
    const publisher = row.source.trim()
    const playerId = row.playerId && identity.match(row.playerId, row.playerName)
    const teams = playerId ? base.owners.get(playerId) : null
    if (!playerId || !headline || !publisher || teams?.size !== 1 || seen.has(playerId)) continue
    seen.add(playerId)
    if (row.playerName.trim() && !base.playerNames.has(playerId)) base.playerNames.set(playerId, row.playerName.trim())
    const sourceUrl = matchingPublisherUrl(row, articles)
    base.events.push({ ...(sourceUrl ? { sourceUrl } : {}), kind: 'news', team: [...teams][0], playerId, id: row.id, source: 'player_news',
      publisher, headline, at: row.publishedAt.getTime(), season: data.season })
  }
  const specialized = await readFormatStories(db, data, base.owners, base.playerNames, identity)
  const roles = new Set(specialized.flatMap((event) => event.kind === 'world_role' ? [event.playerId] : []))
  const events = base.events.filter((event) => event.kind !== 'news' || !roles.has(event.playerId))
  return { ...data, events: [...events, ...specialized], playerNames: base.playerNames, table: base.table }
}
