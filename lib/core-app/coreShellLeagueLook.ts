/**
 * What the /core shell needs to wear a league's skin: the league TYPE's own colours and art, and the
 * skin its commissioner picked. The /league/[id] page works out the same three from its league
 * (LeagueShell.tsx), through the same functions — nothing is decided here.
 *
 * WHICH skin shows (the commissioner's, the viewer's own, or none) is `resolveShownSkin`
 * (lib/league/personalSkin.ts); the shell calls it, because the "Show league skins" switch lives on
 * the device.
 */
import { leagueConceptArtUrl, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import {
  LEAGUE_SKIN_COPY,
  redraftSkinSport,
  resolveLeagueSkin,
  type LeagueSkin,
  type LeagueSkinFields,
  type RedraftSkinSport,
} from '@/lib/league/leagueTypeSkin'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'

export type CoreShellLeagueLook = {
  /** `data-league-skin`: the league type's colours. */
  type: LeagueSkin
  /** `data-league-sport`: redraft is coloured by sport. */
  sport: RedraftSkinSport | null
  /** The concept's own art, for the skin to restyle. */
  artUrl: string
  /** The commissioner's pick, or null. */
  picked: LeagueCustomSkin | null
  name: string
  /** "Pirate", "Redraft · NFL". */
  typeLabel: string
}

type LookLeague = LeagueSkinFields & { name?: string | null; sport?: unknown; settings?: unknown }

export function coreShellLeagueLook(
  league: LookLeague | null | undefined,
  picked: LeagueCustomSkin | null,
): CoreShellLeagueLook | null {
  if (!league) return null
  const type = isZombieLeagueLike(league) ? 'zombie' : resolveLeagueSkin(league)
  const label = LEAGUE_SKIN_COPY[type].label
  return {
    type,
    sport: type === 'redraft' ? redraftSkinSport(league.sport) : null,
    artUrl: leagueConceptArtUrl(league as Parameters<typeof leagueConceptArtUrl>[0]),
    picked,
    name: league.name?.trim() || label,
    typeLabel: type === 'redraft' ? `${label} · ${String(league.sport ?? 'NFL').toUpperCase()}` : label,
  }
}
