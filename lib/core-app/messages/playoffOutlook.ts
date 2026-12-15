import { defineMessages } from '@/lib/i18n/messages'

export const playoffOutlookMessages = defineMessages({
  en: {
    title: 'Playoff odds',
    confidence: 'Limited confidence',
    playoffs: 'Make playoffs',
    champion: 'Win title',
    through: (week: number) => `Through Week ${week}`,
    live: ' · Excludes live scores',
    why: 'Why these odds?',
    sample: (record: string, mean: string, played: number, spots: number, teams: number) =>
      `Your team is ${record} and averaged ${mean} points over ${played} weeks. ${spots} of ${teams} teams qualify.`,
    model: (remaining: number) =>
      `We simulated the remaining ${remaining} regular-season ${remaining === 1 ? 'week' : 'weeks'} and playoffs 10,000 times using your schedule and how much each team's scores varied. Injuries and lineup changes are excluded.`,
    median: 'Includes the weekly game against the league median.',
  },
  es: {
    title: 'Probabilidades de playoffs',
    confidence: 'Confianza limitada',
    playoffs: 'Clasificar',
    champion: 'Ganar el título',
    through: week => `Hasta la semana ${week}`,
    live: ' · Sin marcadores en vivo',
    why: '¿Por qué?',
    sample: (record, mean, played, spots, teams) =>
      `Tu equipo va ${record} y promedia ${mean} puntos en ${played} semanas. Clasifican ${spots} de ${teams} equipos.`,
    model: remaining =>
      `Simulamos 10.000 veces ${remaining === 1 ? 'la última semana' : 'las ' + remaining + ' semanas restantes'} y los playoffs según el calendario y la variación de puntos de cada equipo. No incluimos lesiones ni cambios de alineación.`,
    median: 'Incluye el partido contra la mediana.',
  },
})
