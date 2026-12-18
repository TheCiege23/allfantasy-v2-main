import type { CareerLedgerRow } from '@/lib/rank/careerLedger'
import { winRateOf } from '@/lib/core-app/prestige'
import { SYSTEM_LEAGUE_OWNER_ID } from '@/lib/league-import/systemLeagueOwner'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { computeGMPrestigeScore } from './GMPrestigeCalculator'
import { computeFranchiseValue } from './FranchiseValueResolver'
import type { ManagerFranchiseProfileInput } from './types'

type Result = Pick<CareerLedgerRow, 'userId' | 'key' | 'platform' | 'providerLeagueId' | 'refId' |
  'season' | 'wins' | 'losses' | 'ties' | 'madePlayoffs' | 'completed' | 'wonChampionship' | 'survival'>

export interface FranchiseRecord {
  profile: ManagerFranchiseProfileInput
  wins: number
  losses: number
  ties: number
  leaguesWithGames: number
}

export function isFranchiseManager(id: string): boolean {
  return Boolean(id) && id !== SYSTEM_LEAGUE_OWNER_ID && !isSeatPlaceholderUserId(id)
}

/** The career ledger resolves account ownership and provider precedence before this step. */
export function franchiseRecord(managerId: string, rows: Result[]): FranchiseRecord | null {
  if (!isFranchiseManager(managerId)) return null
  const seasons = new Set<string>()
  const leagues = new Set<string>()
  const played = new Set<string>()
  let wins = 0, losses = 0, ties = 0, titles = 0, playoffs = 0
  for (const row of rows) {
    if (row.userId !== managerId || !row.key || seasons.has(row.key)) continue
    if (![row.wins, row.losses, row.ties].every(n => Number.isSafeInteger(n) && n >= 0)) continue
    const games = row.wins + row.losses + row.ties
    const title = row.completed && row.wonChampionship
    if (!games && !title && !(row.completed && row.survival)) continue
    const leagueId = row.providerLeagueId || row.refId
    if (!leagueId) continue
    const league = JSON.stringify([row.platform, leagueId])
    seasons.add(row.key)
    leagues.add(league)
    if (games) played.add(league)
    if (title) titles++
    if (title || row.madePlayoffs) playoffs++
    wins += row.wins
    losses += row.losses
    ties += row.ties
  }
  if (!seasons.size) return null
  const profile: ManagerFranchiseProfileInput = {
    managerId, totalCareerSeasons: seasons.size, totalLeaguesPlayed: leagues.size,
    championshipCount: titles, playoffAppearances: playoffs,
    careerWinPercentage: winRateOf(wins, losses, ties) ?? 0,
    gmPrestigeScore: 0, franchiseValue: 0,
  }
  profile.gmPrestigeScore = computeGMPrestigeScore(profile)
  profile.franchiseValue = computeFranchiseValue(profile)
  return { profile, wins, losses, ties, leaguesWithGames: played.size }
}

export function franchiseRecords(rowsByUser: Map<string, CareerLedgerRow[]>): FranchiseRecord[] {
  const records: FranchiseRecord[] = []
  for (const [userId, rows] of rowsByUser) {
    const record = franchiseRecord(userId, rows)
    if (record) records.push(record)
  }
  return records
}
