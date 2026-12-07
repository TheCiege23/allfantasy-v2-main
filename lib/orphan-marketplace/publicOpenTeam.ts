import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import type { PublicReputation } from '@/lib/commish-reputation/reputation'

export const OPEN_TEAM_PAGE_SIZE = 24
export const NON_TEAM_LISTING_ROSTER_IDS = ['commissioner', 'league_finder_invite'] as const
export const OPEN_TEAM_FORMATS = [
  'redraft', 'dynasty', 'keeper', 'best_ball', 'guillotine', 'survivor',
  'survivor_guillotine', 'zombie', 'big_brother', 'devy', 'c2c', 'salary_cap', 'tournament',
] as const

export function isOpenTeamPlaceholder(owner: string): boolean {
  return isOrphanPlatformUserId(owner) || owner.startsWith('open-slot-')
}

export function isOpenTeamListingId(value: string): boolean {
  return /^[a-z\d-]{1,80}$/i.test(value)
}

export function openTeamHref(id: string): string {
  return `/find-league/open-team/${encodeURIComponent(id)}`
}

export type OpenTeamSummary = {
  id: string
  teamName: string
  leagueName: string
  sport: string
  format: string
  platform: string
  record: { wins: number; losses: number; ties: number } | null
}

export type PublicOpenTeam = OpenTeamSummary & {
  leagueId: string
  rosterId: string
  season: number
  seasonsOnFile: number
  leagueSize: number | null
  scoringFormat: string | null
  scoringRules: { label: string; points: number }[]
  rosterSlots: { label: string; count: number }[]
  players: { name: string; position: string | null; team: string | null }[]
  playerCount: number
  picks: { season: number; round: number; acquired: boolean }[]
  pickCoverage: 'complete' | 'recorded' | 'unavailable'
  commissionerLevel: number | null
  commissionerReputation: PublicReputation | null
  averageManagerLevel: number | null
  ratedManagers: number
}
