/**
 * Formats the create screens list but the single-league form does not create.
 *
 * Each one is a LINK, never a catalog concept: the catalog (options-catalog-seed-data.ts) is the
 * list `POST /api/leagues` accepts, and a format here cannot be made by that request.
 *
 *  - Tournament is several leagues feeding one bracket, built on its own screen.
 *
 * King of the Hill used to be listed here as "Coming soon". Its engine shipped (lib/king-of-the-hill/),
 * so it is a catalog concept now and the form creates it.
 *
 * The quick flow and the wizard's Basics step both read this list, so they cannot disagree.
 */
export type FormatLinkId = 'tournament'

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
]

export function formatLinkCopy(link: FormatLink, language: string): { title: string; hint: string } {
  return link.copy[language === 'es' ? 'es' : 'en']
}

export function comingSoonLabel(language: string): string {
  return language === 'es' ? 'Próximamente' : 'Coming soon'
}
