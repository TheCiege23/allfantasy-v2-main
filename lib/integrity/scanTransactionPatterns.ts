import 'server-only'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { incidentWatermark, newPatternEvents, patternIncidentId, patternScope, type IncidentWatermark } from './patternIncidents'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { findSportsPlayersForLeague } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import { isFinalTransactionStatus } from '@/lib/league-import/transactionFinality'
import { normalizeStoryTransactions } from '@/lib/storyline-studio/transactionStories'
import { readVerifiedFantraxTrades } from '@/lib/league-import/fantrax/readVerifiedTrades'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { notifyCommissionerOfFlag } from './integrityNotifier'
import { object } from '@/lib/core-app/commissioner/parityWorkflow'
import { findTransactionPatterns, matchWaiverHandoffs, type IntegrityTransfer, type WaiverActivity } from './transactionPatterns'

const DAY = 86_400_000
export const TRANSACTION_PATTERN_PROVIDERS = ['sleeper', 'espn', 'yahoo', 'mfl', 'fleaflicker', 'fantrax']
export function hasPatternProvider(platform: string | null) {
  return isNativePlatform(platform) || TRANSACTION_PATTERN_PROVIDERS.includes(String(platform).toLowerCase())
}

export async function scanTransactionPatterns(leagueId: string, now = new Date()) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { season: true, platform: true, platformLeagueId: true, sport: true, leagueType: true, leagueVariant: true, settings: true,
    teams: { select: { id: true, legacyRosterId: true, platformUserId: true, externalId: true, teamName: true } },
  } })
  if (!league || !hasPatternProvider(league.platform)) return { written: 0, transfers: 0, releasesAndClaims: 0, supported: false }
  const native = isNativePlatform(league.platform)
  const range = { gte: new Date(now.getTime() - 32 * DAY), lte: now }
  const latestSeason = native ? await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, season: true } }) : null
  const season = latestSeason?.season ?? league.season
  if (season == null) return { written: 0, transfers: 0, releasesAndClaims: 0, supported: false }
  const byId = new Map(league.teams.map((team) => [team.id, team]))
  const external = new Map(league.teams.map((team) => [team.externalId, team.id]))
  const direct = new Map(league.teams.flatMap((team) => team.legacyRosterId ? [[team.legacyRosterId, team.id] as const] : []))
  const picksByTrade = new Map<string, Map<string, string>>()
  function pick(trade: string, from: string, to: string, year: number, round: number) {
    const sender = byId.get(from)?.teamName
    const receiver = byId.get(to)?.teamName
    if (!sender || !receiver || !Number.isInteger(year) || year < season! || !Number.isInteger(round) || round < 1) return
    const entries = picksByTrade.get(trade) ?? new Map()
    const text = sender + ' sent a ' + year + ' round ' + round + ' pick to ' + receiver + '.'
    entries.set(text, text)
    picksByTrade.set(trade, entries)
  }
  const budgetsByTrade = new Map<string, string[]>()
  const trades: IntegrityTransfer[] = []
  const waivers: WaiverActivity[] = []
  function waiver(id: string, team: string, add: string | null, drop: string | null, at: number) {
    if (add) waivers.push({ id: id + ':add', player: add, at, roster: team, kind: 'claim' })
    if (drop) waivers.push({ id: id + ':drop', player: drop, at, roster: team, kind: 'drop' })
  }
  if (native) {
    const [generic, nativeTrades, redraftTrades, wire, claims, reversals] = await Promise.all([
      prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true, platformUserId: true } }),
      prisma.afLeagueTrade.findMany({ where: { leagueId, status: 'processed', processedAt: range },
        select: { id: true, processedAt: true, items: { select: { itemType: true, itemReference: true, fromRosterId: true, toRosterId: true } } } }),
      latestSeason ? prisma.redraftTradeProposal.findMany({ where: { leagueId, seasonId: latestSeason.id, status: 'accepted', processedAt: range },
        select: { id: true, processedAt: true, assets: { select: { assetType: true, playerId: true, fromRosterId: true, toRosterId: true, pickSeason: true, pickRound: true } } } }) : [],
      prisma.waiverTransaction.findMany({ where: { leagueId, processedAt: range }, select: {
        id: true, rosterId: true, processedAt: true, addPlayerId: true, dropPlayerId: true,
      } }),
      latestSeason ? prisma.redraftWaiverClaim.findMany({ where: { leagueId, seasonId: latestSeason.id, status: 'approved', processedAt: range }, select: {
        id: true, rosterId: true, processedAt: true, addPlayerId: true, dropPlayerId: true,
      } }) : [],
      prisma.tradeReversal.findMany({ where: { leagueId, reversedAt: { gte: range.gte } }, select: { tradeId: true } }),
    ])
    const reversed = new Set(reversals.map((row) => row.tradeId))
    for (const roster of generic) {
      const owners = league.teams.filter((team) => team.platformUserId === roster.platformUserId)
      const team = direct.get(roster.id) ?? external.get(roster.id) ??
        (roster.redraftRosterId ? external.get(roster.redraftRosterId) : undefined) ?? (owners.length === 1 ? owners[0].id : undefined)
      if (!team) continue
      direct.set(roster.id, team)
      if (roster.redraftRosterId) direct.set(roster.redraftRosterId, team)
    }
    function transfer(id: string, fromId: string, toId: string, player: string | null, at: Date | null) {
      const from = direct.get(fromId)
      const to = direct.get(toId)
      if (from && to && player && at) trades.push({ id, from, to, player, at: at.getTime(), kind: 'trade' })
    }
    const nativePickIds = [...new Set(nativeTrades.filter((trade) => !reversed.has(trade.id)).flatMap((trade) =>
      trade.items.flatMap((item) => item.itemType === 'draft_pick' && item.itemReference ? [item.itemReference] : [])))]
    const nativePicks = nativePickIds.length ? await prisma.futureDraftPick.findMany({
      where: { leagueId, id: { in: nativePickIds } }, select: { id: true, pickSeason: true, round: true },
    }) : []
    const pickById = new Map(nativePicks.map((item) => [item.id, item]))
    for (const trade of nativeTrades) {
      if (reversed.has(trade.id)) continue
      for (const asset of trade.items) {
        if (asset.itemType === 'player') transfer(trade.id, asset.fromRosterId, asset.toRosterId, asset.itemReference, trade.processedAt)
        if (asset.itemType !== 'draft_pick' || !asset.itemReference) continue
        const entry = pickById.get(asset.itemReference)
        if (entry) pick(trade.id, direct.get(asset.fromRosterId) ?? '', direct.get(asset.toRosterId) ?? '', entry.pickSeason, entry.round)
      }
    }
    for (const trade of redraftTrades) {
      if (reversed.has(trade.id)) continue
      for (const asset of trade.assets) {
        if (asset.assetType === 'player') transfer(trade.id, asset.fromRosterId, asset.toRosterId, asset.playerId, trade.processedAt)
        if (asset.assetType === 'draft_pick' && asset.pickSeason != null && asset.pickRound != null) {
          pick(trade.id, direct.get(asset.fromRosterId) ?? '', direct.get(asset.toRosterId) ?? '', asset.pickSeason, asset.pickRound)
        }
      }
    }
    for (const row of [...wire, ...claims]) {
      const team = direct.get(row.rosterId)
      if (team && row.processedAt) waiver(row.id, team, row.addPlayerId, row.dropPlayerId, row.processedAt.getTime())
    }
  } else if (league.platform?.toLowerCase() === 'fantrax') {
    const verified = league.platformLeagueId
      ? await readVerifiedFantraxTrades(prisma, league.platformLeagueId, season, league.teams, range)
      : null
    for (const trade of verified ?? []) {
      for (const side of trade.sides) {
        for (const player of side.players) trades.push({ id: trade.id, kind: 'trade', from: side.from, to: side.to, at: trade.at, player })
        for (const asset of Array.isArray(side.picks) ? side.picks : []) {
          const raw = object(asset)
          pick(trade.id, side.from, side.to, Number(raw.season), Number(raw.round))
        }
        if (side.budget != null && side.budget > 0) {
          const budget = budgetsByTrade.get(trade.id) ?? []
          budget.push(byId.get(side.from)?.teamName + ' sent ' + side.budget + ' in waiver budget to ' + byId.get(side.to)?.teamName + '.')
          budgetsByTrade.set(trade.id, budget)
        }
      }
    }
  } else {
    const facts = await prisma.transactionFact.findMany({ where: { leagueId, season, type: { in: ['trade', 'waiver', 'waiver_add', 'waiver_drop', 'waiver_claim', 'free_agent', 'drop'] }, createdAt: { gte: range.gte } },
      orderBy: { createdAt: 'desc' }, take: 2500,
      select: { transactionId: true, type: true, season: true, weekOrPeriod: true, playerId: true, rosterId: true, payload: true, createdAt: true } })
    const normalized = normalizeStoryTransactions(facts, league.platform, (_, id) => external.get(id) ?? null, true)
    for (const move of normalized) {
      if (move.kind === 'trade' && move.at != null) trades.push({ ...move, kind: 'trade', to: move.team, player: move.playerId, at: move.at })
      if (move.kind === 'picks' && move.at != null) pick(move.id, move.from, move.team, move.pickYear, move.round)
    }
    for (const fact of facts) {
      const team = fact.rosterId ? external.get(fact.rosterId) : undefined
      const raw = object(fact.payload)
      if (!team || fact.type === 'trade' || !isFinalTransactionStatus(typeof raw.status === 'string' ? raw.status : null)) continue
      const rawDate = raw.statusUpdatedAt ?? raw.createdAt
      const at = typeof rawDate === 'string' ? Date.parse(rawDate) : league.platform === 'sleeper' ? NaN : fact.createdAt.getTime()
      if (!Number.isFinite(at)) continue
      const claim = ['waiver', 'waiver_add', 'waiver_claim'].includes(fact.type)
      const providerId = String(raw.sleeperTransactionId ?? raw.providerTransactionId ?? raw.espnTransactionId ?? raw.yahooTransactionId ?? raw.mflTransactionId ?? raw.fleaflickerTransactionId ?? raw.fantraxTransactionId ?? fact.transactionId)
      const adds = claim && Array.isArray(raw.adds) ? raw.adds.filter((id): id is string => typeof id === 'string') : []
      const drops = Array.isArray(raw.drops) ? raw.drops.filter((id): id is string => typeof id === 'string') : []
      if (fact.playerId && (fact.type === 'drop' || fact.type === 'waiver_drop' || raw.direction === 'drop')) drops.push(fact.playerId)
      if (claim && fact.playerId && ['add', 'added', 'obtained'].includes(String(raw.direction))) adds.push(fact.playerId)
      for (const player of new Set(adds)) waiver(providerId + ':' + player, team, player, null, at)
      for (const player of new Set(drops)) waiver(providerId + ':' + player, team, null, player, at)
    }
  }
  const unique = new Map(waivers.map((row) => [[row.id, row.roster, row.player, row.kind].join('|'), row]))
  const patterns = findTransactionPatterns([...trades, ...matchWaiverHandoffs([...unique.values()], 2 * DAY)], now.getTime() - 30 * DAY, now.getTime())
  const playerIds = [...new Set(patterns.flatMap((item) => item.events.map((event) => event.player)))]
  const players = playerIds.length && league.sport
    ? await findSportsPlayersForLeague(league.sport, league.platform, playerIds)
    : new Map<string, { name: string }>()
  const playerLabel = (id: string) => players.get(id)?.name?.trim() || null
  const format = [league.leagueType, league.leagueVariant].join(' ')
  const [contracts, keeper, roto] = await Promise.all([
    native && playerIds.length && /salary.cap/i.test(format) ? prisma.playerContract.findMany({
      where: { leagueId, playerId: { in: playerIds }, status: 'active' },
      select: { playerId: true, salary: true, rosterId: true },
    }) : [],
    latestSeason && playerIds.length && /keeper/i.test(format) ? prisma.keeperRecord.findMany({
      where: { leagueId, seasonId: latestSeason.id, playerId: { in: playerIds }, lockedAt: { not: null } },
      select: { playerId: true, rosterId: true, costRound: true, costAuctionValue: true },
    }) : [],
    patterns.length && weeklyFormat(league) === 'roto' ? latestSeason ? prisma.redraftRoster.findMany({
      where: { seasonId: latestSeason.id, pointsFor: { gt: 0 }, playoffSeed: { not: null } },
      select: { id: true, playoffSeed: true, pointsFor: true },
    }).then((rows) => rows.map((row) => ({ id: direct.get(row.id) ?? external.get(row.id), rank: row.playoffSeed, points: row.pointsFor })))
      : prisma.seasonStandingFact.findMany({
        where: { leagueId, season, rank: { not: null } }, select: { teamId: true, rank: true, pointsFor: true },
      }).then((rows) => rows.map((row) => ({ id: external.get(row.teamId), rank: row.rank, points: row.pointsFor }))) : [],
  ])
  let written = 0
  for (const item of patterns) {
    const first = byId.get(item.from)
    const second = byId.get(item.to)
    if (!first || !second) continue
    const scope = patternScope(leagueId, season, item)
    const count = new Set(item.events.map((row) => row.id)).size
    const summary = item.kind === 'directional_trades'
      ? first.teamName + ' sent players to ' + second.teamName + ' in ' + count + ' recent trades. Most recorded player transfers between these teams went in the same direction.'
      : second.teamName + ' claimed several different players shortly after ' + first.teamName + ' released them.'
    const ids = new Set(item.events.map((event) => event.player))
    const participants = new Set([first.id, second.id])
    const playerName = (id: string) => playerLabel(id) ?? 'Player ' + id
    const facts = [
      ...new Set(item.events.flatMap((event) => [...picksByTrade.get(event.id)?.values() ?? [], ...budgetsByTrade.get(event.id) ?? []])),
      ...contracts.filter((entry) => ids.has(entry.playerId) && participants.has(direct.get(entry.rosterId) ?? '')).map((entry) =>
        playerName(entry.playerId) + ' carries a current cap salary of ' + entry.salary + '.'),
      ...keeper.filter((entry) => ids.has(entry.playerId) && participants.has(direct.get(entry.rosterId) ?? '')).flatMap((entry) => {
        const cost = entry.costRound != null ? 'round ' + entry.costRound : entry.costAuctionValue != null ? String(entry.costAuctionValue) + ' in auction budget' : null
        return cost ? [playerName(entry.playerId) + ' has a locked keeper cost of ' + cost + '.'] : []
      }),
      ...roto.filter((entry) => entry.id && participants.has(entry.id)).map((entry) =>
        (byId.get(entry.id!)?.teamName ?? 'Team') + ' is rank ' + entry.rank + ' with ' + entry.points + ' roto points in the recorded standings.'),
    ].slice(0, 20)
    const affectedRosterIds = [first.externalId, second.externalId]
    const affectedTeamNames = [first.teamName, second.teamName]
    const created = await prisma.$transaction(async (tx) => {
      // A manual scan and the scheduled scan can process the same pair together.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`
      const [latest] = await tx.$queryRaw<{ id: string; status: string; createdAt: Date; evidenceJson: Prisma.JsonValue }[]>`
        SELECT id, status, "createdAt", "evidenceJson" FROM integrity_flags
        WHERE "leagueId" = ${leagueId} AND "flagType" = 'collusion'
          AND (id = ${scope} OR "evidenceJson"->>'patternScope' = ${scope})
        ORDER BY "createdAt" DESC, id DESC LIMIT 1 FOR UPDATE`
      const stored = object(latest?.evidenceJson)
      const saved = object(stored.watermark)
      const oldEvents = Array.isArray(stored.events) ? stored.events.map(object) : []
      const watermark: IncidentWatermark | null = !latest ? null : {
        at: typeof saved.at === 'number' ? saved.at : latest.createdAt.getTime(),
        ids: Array.isArray(saved.ids) ? saved.ids.filter((id): id is string => typeof id === 'string')
          : oldEvents.flatMap((event) => typeof event.id === 'string' ? [event.id] : []),
      }
      // Preserve reviewed cases. A new case needs activity recorded after the prior evidence.
      const open = latest?.status === 'open'
      if (!newPatternEvents(item.events, watermark, !open).length) return null
      const nextWatermark = incidentWatermark(item.events, watermark ?? undefined)
      const evidenceJson: Prisma.InputJsonObject = {
        ...(open && latest ? latest.evidenceJson as Prisma.InputJsonObject : {}),
        reviewModel: 'transaction-pattern', patternScope: scope, watermark: nextWatermark,
        team1: { rosterId: first.externalId, teamName: first.teamName },
        team2: { rosterId: second.externalId, teamName: second.teamName }, pattern: item.kind, formatContext: facts,
        redFlags: [summary, 'Review the dates and transaction history before drawing a conclusion.'],
        events: [...item.events].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).slice(0, 25).map((ev) => ({
          id: ev.id, playerId: ev.player, at: new Date(ev.at).toISOString(), player: playerLabel(ev.player),
        })),
        ...(open && typeof stored.previousIncidentId === 'string' ? { previousIncidentId: stored.previousIncidentId } :
          !open && latest ? { previousIncidentId: latest.id } : {}),
      }
      const data = { affectedRosterIds, affectedTeamNames, summary, evidenceJson }
      if (latest && open) {
        const recent = Array.isArray(evidenceJson.events) ? evidenceJson.events : []
        const before = Array.isArray(stored.events) ? stored.events as Prisma.InputJsonObject[] : []
        const combined = new Map([...before, ...recent].map((event) => {
          const row = object(event)
          return [JSON.stringify([row.id, row.playerId]), row as Prisma.InputJsonObject]
        }))
        const events = [...combined.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 25)
        await tx.integrityFlag.update({ where: { id: latest.id }, data: { ...data, evidenceJson: { ...evidenceJson, events } } })
        return null
      }
      const id = patternIncidentId(scope, nextWatermark)
      await tx.integrityFlag.create({ data: {
        ...data, id, leagueId, flagType: 'collusion', status: 'open', severity: 'medium', aiConfidence: 0, tradeTransactionId: id,
      } })
      return id
    })
    if (created) {
      written += 1
      await notifyCommissionerOfFlag(created).catch(() => {})
    }
  }
  return { written, transfers: trades.length, releasesAndClaims: unique.size, supported: true }
}

export const TRANSACTION_SCAN_ACTION = 'commissioner_transaction_scan'

export async function recordTransactionScan(leagueId: string, result: Awaited<ReturnType<typeof scanTransactionPatterns>>, now: Date, userId?: string) {
  if (!result.supported) return
  const id = userId ? undefined : 'scan_' + createHash('sha256').update(leagueId + ':' + now.toISOString().slice(0, 10)).digest('hex').slice(0, 27)
  await prisma.leagueAuditLog.createMany({ skipDuplicates: true, data: [{
    id, leagueId, userId: userId ?? null, actionType: TRANSACTION_SCAN_ACTION, entityType: 'integrity',
    createdAt: now, afterState: result,
  }] })
}

export async function scanDueTransactionPatterns(now = new Date(), budgetMs = 5000) {
  const end = Date.now() + budgetMs
  const since = new Date(now.getTime() - DAY)
  const due = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM leagues l
    JOIN league_integrity_settings s ON s."leagueId" = l.id AND s."collusionMonitoringEnabled" = true
    WHERE (l.platform IS NULL OR LOWER(l.platform) IN ('manual', 'native', 'allfantasy', 'af', ${Prisma.join(TRANSACTION_PATTERN_PROVIDERS)}))
      AND (l.status IN ('in_season', 'active', 'playoffs') OR (l.status IS NULL AND l."lifecycleState"::text IN ('in_season', 'playoffs')))
      AND NOT EXISTS (
        SELECT 1 FROM automation_locks p WHERE p."lockKey" = 'transaction-pattern-plan:' || l.id AND p."expiresAt" > ${now}
      )
      AND NOT EXISTS (
        SELECT 1 FROM audit_logs a WHERE a."leagueId" = l.id AND a."actionType" = ${TRANSACTION_SCAN_ACTION} AND a."userId" IS NULL AND a."createdAt" >= ${since}
      )
    ORDER BY l."updatedAt" DESC, l.id LIMIT 24`
  const { checkLeagueCommissionerEntitlement } = await import('./leagueEntitlement')
  let scanned = 0
  let flags = 0
  let failed = 0
  let checked = 0
  for (const { id } of due) {
    if (Date.now() >= end || scanned >= 4) break
    checked += 1
    try {
      if (!(await checkLeagueCommissionerEntitlement(id))) {
        const lockKey = 'transaction-pattern-plan:' + id
        const expiresAt = new Date(now.getTime() + 4 * 60 * 60 * 1000)
        await prisma.automationLock.upsert({ where: { lockKey }, create: { lockKey, owner: 'integrity-plan-check', expiresAt }, update: { expiresAt } })
        continue
      }
      const result = await scanTransactionPatterns(id, now)
      if (result.supported && Date.now() < end - 800) {
        const league = await prisma.league.findUnique({ where: { id }, select: { platform: true } })
        if (league?.platform?.toLowerCase() === 'yahoo') {
          const { scanYahooTradeHistory } = await import('./scanImportedTrades')
          await scanYahooTradeHistory(id, now, end)
        }
      }
      await recordTransactionScan(id, result, now)
      scanned += 1
      flags += result.written
    } catch (error) {
      failed += 1
      console.warn('[transaction-patterns] scan failed', id, error instanceof Error ? error.message : String(error))
    }
  }
  return { scanned, flags, failed, budgetStopped: checked < due.length }
}
