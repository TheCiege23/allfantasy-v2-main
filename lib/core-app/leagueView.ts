import { LEAGUE_SORT_OPTIONS, type LeagueSortMode } from '@/lib/league-list/sortLeagues'
import { bracketFilters, type PlayoffFilter } from './playoffFilter'
import type { RailFilter } from './railArrange'

export type LeagueFilters = {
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
  /** `playoffs`: once a sport's playoffs start, the leagues you can win come first. `mine`: your own order. */
  order: 'playoffs' | 'mine'
}
export type NamedLeagueView = { name: string; filters: LeagueFilters }
export type LeagueView = LeagueFilters & { savedViews: NamedLeagueView[] }
export const maxSavedViews = 12
export const maxViewName = 36

export const defaultLeagueView: LeagueView = {
  savedViews: [],
  sort: 'default', full: false, rail: 'all', playoffs: 'all', sport: null, platform: null, favorites: false,
  chip: null, result: 'all', history: false, source: 'all', order: 'playoffs',
}

const choices = {
  sort: LEAGUE_SORT_OPTIONS.map(option => option.value),
  rail: ['all', 'live', 'needs', 'commissioner'],
  playoffs: ['all', 'active', 'inside', 'outside', ...bracketFilters],
  chip: [null, 'needs', 'playing', 'drafting', 'dynasty', 'quiet'],
  result: ['all', 'playing', 'bye', 'out', 'advanced', 'won'],
  source: ['all', 'hosted', 'synced'],
  order: ['playoffs', 'mine'],
}

// Only store display choices. Never store searches, roles, league IDs or counts.
function filterPatch(value: unknown): Partial<LeagueFilters> {
  const patch: Partial<LeagueFilters> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return patch
  for (const [key, v] of Object.entries(value)) {
    if (key === 'savedViews' || !Object.hasOwn(defaultLeagueView, key)) continue
    const valid = key === 'sport' || key === 'platform'
      ? v === null || (typeof v === 'string' && /^[a-z0-9_-]{1,40}$/i.test(v))
      : Object.hasOwn(choices, key)
        ? (choices[key as keyof typeof choices] as unknown[]).includes(v)
        : typeof v === 'boolean'
    if (valid) Object.assign(patch, { [key]: v })
  }
  return patch
}

export function snapshotFilters(view: LeagueView): LeagueFilters {
  const { savedViews: _, ...filters } = view
  return filters
}

export function viewName(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ')
}

export function leagueViewPatch(value: unknown): Partial<LeagueView> {
  const patch: Partial<LeagueView> = filterPatch(value)
  if (!value || typeof value !== 'object' || !('savedViews' in value)) return patch
  const entries = value.savedViews
  if (!Array.isArray(entries) || entries.length > maxSavedViews) return patch
  const saved: NamedLeagueView[] = []
  for (const entry of entries) {
    const name = typeof entry?.name === 'string' ? viewName(entry.name) : ''
    const filters = filterPatch(entry?.filters)
    if (!name || name.length > maxViewName || !Object.keys(filters).length ||
        saved.some(item => item.name.toLowerCase() === name.toLowerCase())) return patch
    saved.push({ name, filters: { ...snapshotFilters(defaultLeagueView), ...filters } })
  }
  return { ...patch, savedViews: saved }
}

export const clearLeagueFilters = {
  rail: 'all', playoffs: 'all', sport: null, platform: null, favorites: false, chip: null,
  result: 'all', history: false, source: 'all',
} as const
