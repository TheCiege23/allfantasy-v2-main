import type { PrismaClient } from '@prisma/client'
import { namedIn, twoPointTryOf, type PbpGame, type PbpPlayer } from './rollingInsightsPlayByPlay'

type Plays = Record<string, Record<string, number>>
const prefix = (season: number, week: number) => 'nfl:rule-plays:' + season + ':' + week + ':'

/** A fresh derivation from the full game. No cursor deltas, inferred player IDs or inferred kick lengths. */
export function nflPointPlays(game: PbpGame): Plays {
  const lines: Plays = {}
  const add = (player: PbpPlayer | undefined, stat: string, length?: number | null) => {
    if (!player?.id || length === null) return
    if (length !== undefined && (!Number.isInteger(length) || length < 0 || length > 109)) return
    const row = lines[String(player.id)] ??= {}
    const key = length === undefined ? stat : stat + '_at_' + length
    row[key] = (row[key] ?? 0) + 1
  }
  for (const play of new Map(game.plays.map(p => [p.sequence, p])).values()) {
    if (play.isReversed || /\bno play\b/i.test(play.description)) continue
    const unique = (role: string) => {
      const players = play.players.filter(p => p.role === role)
      return players.length === 1 ? players[0] : undefined
    }
    const blocked = /\bblocked by\s+([^,;()]+)/i.exec(play.description)
    if (blocked) {
      const defenders = play.players.filter(p => p.role === 'defender' && namedIn(blocked[1]!, p.name))
      if (defenders.length === 1) {
        if (play.event === 'field_goal') add(defenders[0], 'idp_blk_fg')
        else if (play.event === 'punt') add(defenders[0], 'idp_blk_punt')
        else if (/extra point|PAT\b/i.test(play.description)) add(defenders[0], 'idp_blk_xp')
      }
    }
    if (play.event === 'field_goal') {
      const yards = /\b(\d{1,2})[ -]*(?:yd|yard)s?\.?\s+(?:field goal|FG)\b/i.exec(play.description)
      if (yards && (play.kickSuccessful != null || blocked || /\b(?:no good|missed|is good)\b/i.test(play.description))) {
        const made = play.kickSuccessful ?? (!blocked && /\bis good\b/i.test(play.description))
        add(unique('kicker'), made ? 'fgm' : 'fgmiss', Number(yards[1]))
      }
    }
    if (!play.isTouchdown || play.isReturned || play.yardsGained == null || twoPointTryOf(play)) continue
    if (play.event === 'pass') {
      add(unique('passer'), 'pass_td', play.yardsGained)
      add(unique('receiver'), 'rec_td', play.yardsGained)
    } else if (play.event === 'run') add(unique('rusher'), 'rush_td', play.yardsGained)
  }
  return lines
}

/** Cache per game so simultaneous games cannot overwrite one another. */
export async function saveNflPointPlays(db: PrismaClient, game: PbpGame,
  meta: { season: number | null; week: number | null; seasonType?: string | null }) {
  if (!meta.season || !meta.week || (meta.seasonType && meta.seasonType !== 'regular')) return
  const cacheKey = prefix(meta.season, meta.week) + game.gameId
  const data = nflPointPlays(game)
  const expiresAt = new Date(Date.now() + 120 * 86400000)
  await db.sportsDataCache.upsert({
    where: { cacheKey }, update: { data, expiresAt }, create: { cacheKey, data, expiresAt },
  })
}

/** Use only a unique, explicit crosswalk. A partial game cannot replace a complete weekly count. */
export async function addNflPointPlays(db: PrismaClient, season: number, week: number, stats: Map<string, Record<string, number>>) {
  if (!stats.size) return
  const games = await db.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: prefix(season, week) }, expiresAt: { gt: new Date() } }, select: { data: true },
  })
  const lines = new Map<string, Record<string, number> | null>()
  for (const game of games) for (const [id, row] of Object.entries((game.data ?? {}) as Plays)) {
    lines.set(id, lines.has(id) ? null : row)
  }
  if (!lines.size) return
  const players = await db.playerIdentityMap.findMany({
    where: { sport: 'NFL', rollingInsightsId: { in: [...lines.keys()] } }, select: { rollingInsightsId: true, sleeperId: true },
  })
  const ids = new Map<string, string | null>()
  for (const { rollingInsightsId: id, sleeperId } of players) if (id) ids.set(id, ids.has(id) ? null : sleeperId)
  for (const [id, player] of ids) {
    const target = player && stats.get(player)
    const line = lines.get(id)
    if (!target || !line) continue
    for (const [key, value] of Object.entries(line)) {
      if (!Number.isFinite(value) || key in target) continue
      const stat = key.split('_at_')[0]!
      const block = stat.startsWith('idp_blk_')
      const parent = block ? 'idp_blk_kick' : stat === 'fgmiss' ? 'fg_miss' : stat
      const total = Object.entries(line).reduce((n, [k, count]) => n + (k.startsWith(block ? 'idp_blk_' : stat + '_at_') ? count : 0), 0)
      if (target[parent] === total) target[key] = value
    }
  }
}
