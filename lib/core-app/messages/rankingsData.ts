import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The words the rankings loader puts together itself (lib/core-app/rankings.ts): the XP rules, a
 * league-season's type, format and finish, and the comparison's measures and verdict.
 *
 * League, team and manager names are never translated; only the stand-ins for a missing one are.
 */
const es = countIn('es')
const n = numberIn('es')

export const rankingsDataMessages = defineMessages({
  en: {
    unnamedLeague: 'Unnamed league',
    selectedLeague: 'Selected league',
    team: (rosterId: string) => `Roster ${rosterId}`,
    powerTeam: 'Team',
    standingsUnread: 'League standings could not be read just now.',

    // Where your XP came from: the rule, spelled out.
    xp_wins: (count: number, each: number) => `${count.toLocaleString()} wins × ${each}`,
    xp_championships: (count: number, each: number) => `${count} championships × ${each}`,
    xp_playoffs: (count: number, each: number) => `${count} playoff appearances × ${each}`,
    xp_seasons: (count: number, each: number) => `${count} ${count === 1 ? 'season' : 'seasons'} × ${each}`,
    xp_leagueSize: (each: number, seasons: number) =>
      `League-size bonus — (size − 10) × ${each} over ${seasons.toLocaleString()} league-seasons`,

    // How a league-season ended, keyed by `FinishKey`.
    finish_draftOnly: 'Draft only',
    finish_survivalUnknown: 'Survival result unavailable',
    finish_noResults: 'No results recorded',
    finish_inProgress: 'In progress',
    finish_champion: 'Champion',
    finish_playoffs: 'Playoffs',
    finish_completed: 'Completed',
    finish_missed: 'Missed playoffs',
    finishSurvived: (survived: number, total: number) => `${survived}/${total} periods survived`,

    format_half: 'Half PPR',
    format_standard: 'Std',
    type_bestball: 'Best ball',
    type_guillotine: 'Guillotine',
    type_survivor: 'Survivor',
    type_draft_only: 'Draft only',
    /** "12 · top 4": the league's size and how many make the playoffs. */
    size: (teams: number, cut: number | null) => `${teams}${cut ? ` · top ${cut}` : ''}`,
    /** "28 · 380 g": league-seasons and games with results. */
    sample: (seasons: number, games: number) => `${seasons} · ${games.toLocaleString()} g`,

    // Compare: managers
    signedOut: 'Sign in to compare your career with another manager.',
    notRanked: 'Your career has not been ranked yet. Import a league to get a rank, then come back.',
    ambiguous: 'More than one linked account uses this platform name. Try the manager’s AllFantasy username.',
    notFound: (name: string, platform: string) => `No ranked AllFantasy manager has @${name} linked on ${platform}.`,
    self: 'That is you. Pick another manager to compare against.',
    metric_score: 'AF manager score',
    note_score: 'Normalised for league size, playoff cut, scoring format and schedule length',
    metric_record: 'Record',
    metric_winRate: 'Win rate (adjusted)',
    note_winRate: 'Per game, blended toward .500 by sample size',
    metric_titles: 'Championships',
    titlesOf: (won: number, expected: string) => `${won} of ${expected} expected`,
    note_titles: 'Leader is decided by titles against each field’s 1-in-N chance',
    metric_playoffs: 'Playoff berths',
    note_playoffs: 'Against each league’s own playoff cut',
    metric_index: 'Scoring index',
    note_index: '100 = the average team in the same format and season',
    unavailable_index: 'Neither career has a league-season with points in a comparable format group.',
    metric_field: 'Average field',
    fieldTeams: (size: number) => `${size} teams`,
    note_field: 'Context, not a score — bigger fields are already priced into titles and berths',
    metric_prestige: 'GM prestige',
    note_prestige: 'The career page’s capped blend — not normalised',
    metric_seasons: 'League-seasons with results',
    /** "7–6 · 3 lg" in the season-by-season table. */
    seasonLine: (record: string, leagues: number) => `${record} · ${leagues} lg`,
    h2hShared: (leagues: number) =>
      `You shared ${leagues} league-${leagues === 1 ? 'season' : 'seasons'}, listed above with each of your finishes. A game-by-game head-to-head needs weekly matchup results, which imported history does not store — so it is unknown, not zero.`,
    h2hNone:
      'A head-to-head record needs matchup results from a league you both played in. No league-season in either career is shared, and imported history does not store weekly opponents, so this is unknown rather than zero.',

    evenHead: 'Dead even on the AF manager score.',
    evenBody: (score: string, you: string, yours: number, them: string, theirs: number) =>
      `Both managers score ${score}. ${you} holds ${yours} ${yours === 1 ? 'title' : 'titles'} to ${them}'s ${theirs}.`,
    head_clear: (leader: string) => `${leader} is clearly ahead.`,
    head_ahead: (leader: string) => `${leader} is ahead.`,
    head_narrow: (leader: string) => `${leader} is narrowly ahead.`,
    verdictPart: (label: string, ours: string, theirs: string) => `${label.toLowerCase()}: ${ours} against ${theirs}`,
    verdictBody: (leader: string, trailer: string, ahead: string | null, behind: string | null, trailerName: string) =>
      `AF manager score ${leader} against ${trailer}.${ahead ? ` Ahead on ${ahead}.` : ''}` +
      (behind ? ` ${trailerName} leads on ${behind}.` : '') +
      ' Every figure is judged against the leagues each manager actually played — neither is credited or penalised for seasons the other did not.',
    /** Joins the last clause of a list: "a; b; and c". */
    listAnd: 'and ',

    // Compare: two of your league-seasons
    fact_platform: 'Platform',
    fact_sport: 'Sport',
    fact_type: 'League type',
    fact_scoring: 'Scoring',
    fact_teams: 'Teams · playoff cut',
    fact_odds: 'Title odds at the start',
    odds: (teams: number) => `1 in ${teams}`,
    fact_record: 'Your record',
    fact_ppg: 'Points per game',
    fact_finish: 'Finish',

    // Compare: two teams in one league
    teamsSignedOut: 'Sign in to compare teams in your leagues.',
    fact_pointsFor: 'Points for',
    fact_perWeek: 'Points per week',
    fact_pointsRank: 'Points rank',
    rankOf: (rank: number, of: number) => `#${rank} of ${of}`,
    fact_weeks: 'Weeks scored',
    fact_move: 'Last week’s move',
    noChange: 'No change',
  },
  es: {
    unnamedLeague: 'Liga sin nombre',
    selectedLeague: 'Liga elegida',
    team: (rosterId) => `Plantilla ${rosterId}`,
    powerTeam: 'Equipo',
    standingsUnread: 'No se pudo leer la clasificación de la liga en este momento.',

    xp_wins: (count, each) => `${es(count, 'victoria', 'victorias')} × ${each}`,
    xp_championships: (count, each) => `${es(count, 'título', 'títulos')} × ${each}`,
    xp_playoffs: (count, each) => `${es(count, 'presencia en playoffs', 'presencias en playoffs')} × ${each}`,
    xp_seasons: (count, each) => `${es(count, 'temporada', 'temporadas')} × ${each}`,
    xp_leagueSize: (each, seasons) =>
      `Bono por tamaño de liga: (equipos − 10) × ${each} en ${es(seasons, 'temporada de liga', 'temporadas de liga')}`,

    finish_draftOnly: 'Solo draft',
    finish_survivalUnknown: 'Sin resultado de supervivencia',
    finish_noResults: 'Sin resultados registrados',
    finish_inProgress: 'En curso',
    finish_champion: 'Campeón',
    finish_playoffs: 'Playoffs',
    finish_completed: 'Completa',
    finish_missed: 'Sin playoffs',
    finishSurvived: (survived, total) => `${survived}/${total} periodos superados`,

    format_half: 'Medio PPR',
    format_standard: 'Estándar',
    type_bestball: 'Best ball',
    type_guillotine: 'Guillotina',
    type_survivor: 'Survivor',
    type_draft_only: 'Solo draft',
    size: (teams, cut) => `${teams}${cut ? ` · pasan ${cut}` : ''}`,
    sample: (seasons, games) => `${seasons} · ${n(games)} part.`,

    signedOut: 'Inicia sesión para comparar tu trayectoria con la de otro mánager.',
    notRanked: 'Tu trayectoria aún no está clasificada. Importa una liga para tener un puesto y vuelve.',
    ambiguous: 'Más de una cuenta vinculada usa este nombre en la plataforma. Prueba con el nombre de usuario de AllFantasy del mánager.',
    notFound: (name, platform) => `Ningún mánager clasificado de AllFantasy tiene @${name} vinculado en ${platform}.`,
    self: 'Ese eres tú. Elige a otro mánager para comparar.',
    metric_score: 'Puntuación de mánager AF',
    note_score: 'Ajustada por tamaño de liga, corte de playoffs, formato de puntuación y duración del calendario',
    metric_record: 'Récord',
    metric_winRate: '% de victorias (ajustado)',
    note_winRate: 'Por partido, acercado a .500 según el tamaño de la muestra',
    metric_titles: 'Títulos',
    titlesOf: (won, expected) => `${won} (se esperaban ${expected})`,
    note_titles: 'Lidera quien gana más títulos frente a la probabilidad de 1 entre N de cada liga',
    metric_playoffs: 'Presencias en playoffs',
    note_playoffs: 'Frente al corte de playoffs de cada liga',
    metric_index: 'Índice de puntuación',
    note_index: '100 = el equipo promedio del mismo formato y temporada',
    unavailable_index: 'Ninguna de las dos trayectorias tiene una temporada de liga con puntos en un grupo de formato comparable.',
    metric_field: 'Tamaño medio de liga',
    fieldTeams: (size) => es(size, 'equipo', 'equipos'),
    note_field: 'Es contexto, no puntúa: las ligas grandes ya cuentan más en títulos y playoffs',
    metric_prestige: 'Prestigio de GM',
    note_prestige: 'La mezcla con topes de la página de trayectoria, sin ajustar',
    metric_seasons: 'Temporadas de liga con resultados',
    seasonLine: (record, leagues) => `${record} · ${es(leagues, 'liga', 'ligas')}`,
    h2hShared: (leagues) =>
      `Compartieron ${es(leagues, 'temporada de liga', 'temporadas de liga')}, en la lista de arriba con el resultado de cada uno. Un cara a cara partido a partido necesita los resultados semanales, que el historial importado no guarda: se desconoce, no es cero.`,
    h2hNone:
      'Un récord cara a cara necesita resultados de una liga en la que hayan jugado los dos. Sus trayectorias no comparten ninguna temporada de liga, y el historial importado no guarda los rivales de cada semana: se desconoce, no es cero.',

    evenHead: 'Empate total en la puntuación de mánager AF.',
    evenBody: (score, you, yours, them, theirs) =>
      `Los dos mánagers tienen ${score}. ${you} suma ${es(yours, 'título', 'títulos')} y ${them}, ${theirs}.`,
    head_clear: (leader) => `${leader} va claramente por delante.`,
    head_ahead: (leader) => `${leader} va por delante.`,
    head_narrow: (leader) => `${leader} va por delante por poco.`,
    verdictPart: (label, ours, theirs) => `${label.toLowerCase()}, ${ours} contra ${theirs}`,
    verdictBody: (leader, trailer, ahead, behind, trailerName) =>
      `Puntuación de mánager AF: ${leader} contra ${trailer}.${ahead ? ` Lidera en ${ahead}.` : ''}` +
      (behind ? ` ${trailerName} lidera en ${behind}.` : '') +
      ' Cada cifra se mide con las ligas que jugó cada mánager: a ninguno se le suma ni se le resta por temporadas que el otro no jugó.',
    listAnd: 'y ',

    fact_platform: 'Plataforma',
    fact_sport: 'Deporte',
    fact_type: 'Tipo de liga',
    fact_scoring: 'Puntuación',
    fact_teams: 'Equipos · corte de playoffs',
    fact_odds: 'Probabilidad de título al empezar',
    odds: (teams) => `1 entre ${teams}`,
    fact_record: 'Tu récord',
    fact_ppg: 'Puntos por partido',
    fact_finish: 'Resultado final',

    teamsSignedOut: 'Inicia sesión para comparar equipos de tus ligas.',
    fact_pointsFor: 'Puntos a favor',
    fact_perWeek: 'Puntos por semana',
    fact_pointsRank: 'Puesto por puntos',
    rankOf: (rank, of) => `#${rank} de ${of}`,
    fact_weeks: 'Semanas puntuadas',
    fact_move: 'Cambio en la última semana',
    noChange: 'Sin cambios',
  },
})
