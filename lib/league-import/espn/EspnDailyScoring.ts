import { ESPN_MLB_POINT_KEYS } from './EspnMlbScoring'

// Stat IDs are scoped to ESPN's fantasy game. These are the scoring engine keys
// for counting stats available in the corresponding AllFantasy stat feed.
const pointKeys: Record<string, Record<number, string>> = {
  MLB: ESPN_MLB_POINT_KEYS,
  NBA: {
    0: 'pts', 1: 'blk', 2: 'stl', 3: 'ast', 6: 'reb', 11: 'to',
    13: 'fgm', 14: 'fga', 15: 'ftm', 16: 'fta', 17: 'threes', 37: 'dbl_dbl', 38: 'trpl_dbl',
  },
  NHL: {
    1: 'g_win', 2: 'g_loss', 3: 'g_sa', 4: 'g_ga', 6: 'g_sv', 7: 'g_so', 9: 'g_otl',
    13: 'g', 14: 'a', 15: 'plusminus', 16: 'pts', 17: 'pim', 18: 'ppg', 19: 'ppa', 20: 'shg', 21: 'sha',
    23: 'fow', 24: 'fol', 28: 'hat_trick', 29: 'sog', 31: 'hits', 32: 'blks', 38: 'ppp', 39: 'shp',
  },
}

export function espnDailyPointKey(sport: string, statId: number) {
  return pointKeys[sport]?.[statId]
}

export const ESPN_DAILY_CATEGORY_KEYS: Record<string, Record<number, string>> = {
  NBA: {
    0: 'nba_pts', 1: 'nba_blk', 2: 'nba_stl', 3: 'nba_ast', 6: 'nba_reb', 11: 'nba_to',
    13: 'fgm', 14: 'fga', 15: 'ftm', 16: 'fta', 17: 'nba_3pm', 18: '3pa',
    19: 'nba_fg_pct', 20: 'nba_ft_pct', 21: 'nba_3p_pct', 37: 'dd',
  },
  NHL: {
    0: 'g_start', 1: 'nhl_w', 2: 'g_loss', 3: 'g_sa', 4: 'g_ga', 6: 'g_sv', 7: 'nhl_so', 8: 'g_toi',
    9: 'g_otl', 10: 'nhl_gaa', 11: 'nhl_sv_pct', 13: 'nhl_g', 14: 'nhl_a', 15: 'nhl_pm', 16: 'pts',
    17: 'nhl_pim', 23: 'fow', 24: 'fol', 29: 'nhl_sog', 31: 'nhl_hit', 32: 'nhl_blk', 38: 'nhl_ppp', 39: 'shp',
  },
}
