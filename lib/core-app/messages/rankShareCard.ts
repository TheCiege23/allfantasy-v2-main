import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The Rankings share image (components/core-app/rankings/RankShareCard.tsx, `?design=rank`).
 *
 * `board_*` and `metric_*` are keyed by `BoardKey`, `part_*` and `value_*` by the score component's
 * key, `type_*` and `format_*` by the filter's value. The English of those is the engine's own text
 * (lib/core-app/rankingsEngine.ts); __tests__/rank-share-card-spanish.test.tsx holds the two equal.
 *
 * Other people read the image, so Spanish never says «tú». Level and rank names ("Proven Starter")
 * stay English, as everywhere else in the app.
 */
const es = countIn('es')

export const rankShareCardMessages = defineMessages({
  en: {
    eyebrow: (scope: string) => `ALLFANTASY RANKING · ${scope.toUpperCase()}`,
    scopeGlobal: 'AllFantasy community',
    scopePortfolio: 'Across my imported leagues',
    unnamed: 'Manager',
    level: (level: number, name: string, tier: string) => `Level ${level} ${name} · ${tier} tier`,
    rankOf: (of: number, board: string) => `of ${of} ranked managers · ${board}`,

    managerScore: 'AF manager score',
    notMeasured: 'Score not measured',
    scoreLine: (score: string) => `AF manager score ${score} / 100`,
    sample: (seasons: number, games: number) => `${seasons} league-seasons · ${games.toLocaleString('en-US')} games`,
    confidence: (level: 'low' | 'medium' | 'high', filters: string) => `${level} confidence · ${filters}`,

    board_overall: 'Overall',
    board_titles: 'Titles',
    board_winRate: 'Win %',
    board_scoring: 'Scoring',
    board_playoffs: 'Playoffs',
    board_prestige: 'GM prestige',
    board_drafters: 'Best drafters',
    board_active: 'Most active',
    metric_overall: 'AF manager score, 0–100',
    metric_titles: 'Titles above the field’s expectation',
    metric_winRate: 'Adjusted win rate',
    metric_scoring: 'Points index vs. same-format teams',
    metric_playoffs: 'Berths vs. each league’s cut',
    metric_prestige: 'Career prestige, 0–100',
    metric_drafters: 'Draft grade',
    metric_active: 'Activity score',

    source: 'WHERE THE SCORE COMES FROM',
    part_winRate: 'Win rate',
    part_scoring: 'Scoring',
    part_titles: 'Titles vs. field',
    part_playoffs: 'Playoffs vs. cut',
    part_survival: 'Survival',
    value_winRate: (pct: string) => `${pct} adjusted`,
    value_scoring: (index: string) => `${index} index`,
    value_titles: (won: number, expected: string) => `${won} vs ${expected} expected`,
    value_playoffs: (made: number, expected: string) => `${made} vs ${expected} expected`,

    allLeagues: 'All leagues',
    unnamedLeague: 'Unnamed league',
    type_redraft: 'Redraft',
    type_keeper: 'Keeper',
    type_dynasty: 'Dynasty',
    type_bestball: 'Best ball',
    type_guillotine: 'Guillotine',
    type_survivor: 'Survivor',
    format_ppr: 'PPR',
    format_half: 'Half PPR',
    format_standard: 'Standard',
    format_superflex: 'Superflex',
    format_te_premium: 'TE premium',

    unknownDate: 'unknown',
    dates: (imported: string, calculated: string) =>
      `Newest import ${imported} · calculated ${calculated} · titles and berths judged against each league’s field size and playoff cut`,
    method: 'Win rate per game · scoring against same-format teams · method in Rankings → How ranking works',
    maker: 'AllFantasy.ai · a Brown Pig LLC product',
  },
  es: {
    eyebrow: (scope) => `CLASIFICACIÓN DE ALLFANTASY · ${scope.toUpperCase()}`,
    scopeGlobal: 'Comunidad de AllFantasy',
    scopePortfolio: 'En todas mis ligas importadas',
    unnamed: 'Mánager',
    level: (level, name, tier) => `Nivel ${level} ${name} · rango ${tier}`,
    rankOf: (of, board) => `de ${es(of, 'mánager clasificado', 'mánagers clasificados')} · ${board}`,

    managerScore: 'Puntuación AF',
    notMeasured: 'Puntuación sin medir',
    scoreLine: (score) => `Puntuación AF: ${score} / 100`,
    sample: (seasons, games) =>
      // The column is narrow: when it wraps, the number stays with its word.
      `${es(seasons, 'temporada de liga', 'temporadas de liga')} · ${es(games, 'partido', 'partidos').replace(' ', '\u00a0')}`,
    confidence: (level, filters) => `Confianza ${{ low: 'baja', medium: 'media', high: 'alta' }[level]} · ${filters}`,

    board_overall: 'General',
    board_titles: 'Títulos',
    board_winRate: '% de victorias',
    board_scoring: 'Anotación',
    board_playoffs: 'Playoffs',
    board_prestige: 'Prestigio de GM',
    board_drafters: 'Mejores en el draft',
    board_active: 'Más activos',
    metric_overall: 'Puntuación de mánager AF, de 0 a 100',
    metric_titles: 'Títulos por encima de lo esperado',
    metric_winRate: '% de victorias ajustado',
    metric_scoring: 'Índice de puntos frente a equipos del mismo formato',
    metric_playoffs: 'Presencias en playoffs frente al corte de cada liga',
    metric_prestige: 'Prestigio de la trayectoria, de 0 a 100',
    metric_drafters: 'Calificación del draft',
    metric_active: 'Puntuación de actividad',

    source: 'DE DÓNDE SALE LA PUNTUACIÓN',
    part_winRate: '% de victorias',
    part_scoring: 'Anotación',
    part_titles: 'Títulos frente a lo esperado',
    part_playoffs: 'Playoffs frente al corte',
    part_survival: 'Supervivencia',
    value_winRate: (pct) => `${pct} ajustado`,
    value_scoring: (index) => `índice ${index}`,
    value_titles: (won, expected) => `${won} (se esperaban ${expected})`,
    value_playoffs: (made, expected) => `${made} (se esperaban ${expected})`,

    allLeagues: 'Todas las ligas',
    unnamedLeague: 'Liga sin nombre',
    type_redraft: 'Redraft',
    type_keeper: 'Keeper',
    type_dynasty: 'Dynasty',
    type_bestball: 'Best ball',
    type_guillotine: 'Guillotina',
    type_survivor: 'Survivor',
    format_ppr: 'PPR',
    format_half: 'Medio PPR',
    format_standard: 'Estándar',
    format_superflex: 'Superflex',
    format_te_premium: 'TE premium',

    unknownDate: 'sin fecha',
    dates: (imported, calculated) =>
      `Última importación: ${imported} · calculado: ${calculated} · títulos y playoffs medidos según el tamaño y el corte de cada liga`,
    method: 'Victorias por partido · anotación comparada por formato · método: Clasificaciones → Cómo se calcula',
    maker: 'AllFantasy.ai · un producto de Brown Pig LLC',
  },
})
