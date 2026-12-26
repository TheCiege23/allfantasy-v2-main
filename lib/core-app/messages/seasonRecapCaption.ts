import { defineMessages } from '@/lib/i18n/messages'

/**
 * The season-recap caption Career Share falls back to when Chimmy cannot write one
 * (lib/social-sharing/AchievementShareGenerator.ts). It is posted by the reader as
 * their own words, so each part is said only when the recap holds that fact.
 */
export const seasonRecapCaptionMessages = defineMessages({
  en: {
    title: (season: number | null) => (season == null ? 'My fantasy season' : `My ${season} fantasy season`),
    lead: (season: number | null, league: string | null) =>
      `My ${season == null ? '' : `${season} `}season${league ? ` in ${league}` : ''} on AllFantasy`,
    record: (record: string) => `${record} record`,
    rank: (rank: number) => `#${rank} in the standings`,
    trades: (n: number) => `${n} ${n === 1 ? 'trade' : 'trades'}`,
    titles: (n: number) => `${n} career ${n === 1 ? 'title' : 'titles'}`,
    cta: 'Join the action on AllFantasy',
  },
  es: {
    title: (season) => (season == null ? 'Mi temporada de fantasy' : `Mi temporada ${season} de fantasy`),
    lead: (season, league) =>
      `Mi temporada${season == null ? '' : ` ${season}`}${league ? ` en ${league},` : ''} en AllFantasy`,
    record: (record) => `récord de ${record}`,
    rank: (rank) => `puesto ${rank} en la clasificación`,
    trades: (n) => `${n} ${n === 1 ? 'intercambio' : 'intercambios'}`,
    titles: (n) => `${n} ${n === 1 ? 'título' : 'títulos'} en mi trayectoria`,
    cta: 'Únete a la acción en AllFantasy',
  },
})
