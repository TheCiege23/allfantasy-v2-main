import { DEFAULT_ENGINE_WEAPONS, getZombieSportConfig } from './sportRulesConfig'

/**
 * One Zombie ruleset for every supported sport: the Whisperer Ambush schedule picker and the
 * 2025 item engine (serums +10 vs Zombies, top-two weapons, one-time bomb, two-serum revival at
 * week end) used to be NFL-only. Sport differences live in the schedule (weeks vs scoring periods),
 * lock times (lib/redraft/lineupLock) and the score scale used to earn weapons.
 */
export const ZOMBIE_POLICY_SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const
export type ZombiePolicySport = (typeof ZOMBIE_POLICY_SPORTS)[number]

/** `RedraftSeason.sport` stores NCAAF as `NCAAFB`; everything else uses the plain code. */
export function normalizeZombieSport(sport: string | null | undefined): ZombiePolicySport | null {
  const key = String(sport ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '')
  const mapped = key === 'NCAAFB' || key === 'CFB' ? 'NCAAF' : key === 'CBB' ? 'NCAAB' : key === 'EPL' || key === 'MLS' ? 'SOCCER' : key
  return (ZOMBIE_POLICY_SPORTS as readonly string[]).includes(mapped) ? mapped as ZombiePolicySport : null
}

export const isZombiePolicySport = (sport: string | null | undefined) => normalizeZombieSport(sport) != null

/** Scoring-period word shown in UI copy. */
export function zombiePeriodLabel(sport: string | null | undefined): 'Week' | 'Matchweek' {
  return normalizeZombieSport(sport) === 'SOCCER' ? 'Matchweek' : 'Week'
}

/**
 * Weapons are earned from unboosted score bands written on the NFL scale (Knife 100 … Bomb 120).
 * Other sports score on different scales, so the bands are multiplied by the sport's knife line
 * relative to NFL's 100 (NBA 900 → ×9, NHL 45 → ×0.45). Bonus values (+4 … +35) stay as the rules state.
 */
export function weaponScaleForSport(sport: string | null | undefined): number {
  const key = normalizeZombieSport(sport)
  if (!key || key === 'NFL') return 1
  const cfg = getZombieSportConfig(key)
  const knife = cfg.engineWeapons?.knifeScore ?? cfg.weaponThresholds.find(w => w.type === 'weapon_knife')?.minPoints ?? DEFAULT_ENGINE_WEAPONS.knifeScore
  return knife > 0 ? Math.round((knife / 100) * 10000) / 10000 : 1
}
