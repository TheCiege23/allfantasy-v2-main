import 'server-only'

import { prisma } from '@/lib/prisma'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { readScoringType } from '@/lib/category-scoring/leagueScoringType'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'
import { isDailyFormSport, scoreFormBlob } from '@/lib/projections/dailySportForm'
import { readDailySportForm } from '@/lib/projections/dailySportFormStore'
import { getPlayerGameLockStateForAutoCoach } from '@/lib/autocoach/playerGameLock'
import { definiteInactive, freshAutoSubsEvidence } from './nativeAutoSubsPolicy'
import { chooseChimmyBackup, type ChimmyCandidate } from './nativeAutoSubsChimmyPick'

type Evidence = { id: string; name: string; position: string | null; team: string | null; status: string | null; source: string; fetchedAt: Date; expiresAt: Date }
type Lock = Awaited<ReturnType<typeof getPlayerGameLockStateForAutoCoach>>

/** Chimmy's picks are offered where the per-game projection exists: the daily-form sports. */
export function chimmyPicksAvailable(sport: string | null | undefined): boolean {
  return isDailyFormSport(sport)
}

/** Per-game points under this league's scoring for roster ids, from the stored form blob. Empty when unknown. */
async function perGameFor(sport: string, settings: unknown, ids: string[], now: Date): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!ids.length || readScoringType(settings).mode !== 'points') return out
  const scorer = buildLeagueStatScorer({ sport, settings })
  const blob = scorer ? await readDailySportForm(prisma, sport, now).catch(() => null) : null
  if (!scorer || !blob) return out
  const scored = scoreFormBlob(blob, scorer)
  const bridge = await bridgeRosterIdsToGameLogIds(prisma as never, [sport], ids).catch(() => null)
  for (const gameLogId of bridge?.gameLogIds ?? []) {
    const rosterId = bridge!.rosterIdFor(gameLogId)
    const perGame = scored.get(gameLogId)?.perGame
    if (rosterId && perGame != null && !out.has(rosterId)) out.set(rosterId, perGame)
  }
  return out
}

/**
 * The slots Chimmy fills this sweep: slot index -> bench roster id. Only a slot with NO manual backup, whose starter
 * is confirmed inactive on fresh evidence and whose game has not started. A manual backup always wins.
 */
export async function planChimmyBackups(args: {
  league: { sport: string; season: number; settings: unknown }
  starters: readonly string[]
  labels: readonly (string | undefined)[]
  benchIds: readonly string[]
  manualBackups: Readonly<Record<string, string>>
  players: ReadonlyMap<string, Evidence>
  now?: Date
}): Promise<Record<string, string>> {
  const sport = String(args.league.sport).toUpperCase()
  if (!chimmyPicksAvailable(sport)) return {}
  const now = args.now ?? new Date()
  const n = now.getTime()
  const outSlots = args.starters.flatMap((id, index) => {
    const out = args.players.get(id)
    if (args.manualBackups[String(index)] || !out || !args.labels[index]) return []
    return definiteInactive(out.status) && freshAutoSubsEvidence(out, n) ? [{ index, out }] : []
  })
  if (outSlots.length === 0) return {}

  const lockArgs = { sport, leagueSeason: args.league.season, leagueSettings: args.league.settings }
  const locks = new Map<string, Promise<Lock>>()
  const lockFor = (team: string | null) => {
    const key = String(team ?? '')
    if (!locks.has(key)) locks.set(key, getPlayerGameLockStateForAutoCoach({ ...lockArgs, teamAbbr: team, nowUtc: now }))
    return locks.get(key)!
  }
  const bench = args.benchIds.flatMap((id) => {
    const p = args.players.get(id)
    return p ? [{ id, p }] : []
  })
  const perGame = await perGameFor(sport, args.league.settings, bench.map((b) => b.id), now)
  const candidates: ChimmyCandidate[] = await Promise.all(
    bench.map(async ({ id, p }) => {
      const lock = await lockFor(p.team)
      return {
        rosterPlayerId: id, position: p.position, status: p.status, source: p.source, fetchedAt: p.fetchedAt, expiresAt: p.expiresAt,
        perGame: perGame.get(id) ?? null,
        game: { scheduleKnown: lock.scheduleKnown, lockedBecauseGameStarted: lock.lockedBecauseGameStarted, nextKickoffUtc: lock.nextKickoffUtc ?? null },
      }
    }),
  )
  const dailyLineup = isDailyLineupScoringEnabled(args.league.settings, sport)
  const taken = new Set(Object.values(args.manualBackups))
  const picks: Record<string, string> = {}
  for (const { index, out } of outSlots) {
    const outLock = await lockFor(out.team)
    if (!outLock.scheduleKnown || outLock.lockedBecauseGameStarted || !outLock.nextKickoffUtc || outLock.nextKickoffUtc.getTime() <= n) continue
    const pick = chooseChimmyBackup({ slotLabel: args.labels[index]!, sport, outGameAt: outLock.nextKickoffUtc, dailyLineup, candidates, taken, now: n })
    if (pick) {
      picks[String(index)] = pick
      taken.add(pick)
    }
  }
  return picks
}
