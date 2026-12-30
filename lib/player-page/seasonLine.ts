import type { PlayerPageMessages } from '@/lib/i18n/player-page-copy'
import { resolveSeasonState, type SeasonState } from '@/lib/import-os/season'

/**
 * Four numbers of a player's season, chosen by what his position does. Pure.
 *
 * Read from the season totals the card already loads. A number the feed did not send is left out, never
 * printed as zero, so a player can show three numbers or none.
 */
export type SeasonLine = { label: keyof PlayerPageMessages; value: string }

type Stats = Record<string, unknown>

function num(stats: Stats, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = stats[key]
    if (value === null || value === undefined || value === '') continue
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

const whole = (n: number | null): string | null => (n === null ? null : n.toLocaleString('en-US', { maximumFractionDigits: 1 }))
const per = (total: number | null, games: number | null): string | null => (total === null || !games ? null : (total / games).toFixed(1))

/** ".286": baseball and hockey print a rate without its leading zero. */
function rate(part: number | null, all: number | null, digits: number): string | null {
  if (part === null || !all) return null
  return (part / all).toFixed(digits).replace(/^0/, '')
}

const PASSER = /^QB$/
const RUNNER = /^(RB|HB|FB)$/
const CATCHER = /^(WR|TE)$/
const KICKER = /^(K|PK)$/
const DEFENDER = /^(DL|DE|DT|NT|EDGE|LB|ILB|OLB|MLB|DB|CB|S|SS|FS)$/

export function gamesPlayed(stats: Stats): number | null {
  return num(stats, 'games_played', 'gamesPlayed')
}

export function seasonLines(sport: string, position: string | null | undefined, stats: Stats): SeasonLine[] {
  const code = String(position ?? '').trim().toUpperCase()
  const games = gamesPlayed(stats)
  const line = (label: keyof PlayerPageMessages, value: string | null): SeasonLine | null => (value === null ? null : { label, value })
  const said = (rows: Array<SeasonLine | null>): SeasonLine[] => {
    const kept = rows.filter((r): r is SeasonLine => r !== null)
    return kept.length > 1 ? kept : []
  }
  const first = line('statGames', whole(games))

  if (sport === 'NFL') {
    if (PASSER.test(code)) {
      return said([
        first,
        line('statPassYards', whole(num(stats, 'passing_yards'))),
        line('statPassTds', whole(num(stats, 'passing_touchdowns'))),
        line('statPassInts', whole(num(stats, 'passing_interceptions'))),
      ])
    }
    if (RUNNER.test(code)) {
      return said([
        first,
        line('statRushYards', whole(num(stats, 'rushing_yards'))),
        line('statRushTds', whole(num(stats, 'rushing_touchdowns'))),
        line('statCatches', whole(num(stats, 'receptions'))),
      ])
    }
    if (CATCHER.test(code)) {
      return said([
        first,
        line('statCatches', whole(num(stats, 'receptions'))),
        line('statRecYards', whole(num(stats, 'receiving_yards'))),
        line('statRecTds', whole(num(stats, 'receiving_touchdowns'))),
      ])
    }
    if (KICKER.test(code)) {
      return said([
        first,
        line('statFieldGoals', whole(num(stats, 'field_goals_made'))),
        line('statLongField', whole(num(stats, 'field_goals_long'))),
        line('statExtraPoints', whole(num(stats, 'extra_points_made'))),
      ])
    }
    if (DEFENDER.test(code)) {
      return said([
        first,
        line('statTackles', whole(num(stats, 'tackles'))),
        line('statSacks', whole(num(stats, 'sacks'))),
        line('statInterceptions', whole(num(stats, 'interceptions'))),
      ])
    }
    return []
  }

  if (sport === 'NBA') {
    return said([
      first,
      line('statPoints', per(num(stats, 'points'), games)),
      line('statRebounds', per(num(stats, 'total_rebounds'), games)),
      line('statAssistsPer', per(num(stats, 'assists'), games)),
    ])
  }

  if (sport === 'NHL') {
    if (code === 'G') {
      return said([
        first,
        line('statWins', whole(num(stats, 'win'))),
        line('statSaves', whole(num(stats, 'saves'))),
        line('statSavePct', rate(num(stats, 'saves'), num(stats, 'shots_against'), 3)),
      ])
    }
    return said([
      first,
      line('statGoals', whole(num(stats, 'goals'))),
      line('statAssists', whole(num(stats, 'assists'))),
      line('statShots', whole(num(stats, 'shots_on_goal'))),
    ])
  }

  if (sport === 'MLB') {
    if (/^(P|SP|RP)$/.test(code)) {
      return said([
        first,
        line('statWins', whole(num(stats, 'pitching.W'))),
        line('statStrikeouts', whole(num(stats, 'pitching.K'))),
        line('statEra', num(stats, 'pitching.ERA')?.toFixed(2) ?? null),
      ])
    }
    return said([
      first,
      line('statHomeRuns', whole(num(stats, 'batting.HR'))),
      line('statRbi', whole(num(stats, 'batting.RBI'))),
      line('statAverage', rate(num(stats, 'batting.H'), num(stats, 'batting.AB'), 3)),
    ])
  }
  return []
}

/** The season being played now, or the last one: football, basketball and hockey seasons start in a year and end in the next. */
export function currentSeason(sport: string, now: Date): number {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1
  if (sport === 'MLB') return month < 3 ? year - 1 : year
  return month < 8 ? year - 1 : year
}

/** Where the sport is in its year, from the one calendar the rest of the app reads. */
export function seasonState(sport: string, now: Date): SeasonState {
  return resolveSeasonState({ sport, now }).state
}

/**
 * True while games that count are being played, so "so far" is still true.
 *
 * ⚠ `currentSeason` CANNOT ANSWER THIS. It names the season whose numbers are the newest, and in December that is
 * still baseball's 2026, two months after the World Series: the card read "This season so far" about a season that
 * was over.
 */
export function seasonInProgress(sport: string, now: Date): boolean {
  const state = seasonState(sport, now)
  return state === 'regular_season' || state === 'postseason'
}

/** Months (1 to 12) late enough in a season that "no game on record" says something about the player. */
const UNDERWAY: Record<string, readonly number[]> = {
  NFL: [10, 11, 12, 1],
  NBA: [12, 1, 2, 3, 4, 5, 6],
  NHL: [11, 12, 1, 2, 3, 4, 5, 6],
  MLB: [5, 6, 7, 8, 9, 10],
}

export function seasonUnderway(sport: string, now: Date): boolean {
  return UNDERWAY[sport]?.includes(now.getUTCMonth() + 1) ?? false
}

/** "2026-27" for the sports that name a season by both years, "2026" for football and baseball. */
export function seasonName(sport: string, season: string): string {
  const start = Number(season)
  if ((sport !== 'NBA' && sport !== 'NHL') || !Number.isInteger(start)) return season
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}
