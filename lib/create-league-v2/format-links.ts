/**
 * Formats the create screens list but the single-league form does not create.
 *
 * Each one is a LINK, never a catalog concept: the catalog (options-catalog-seed-data.ts) is the
 * list `POST /api/leagues` accepts, and neither of these can be made by that request.
 *
 *  - Tournament is several leagues feeding one bracket, built on its own screen.
 *  - King of the Hill has no engine yet. Its alias creates a plain redraft league, so a card that
 *    created one would promise crown rules nothing runs. It links to its preview page instead and
 *    says "Coming soon". When the engine ships, move it into the catalog and delete it here.
 *
 * The quick flow and the wizard's Basics step both read this list, so they cannot disagree.
 */
export type FormatLinkId = 'tournament' | 'king_of_the_hill'

export type FormatLink = {
  id: FormatLinkId
  href: string
  /** True when the format cannot be created yet: the tile carries a "Coming soon" badge. */
  comingSoon: boolean
  poster: string
  copy: Record<'en' | 'es', { title: string; hint: string }>
}

export const FORMAT_LINKS: readonly FormatLink[] = [
  {
    id: 'tournament',
    href: '/tournament-hub/new',
    comingSoon: false,
    poster: '/league-type-tournament.png',
    copy: {
      en: { title: 'Tournament', hint: 'Several leagues, one bracket. Set up on its own screen.' },
      es: { title: 'Torneo', hint: 'Varias ligas, un solo bracket. Se configura en su propia pantalla.' },
    },
  },
  {
    id: 'king_of_the_hill',
    href: '/formats/king-of-the-hill',
    comingSoon: true,
    poster: '/specialty/koth/banner.svg',
    copy: {
      en: { title: 'King of the Hill', hint: 'One manager wears the crown. Everyone else plays to take it.' },
      es: { title: 'King of the Hill', hint: 'Un mánager lleva la corona. Los demás juegan para quitársela.' },
    },
  },
]

export function formatLinkCopy(link: FormatLink, language: string): { title: string; hint: string } {
  return link.copy[language === 'es' ? 'es' : 'en']
}

export function comingSoonLabel(language: string): string {
  return language === 'es' ? 'Próximamente' : 'Coming soon'
}
