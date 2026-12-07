/** The existing MLB standard preset uses these point categories. Provider game logs use canonical box keys. */
export const MLB_TOURNAMENT_STAT_KEYS: Readonly<Record<string, string>> = {
  single: 'single', double: 'double', triple: 'triple', home_run: 'hr',
  rbi: 'rbi', run: 'r', walk: 'bb', stolen_base: 'sb', hit_by_pitch: 'hbp', strikeout: 'bat_so',
  innings_pitched: 'ip', earned_runs: 'er', strikeouts_pitched: 'so', save: 'sv', hold: 'hld',
  win: 'w', loss: 'l', quality_start: 'qs',
}

export function mlbTournamentStatGroup(slot: string) {
  return slot === 'P' || slot === 'SP' || slot === 'RP' ? 'pitching' : 'batting'
}
