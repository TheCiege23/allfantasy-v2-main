import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The words the AF manager score writes about itself (lib/core-app/rankingsEngine.ts): each part's name,
 * its measured value, what it was measured over, and how the value became credit.
 *
 * The engine builds its English from `en` here, so there is one copy of every sentence. Spanish is
 * written from the same numbers by lib/core-app/rankingsScoreText.ts. Figures arrive already formatted
 * by the engine, so a part never reads as a different number in another language.
 */
const es = countIn('es')

export const rankingsScoreMessages = defineMessages({
  en: {
    winRate_label: 'Win rate',
    winRate_value: (raw: string, adjusted: string) => `${raw} (adjusted ${adjusted})`,
    winRate_short: (adjusted: string) => `${adjusted} adjusted`,
    winRate_basis: (games: number, seasons: number) => `${games.toLocaleString()} games in ${seasons} league-seasons`,
    winRate_explain: (prior: number, floor: string, ceiling: string) =>
      `Counted per game, then blended with ${prior} games at .500 to limit the influence of a short record. ${floor} earns nothing and ${ceiling} earns full credit.`,

    scoring_label: 'Scoring',
    scoring_value: (index: string) => `${index} index`,
    scoring_basis: (games: number) =>
      games > 0
        ? `${games.toLocaleString()} games with points and a comparable format`
        : 'No league-season with recorded points has a comparable format group yet',
    scoring_explain: (cohort: number, floor: number, ceiling: number) =>
      `Points per game against the average AllFantasy team in the same sport, season, scoring, superflex/TE-premium setting and best-ball flag (100 = average; a group needs ${cohort} teams). ${floor} earns nothing and ${ceiling} earns full credit.`,

    titles_label: 'Titles vs. field',
    titles_value: (won: number, expected: string) => `${won} won vs ${expected} expected`,
    titles_short: (won: number, expected: string) => `${won} vs ${expected} expected`,
    titles_basis: (seasons: number) => `${seasons} completed league-seasons`,
    titles_explain: (span: number) =>
      `Each completed league offers a 1-in-N title, so a 14-team title counts for more than an 8-team one. Matching the expectation earns half credit; ${span}× earns full credit.`,

    playoffs_label: 'Playoffs vs. cut',
    playoffs_value: (made: number, expected: string) => `${made} berths vs ${expected} expected`,
    playoffs_short: (made: number, expected: string) => `${made} vs ${expected} expected`,
    playoffs_basis: (seasons: number) => `${seasons} completed league-seasons with a known playoff cut`,
    playoffs_explain: (span: number) =>
      `Judged against each league's own cut — 4 of 12 is harder than 6 of 10. Matching the expectation earns half credit; ${span}× earns full credit.`,

    survival_label: 'Survival',
    survival_value: (share: string) => `${share} of scoring periods survived`,
    survival_basis: (seasons: number) => `${seasons} elimination league-seasons`,
    survival_explain: 'Each completed Guillotine or Survivor season is scored by the share of its verified scoring periods you survived.',

    /** Why a leaderboard cannot be shown yet, keyed by `BoardKey`. */
    unavailable_drafters:
      'Draft grades are stored per league roster, with no link back to an AllFantasy account. Ranking drafters across accounts needs that link before the board can be trusted.',
    unavailable_active: 'Activity scoring needs per-manager chat, trade and waiver counts, which are not being recorded yet.',
  },
  es: {
    winRate_label: '% de victorias',
    winRate_value: (raw, adjusted) => `${raw} (ajustado: ${adjusted})`,
    winRate_short: (adjusted) => `${adjusted} ajustado`,
    winRate_basis: (games, seasons) =>
      `${es(games, 'partido', 'partidos')} en ${es(seasons, 'temporada de liga', 'temporadas de liga')}`,
    winRate_explain: (prior, floor, ceiling) =>
      `Se cuenta por partido y luego se mezcla con ${prior} partidos a .500, para limitar el peso de un récord corto. ${floor} no suma nada y ${ceiling} suma el máximo.`,

    scoring_label: 'Anotación',
    scoring_value: (index) => `índice ${index}`,
    scoring_basis: (games) =>
      games > 0
        ? `${es(games, 'partido', 'partidos')} con puntos y un formato comparable`
        : 'Ninguna temporada de liga con puntos registrados tiene todavía un grupo de formato comparable',
    scoring_explain: (cohort, floor, ceiling) =>
      `Puntos por partido frente al equipo promedio de AllFantasy con el mismo deporte, temporada, puntuación, superflex o TE premium y best ball (100 = promedio; un grupo necesita ${cohort} equipos). ${floor} no suma nada y ${ceiling} suma el máximo.`,

    titles_label: 'Títulos frente a lo esperado',
    titles_value: (won, expected) => `${es(won, 'ganado', 'ganados')} (se esperaban ${expected})`,
    titles_short: (won, expected) => `${won} (se esperaban ${expected})`,
    titles_basis: (seasons) => es(seasons, 'temporada de liga completa', 'temporadas de liga completas'),
    titles_explain: (span) =>
      `Cada liga completa ofrece un título de 1 entre N, así que ganar entre 14 equipos cuenta más que ganar entre 8. Igualar lo esperado suma la mitad; ${span}× suma el máximo.`,

    playoffs_label: 'Playoffs frente al corte',
    playoffs_value: (made, expected) => `${es(made, 'presencia', 'presencias')} (se esperaban ${expected})`,
    playoffs_short: (made, expected) => `${made} (se esperaban ${expected})`,
    playoffs_basis: (seasons) =>
      `${es(seasons, 'temporada de liga completa', 'temporadas de liga completas')} con un corte de playoffs conocido`,
    playoffs_explain: (span) =>
      `Se mide con el corte de cada liga: 4 de 12 es más difícil que 6 de 10. Igualar lo esperado suma la mitad; ${span}× suma el máximo.`,

    survival_label: 'Supervivencia',
    survival_value: (share) => `${share} de los periodos de puntuación superados`,
    survival_basis: (seasons) => es(seasons, 'temporada de liga de eliminación', 'temporadas de liga de eliminación'),
    survival_explain:
      'Cada temporada completa de Guillotina o Survivor se puntúa según la parte de sus periodos verificados que se superó.',

    unavailable_drafters:
      'Las calificaciones de los drafts se guardan por plantilla de liga, sin un vínculo con una cuenta de AllFantasy. Clasificar a los mejores en el draft entre cuentas necesita ese vínculo para que la tabla sea fiable.',
    unavailable_active:
      'La puntuación de actividad necesita contar los mensajes, los intercambios y los reclamos de cada mánager, y todavía no se registran.',
  },
})
