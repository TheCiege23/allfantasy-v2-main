/**
 * Where an imported league's season stands on the platform that hosts it.
 *
 * 🛑 `League.lifecycleState` SAYS NOTHING ABOUT AN IMPORTED LEAGUE (2026-12-24). No import and no sync writes it, so all
 * 1,212 imported leagues on production hold the column's default, `in_season`. A league that had not drafted yet
 * (`status: 'pre_draft'`, 15 of them) was therefore told "The season is still being played" and could not switch to
 * AllFantasy at all. The host's own word is `status`; the lifecycle is read only when the status does not settle it.
 */
import { nflImportSeason } from '@/lib/league-import/nflImportSeason'

export type HostSeasonPhase = 'not_started' | 'playing' | 'over' | 'unknown'

const PLAYING = new Set(['in_season', 'playoffs', 'post_season', 'postseason', 'drafting'])

export function hostSeasonPhase(league: { status?: string | null; lifecycleState?: string | null; platform?: string | null; sport?: string | null; season?: number | null }): HostSeasonPhase {
  const status = String(league.status ?? '').trim().toLowerCase()
  const lifecycle = String(league.lifecycleState ?? '').trim().toLowerCase()
  if (status === 'complete') return 'over'
  if (status === 'pre_draft') return 'not_started'
  // Older Fleaflicker imports have no status, even for an archived season.
  if (!status && league.platform === 'fleaflicker' && league.sport === 'NFL' &&
      league.season != null && league.season >= 2000 && league.season < nflImportSeason()) return 'over'
  if (PLAYING.has(status) || PLAYING.has(lifecycle)) return 'playing'
  return 'unknown'
}

/** `League.settings.nativeConversion` key: the last season the league played on its old platform. */
export const PLAYED_ON_HOST_THROUGH = 'playedOnHostThrough'

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** True for a season the league finished on its old platform before it switched: AllFantasy has nothing to score in it. */
export function seasonPlayedOnHost(settings: unknown, season: number): boolean {
  const through = record(record(settings).nativeConversion)[PLAYED_ON_HOST_THROUGH]
  return typeof through === 'number' && season <= through
}
