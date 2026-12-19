import { LEAGUE_SORT_OPTIONS, type LeagueSortMode } from '@/lib/league-list/sortLeagues'
import { bracketFilters, type PlayoffFilter } from './playoffFilter'
import type { RailFilter } from './railArrange'

export type LeagueView = {
  sort: LeagueSortMode
  full: boolean
  rail: RailFilter
  playoffs: PlayoffFilter
  sport: string | null
  platform: string | null
  favorites: boolean
  chip: 'needs' | 'playing' | 'drafting' | 'dynasty' | 'quiet' | null
  result: 'all' | 'playing' | 'bye' | 'out' | 'advanced' | 'won'
  history: boolean
  source: 'all' | 'hosted' | 'synced'
}
export const defaultLeagueView: LeagueView = {
  sort: 'default', full: false, rail: 'all', playoffs: 'all', sport: null, platform: null, favorites: false,
  chip: null, result: 'all', history: false, source: 'all',
}

const choices = {
  sort: LEAGUE_SORT_OPTIONS.map(option => option.value),
  rail: ['all', 'live', 'needs', 'commissioner'],
  playoffs: ['all', 'active', 'inside', 'outside', ...bracketFilters],
  chip: [null, 'needs', 'playing', 'drafting', 'dynasty', 'quiet'],
  result: ['all', 'playing', 'bye', 'out', 'advanced', 'won'],
  source: ['all', 'hosted', 'synced'],
}

// Only store display choices. Never store searches, roles, league IDs or counts.
export function leagueViewPatch(value: unknown): Partial<LeagueView> {
  const patch: Partial<LeagueView> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return patch
  for (const [key, v] of Object.entries(value)) {
    if (!Object.hasOwn(defaultLeagueView, key)) continue
    const valid = key === 'sport' || key === 'platform'
      ? v === null || (typeof v === 'string' && /^[a-z0-9_-]{1,40}$/i.test(v))
      : Object.hasOwn(choices, key)
        ? (choices[key as keyof typeof choices] as unknown[]).includes(v)
        : typeof v === 'boolean'
    if (valid) Object.assign(patch, { [key]: v })
  }
  return patch
}

export const clearLeagueFilters = {
  rail: 'all', playoffs: 'all', sport: null, platform: null, favorites: false, chip: null,
  result: 'all', history: false, source: 'all',
} as const
