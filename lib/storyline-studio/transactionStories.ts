import { isCompletedTrade, isFinalTransactionStatus } from '@/lib/league-import/transactionFinality'
import type { StoryEvent, TeamKey } from './types'

export type TransactionRow = {
  transactionId: string
  type: string
  season: number | null
  weekOrPeriod: number | null
  playerId: string | null
  rosterId: string | null
  payload: unknown
  createdAt: Date
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function ids(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  return values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
}

function eventTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

type WarehouseGroup = {
  season: number
  week: number | null
  at: number | null
  trade: boolean
  adds: Map<string, Set<TeamKey>>
  drops: Map<string, Set<TeamKey>>
  faab: Map<TeamKey, number>
  picks: Map<string, unknown>
}

/** Normalize both the per-roster Sleeper rows and the entry-per-player provider rows. */
export function normalizeStoryTransactions(
  rows: readonly TransactionRow[],
  platform: string | null,
  toTeam: (season: number, rosterId: string) => TeamKey | null,
  includePicksAlongsidePlayers = false,
): StoryEvent[] {
  const groups = new Map<string, WarehouseGroup>()
  for (const row of rows) {
    if (row.season == null) continue
    const meta = record(row.payload)
    const status = typeof meta.status === 'string' ? meta.status : null
    const trade = row.type === 'trade'
    if (trade ? !isCompletedTrade(platform, status)
      : !['waiver', 'waiver_add', 'waiver_claim'].includes(row.type) || !isFinalTransactionStatus(status) || platform === 'fantrax') continue
    if (meta.immutableLifecycleSnapshot === true) continue
    const providerId = meta.sleeperTransactionId ?? meta.espnTransactionId ?? meta.yahooTransactionId ?? meta.mflTransactionId
      ?? meta.fleaflickerTransactionId ?? meta.fantraxTransactionId ?? meta.providerTransactionId ?? row.transactionId
    const id = [row.season, trade ? 'trade' : 'waiver', String(providerId)].join(':')
    const group: WarehouseGroup = groups.get(id) ?? {
      season: row.season, week: row.weekOrPeriod, at: null, trade,
      adds: new Map(), drops: new Map(), faab: new Map(), picks: new Map(),
    }
    groups.set(id, group)
    group.week ??= row.weekOrPeriod
    const explicitAt = eventTime(meta.statusUpdatedAt) ?? eventTime(meta.createdAt)
    // Sleeper's fact insertion date can be the date old history was backfilled.
    const at = explicitAt ?? (platform === 'sleeper' ? null : row.createdAt.getTime())
    if (at != null && Number.isFinite(at)) group.at = Math.max(group.at ?? at, at)
    if (!row.rosterId) continue
    const team = toTeam(row.season, row.rosterId)
    if (!team) continue
    const add = (map: WarehouseGroup['adds'], playerId: string, teamKey: TeamKey) => {
      const set = map.get(playerId) ?? new Set()
      set.add(teamKey)
      map.set(playerId, set)
    }
    for (const player of ids(meta.adds)) add(group.adds, player, team)
    for (const player of ids(meta.drops)) if (trade) add(group.drops, player, team)
    if (row.playerId && ['add', 'obtained', 'added', 'in'].includes(String(meta.direction))) {
      add(group.adds, row.playerId, team)
      if (trade && typeof meta.fromRosterId === 'string') {
        const from = toTeam(row.season, meta.fromRosterId)
        if (from) add(group.drops, row.playerId, from)
      }
    }
    if (trade && row.playerId && ['drop', 'sent', 'removed', 'out'].includes(String(meta.direction))) add(group.drops, row.playerId, team)
    for (const pick of Array.isArray(meta.draftPicks) ? meta.draftPicks : []) group.picks.set(JSON.stringify(pick), pick)
    if (meta.assetType === 'draft_pick') group.picks.set(row.transactionId, meta)
    const bid = meta.waiverBid ?? meta.bidAmount ?? meta.faabBid
    if (!trade && typeof bid === 'number' && Number.isFinite(bid) && bid > 0) group.faab.set(team, bid)
  }
  const result: StoryEvent[] = []
  for (const [id, group] of groups) {
    if (group.trade && (includePicksAlongsidePlayers || group.adds.size === 0)) {
      for (const value of group.picks.values()) {
        const pick = record(value)
        const fromId = pick.previous_owner_id ?? pick.fromRosterId
        const toId = pick.owner_id ?? pick.toRosterId
        const from = fromId == null ? null : toTeam(group.season, String(fromId))
        const team = toId == null ? null : toTeam(group.season, String(toId))
        const pickYear = Number(pick.season ?? pick.pickSeason)
        const round = Number(pick.round ?? pick.pickRound)
        if (!from || !team || from === team || !Number.isInteger(pickYear) || pickYear < group.season || !Number.isInteger(round) || round < 1) continue
        result.push({ id, kind: 'picks', from, team, pickYear, round, season: group.season, week: group.week, at: group.at, source: 'dw_transaction_facts' })
      }
    }
    for (const [playerId, teams] of group.adds) {
      if (teams.size !== 1) continue
      const [team] = teams
      const common = { id, team, playerId, season: group.season, week: group.week, at: group.at, source: 'dw_transaction_facts' }
      if (!group.trade) {
        result.push({ ...common, id: id + ':' + playerId, kind: 'waiver', faab: group.faab.get(team) })
        continue
      }
      const formerTeams = group.drops.get(playerId)
      if (formerTeams?.size !== 1) continue
      const [from] = formerTeams
      if (from !== team) result.push({ ...common, kind: 'trade', from, assetCount: group.adds.size + group.picks.size })
    }
  }
  return result
}
