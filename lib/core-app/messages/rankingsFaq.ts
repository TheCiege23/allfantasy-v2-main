import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * "How ranking works" (components/core-app/screens/RankingsFaq.tsx).
 *
 * ⚠ NO WEIGHT, THRESHOLD OR SCALE IS TYPED HERE. The page is the source of truth for those numbers, so
 * it imports each one from the code that uses it and passes it in; a sentence that hard-coded "+200"
 * would start lying, in two languages, the first time someone retuned it.
 */
const en = numberIn('en')
const es = countIn('es')
const n = numberIn('es')

export const rankingsFaqMessages = defineMessages({
  en: {
    title: 'How ranking works',
    sub: 'Every weight, threshold and scale the product uses to rank a manager.',
    back: '← Back to Rankings',

    xpQ: 'How is my rank XP calculated?',
    chipWin: (xp: number) => `WIN = ${xp}`,
    chipPlayoff: (xp: number) => `PLAYOFF APPEARANCE = ${xp}`,
    chipTitle: (xp: number) => `CHAMPIONSHIP = ${xp}`,
    chipSeason: (xp: number) => `SEASON = ${xp}`,
    chipSize: (xp: number) => `LEAGUE SIZE = (TEAMS − 10) × ${xp}`,
    xpA: (e: { wins: number; teams: number; winXp: number; playoffXp: number; seasonXp: number; sizeXp: number; total: number; champion: number }) =>
      `Add them up and that's your XP. A ${e.wins}-win playoff season in a ${e.teams}-team league is ${e.winXp} + ${e.playoffXp} + ${e.seasonXp} + ${e.sizeXp} = ${e.total} XP. Win it and it's ${e.champion}.`,

    scoreQ: 'How is the AF manager score calculated?',
    scoreA:
      'XP is a ladder you climb; the AF manager score is how the community boards compare managers who played in very different leagues. It is 0–100 and built from four parts, each judged against what that league made likely:',
    weightWin: (pct: number) => `WIN RATE ${pct}%`,
    weightScoring: (pct: number) => `SCORING ${pct}%`,
    weightTitles: (pct: number) => `TITLES ${pct}%`,
    weightPlayoffs: (pct: number) => `PLAYOFFS ${pct}%`,
    winHead: 'Win rate',
    winText: (prior: number, floor: number, ceiling: number) =>
      ` is counted per game, so a 13-week and a 17-week season weigh by games played. It is blended with ${prior} games at .500 to reduce the effect of a short hot streak. ${floor}% earns nothing; ${ceiling}% earns full credit.`,
    scoringHead: 'Scoring',
    scoringText: (cohort: number, prior: number, floor: number, ceiling: number) =>
      ` is points per game against the average AllFantasy team in the same sport, season, scoring (PPR, half, standard), superflex and TE-premium setting, and best-ball flag — 100 is average. That removes PPR inflation and schedule length. A group needs ${cohort} teams before its average is used, and each index is blended with ${prior} games at 100. ${floor} earns nothing; ${ceiling} earns full credit.`,
    titlesHead: 'Titles',
    titlesText: (span: number, prior: number) =>
      ` are compared with the 1-in-N chance each completed league offered, so a 14-team title counts for more than an 8-team one. Matching the expectation earns half credit and ${span}× earns full credit (${prior} expected title is added to both sides to steady small samples).`,
    playoffsHead: 'Playoffs',
    playoffsText: (span: number, prior: number) =>
      ` are compared with each league's own cut — 4 of 12 is harder than 6 of 10. Matching the expectation earns half credit and ${span}× earns full credit (${prior} expected berths steady small samples).`,
    scoreNote:
      "If a part cannot be measured — no recorded points, say — it is left out and the other weights are scaled up; the explanation for every row says so. Seasons still in progress never count towards titles or playoffs, and a berth only counts once games have been played. Platform and league type never change a score; they are filters. Opponent quality is not measured, because imported history stores only each manager's own roster — field size and playoff cut stand in for competition strength.",

    tiersQ: 'The seven tiers and what it takes to enter each one ',
    tiersNote: 'XP shown is the entry threshold',
    levels: (first: number, last: number) => (first === last ? `LVL ${first} · the last rung` : `LVL ${first}–${last}`),
    flavour_1: 'Everyone starts here',
    flavour_2: '~100 career wins',
    flavour_3: 'About 8 strong seasons',
    flavour_4: 'Titles start to matter more than wins',
    flavour_5: 'Deep runs, year after year',
    flavour_6: 'Multiple rings required',
    flavour_7: 'The last rung',
    youAt: (level: number, of: number, name: string) => `You're at level ${level} of ${of} — ${name}.`,
    youNext: (next: string, at: number, left: number) =>
      ` ${next} needs ${en(at)} XP, so ${en(left)} to go: titles move it fastest, seasons alone would take years.`,
    youTop: ' There is no rung above this one.',
    youUnranked: 'Your career has not been ranked yet, so there is no position to mark here. The thresholds above are the same for everyone.',
    youOut: 'Sign in to see your own position marked on this table. The thresholds are the same for everyone either way.',

    gainQ: 'How you gain points',
    gainTitle: 'Win a championship',
    gainPlayoffs: 'Make the playoffs',
    gainWin: 'Win a matchup',
    gainSeason: 'Play a season',
    gainDeep: 'Play deeper leagues',
    gainDeepXp: (xp: number) => `+${xp} per team over 10`,

    loseQ: 'How you lose points',
    loseA:
      "Normally, you don't. There is no penalty for losing a matchup, missing the playoffs, finishing last or taking a season off. XP only ever goes down when the underlying record changes:",
    lose1: 'You disconnect a platform, so its seasons stop counting.',
    lose2: 'A sync corrects a result that was previously wrong.',
    lose3: 'A duplicate import is merged, so one league-season stops being counted twice.',
    loseNote: 'Each of those is a correction to the record, not a punishment.',

    lossesQ: 'Do losses cost me XP?',
    lossesA:
      "No. Losses never subtract. The ladder measures what you've accumulated, so your level can only stay flat or go up — a bad season slows you down, it doesn't demote you.",

    historyQ: 'Does my old Sleeper history count?',
    historyA:
      'Yes. Imported seasons count the same as leagues played inside AllFantasy. Each league-season is counted once, and imported data wins when two sources describe the same season.',

    ladderQ: 'What are the levels and tiers?',
    ladderA: (l: { levels: number; tiers: number; names: string; top: number; topXp: number }) =>
      `${l.levels} levels grouped into ${l.tiers} tiers: ${l.names}. Level ${l.top} starts at ${en(l.topXp)} XP. Thresholds are fixed — you're never ranked against other people for your level.`,

    difficultyQ: 'How does league difficulty affect my score?',
    difficultyA1:
      'A title in a larger league earns more credit. Playoff results use the league’s own playoff cut, and scoring uses comparable leagues. Redraft, keeper and dynasty are filters with the same scoring rules.',
    difficultyA2:
      'Guillotine and Survivor use the share of verified scoring periods you survived in a completed season. Ten of fourteen periods earns 71.4, and two of fourteen earns 14.3. A season without recorded survival results stays unscored. Combined scores weight survival by its share of your scored league-seasons.',

    joinQ: 'Which leagues can I join?',
    joinA:
      'Your Career Level comes from XP. You can use an invite at any Career Level. If you’re more than three levels from the league, the commissioner gets a heads-up after you join. Class Division describes weekly NFL performance and helps Find a League sort matches.',

    glossaryQ: "AF Rank, GM prestige, legacy score — what's the difference?",
    glossRank: 'AF Rank',
    glossRankText: ' is a level from accumulated XP. ',
    glossScore: 'AF manager score',
    glossScoreText: ' is the normalised 0–100 score the community boards rank by. ',
    glossPrestige: 'GM prestige',
    glossPrestigeText:
      " is a 0–100 blend of championships, win rate, tenure, leagues and playoff appearances, each capped so one huge number can't carry the score. ",
    glossLegacy: 'Legacy score',
    glossLegacyText: ' is a 0–100 weighted read of championship, playoff, consistency and dynasty performance.',
    glossNote:
      'The design lists six legacy dimensions. Rivalry and awards are not among the four scored above, because nothing in an imported season carries an opponent ledger or an awards record — your career page names them as unmeasured rather than scoring them zero.',

    gradesQ: 'How do letter grades map?',
    below: 'below',
    gradesNote: 'Same scale for draft grades and manager comparisons. Deterministic — no model decides your letter.',

    boardsQ: 'Who appears on the community boards?',
    boardsA: (min: number) =>
      `Every manager whose career has been ranked, once they have at least ${min} league-seasons with results in the view you are looking at. The minimum is a filter you can change; without one, a single 3–0 season would top the board. Each row also carries a confidence tag based on how much it rests on.`,

    activeQ: 'How is "Most active" scored?',
    activeA:
      "Over the last 120 days: each chat message counts 1, each trade 3, each waiver claim 2. Trades and waivers weigh more because they're the harder thing to fake.",
    activeNote:
      'This board is not live. The chat, trade and waiver counts it needs are not being recorded per manager yet, so the Most active tab on Rankings says that rather than showing everyone at zero.',

    gamedQ: 'Can league power rankings be gamed?',
    gamedA: (spots: number) =>
      `A team can't climb more than ${spots} spot week over week unless at least one real thing improved. The four things that justify a climb, with their thresholds:`,
    gamedStarter: 'STARTER VALUE',
    gamedWins: 'EXPECTED WINS',
    gamedInjury: 'INJURY HEALTH',
    gamedTrade: 'TRADE EFFICIENCY',

    foot:
      "XP recalculates whenever an import finishes, and the community boards read the same league-seasons within a minute. If a league of yours hasn't synced, its seasons simply aren't counted yet — nothing is estimated in the meantime.",
    footLink: 'Compare a manager',
  },
  es: {
    title: 'Cómo se calculan las clasificaciones',
    sub: 'Cada peso, umbral y escala que usamos para clasificar a un mánager.',
    back: '← Volver a Clasificaciones',

    xpQ: '¿Cómo se calcula mi XP?',
    chipWin: (xp) => `VICTORIA = ${xp}`,
    chipPlayoff: (xp) => `LLEGAR A PLAYOFFS = ${xp}`,
    chipTitle: (xp) => `TÍTULO = ${xp}`,
    chipSeason: (xp) => `TEMPORADA = ${xp}`,
    chipSize: (xp) => `TAMAÑO DE LIGA = (EQUIPOS − 10) × ${xp}`,
    xpA: (e) =>
      `Súmalo todo y ese es tu XP. Una temporada con ${e.wins} victorias y playoffs en una liga de ${e.teams} equipos da ${e.winXp} + ${e.playoffXp} + ${e.seasonXp} + ${e.sizeXp} = ${e.total} XP. Si la ganas, son ${e.champion}.`,

    scoreQ: '¿Cómo se calcula la puntuación de mánager AF?',
    scoreA:
      'El XP es una escalera que subes; la puntuación de mánager AF es la forma en que las tablas de la comunidad comparan a mánagers que jugaron en ligas muy distintas. Va de 0 a 100 y tiene cuatro partes, cada una medida con lo que esa liga hacía probable:',
    weightWin: (pct) => `% DE VICTORIAS ${pct}%`,
    weightScoring: (pct) => `ANOTACIÓN ${pct}%`,
    weightTitles: (pct) => `TÍTULOS ${pct}%`,
    weightPlayoffs: (pct) => `PLAYOFFS ${pct}%`,
    winHead: 'El % de victorias',
    winText: (prior, floor, ceiling) =>
      ` se cuenta por partido, así que una temporada de 13 semanas y una de 17 pesan según los partidos jugados. Se mezcla con ${prior} partidos a .500 para reducir el efecto de una buena racha corta. Un ${floor}% no suma nada; un ${ceiling}% suma el máximo.`,
    scoringHead: 'La anotación',
    scoringText: (cohort, prior, floor, ceiling) =>
      ` son los puntos por partido frente al equipo promedio de AllFantasy con el mismo deporte, temporada, puntuación (PPR, medio, estándar), superflex, TE premium y best ball; 100 es el promedio. Así no influyen ni la inflación del PPR ni la duración del calendario. Un grupo necesita ${cohort} equipos para usar su promedio, y cada índice se mezcla con ${prior} partidos a 100. ${floor} no suma nada; ${ceiling} suma el máximo.`,
    titlesHead: 'Los títulos',
    titlesText: (span, prior) =>
      ` se comparan con la probabilidad de 1 entre N que ofrecía cada liga completa, así que ganar entre 14 equipos cuenta más que ganar entre 8. Igualar lo esperado suma la mitad y ${span}× suma el máximo (se añade ${prior} título esperado a los dos lados para estabilizar las muestras pequeñas).`,
    playoffsHead: 'Los playoffs',
    playoffsText: (span, prior) =>
      ` se comparan con el corte de cada liga: 4 de 12 es más difícil que 6 de 10. Igualar lo esperado suma la mitad y ${span}× suma el máximo (${prior} presencias esperadas estabilizan las muestras pequeñas).`,
    scoreNote:
      'Si una parte no se puede medir, por ejemplo porque no hay puntos registrados, queda fuera y los demás pesos se amplían; la explicación de cada fila lo dice. Las temporadas en curso nunca cuentan para títulos ni playoffs, y llegar a playoffs solo cuenta cuando ya se han jugado partidos. La plataforma y el tipo de liga nunca cambian una puntuación: son filtros. La calidad de los rivales no se mide, porque el historial importado solo guarda la plantilla de cada mánager; el tamaño de la liga y el corte de playoffs indican lo fuerte que era la competencia.',

    tiersQ: 'Los siete rangos y lo que hace falta para entrar en cada uno ',
    tiersNote: 'El XP indicado es el umbral de entrada',
    levels: (first, last) => (first === last ? `NIV. ${first} · el último peldaño` : `NIV. ${first}–${last}`),
    flavour_1: 'Todos empiezan aquí',
    flavour_2: 'Unas 100 victorias en total',
    flavour_3: 'Unas 8 temporadas buenas',
    flavour_4: 'Los títulos empiezan a pesar más que las victorias',
    flavour_5: 'Llegar lejos, año tras año',
    flavour_6: 'Hacen falta varios anillos',
    flavour_7: 'El último peldaño',
    youAt: (level, of, name) => `Estás en el nivel ${level} de ${of}: ${name}.`,
    youNext: (next, at, left) =>
      ` ${next} pide ${n(at)} XP, así que te faltan ${n(left)}: los títulos son lo que más rápido suma; solo con temporadas tardarías años.`,
    youTop: ' No hay ningún peldaño por encima.',
    youUnranked: 'Tu trayectoria aún no está clasificada, así que aquí no hay ninguna posición que marcar. Los umbrales de arriba son iguales para todos.',
    youOut: 'Inicia sesión para ver tu posición marcada en esta tabla. Los umbrales son iguales para todos en cualquier caso.',

    gainQ: 'Cómo ganas puntos',
    gainTitle: 'Gana un título',
    gainPlayoffs: 'Llega a los playoffs',
    gainWin: 'Gana un enfrentamiento',
    gainSeason: 'Juega una temporada',
    gainDeep: 'Juega en ligas más grandes',
    gainDeepXp: (xp) => `+${xp} por equipo sobre 10`,

    loseQ: 'Cómo pierdes puntos',
    loseA:
      'Normalmente, no los pierdes. No hay castigo por perder un enfrentamiento, quedarse sin playoffs, terminar último o saltarse una temporada. El XP solo baja cuando cambia el historial en el que se basa:',
    lose1: 'Desconectas una plataforma y sus temporadas dejan de contar.',
    lose2: 'Una sincronización corrige un resultado que estaba mal.',
    lose3: 'Se combina una importación duplicada y una temporada de liga deja de contar dos veces.',
    loseNote: 'Cada uno de esos casos es una corrección del historial, no un castigo.',

    lossesQ: '¿Las derrotas me quitan XP?',
    lossesA:
      'No. Las derrotas nunca restan. La escalera mide lo que has acumulado, así que tu nivel solo puede mantenerse o subir: una mala temporada te frena, pero no te baja.',

    historyQ: '¿Cuenta mi historial antiguo de Sleeper?',
    historyA:
      'Sí. Las temporadas importadas cuentan igual que las ligas jugadas en AllFantasy. Cada temporada de liga cuenta una vez, y los datos importados mandan cuando dos fuentes describen la misma temporada.',

    ladderQ: '¿Qué son los niveles y los rangos?',
    ladderA: (l) =>
      `${l.levels} niveles agrupados en ${l.tiers} rangos: ${l.names}. El nivel ${l.top} empieza en ${n(l.topXp)} XP. Los umbrales son fijos: tu nivel nunca depende de otras personas.`,

    difficultyQ: '¿Cómo afecta la dificultad de la liga a mi puntuación?',
    difficultyA1:
      'Un título en una liga más grande suma más. Los playoffs se miden con el corte de cada liga y la anotación, con ligas comparables. Redraft, keeper y dynasty son filtros con las mismas reglas.',
    difficultyA2:
      'Guillotina y Survivor usan la parte de los periodos de puntuación verificados que superaste en una temporada completa. Diez de catorce periodos dan 71.4, y dos de catorce dan 14.3. Una temporada sin resultados de supervivencia registrados no se puntúa. En las puntuaciones combinadas, la supervivencia pesa según su parte de tus temporadas de liga puntuadas.',

    joinQ: '¿En qué ligas puedo entrar?',
    joinA:
      'Tu nivel de trayectoria sale del XP. Puedes usar una invitación con cualquier nivel. Si estás a más de tres niveles de la liga, el comisionado recibe un aviso cuando entras. La División de tu Clase describe tu rendimiento semanal en la NFL y ayuda a Buscar una liga a ordenar las opciones.',

    glossaryQ: 'Nivel AF, prestigio de GM, puntuación de legado: ¿en qué se diferencian?',
    glossRank: 'El nivel AF',
    glossRankText: ' sale del XP acumulado. ',
    glossScore: 'La puntuación de mánager AF',
    glossScoreText: ' es la puntuación ajustada, de 0 a 100, que ordena las tablas de la comunidad. ',
    glossPrestige: 'El prestigio de GM',
    glossPrestigeText:
      ' mezcla de 0 a 100 los títulos, el % de victorias, los años, las ligas y las presencias en playoffs, cada uno con un tope para que una sola cifra enorme no sostenga la puntuación. ',
    glossLegacy: 'La puntuación de legado',
    glossLegacyText: ' es una lectura ponderada, de 0 a 100, de los títulos, los playoffs, la constancia y el rendimiento en dynasty.',
    glossNote:
      'El diseño incluye seis dimensiones de legado. Las rivalidades y los premios no están entre las cuatro que se puntúan, porque una temporada importada no trae ni los rivales ni los premios: tu página de trayectoria las muestra como sin medir, en lugar de ponerles un cero.',

    gradesQ: '¿A qué equivale cada letra?',
    below: 'menos',
    gradesNote: 'La misma escala para las calificaciones del draft y las comparaciones de mánagers. Es una regla fija: ningún modelo decide tu letra.',

    boardsQ: '¿Quién aparece en las tablas de la comunidad?',
    boardsA: (min) =>
      `Todos los mánagers con una trayectoria clasificada que tengan al menos ${min} temporadas de liga con resultados en la vista que estás mirando. El mínimo es un filtro que puedes cambiar; sin él, una sola temporada de 3–0 encabezaría la tabla. Cada fila lleva además una etiqueta de confianza según la cantidad de datos que la sostienen.`,

    activeQ: '¿Cómo se puntúa «Más activos»?',
    activeA:
      'En los últimos 120 días: cada mensaje de chat cuenta 1, cada intercambio 3 y cada reclamo 2. Los intercambios y los reclamos pesan más porque son más difíciles de fingir.',
    activeNote:
      'Esta tabla no está disponible. Los mensajes, intercambios y reclamos que necesita aún no se registran por mánager, así que la pestaña Más activos lo dice en lugar de mostrar a todos con cero.',

    gamedQ: '¿Se pueden manipular los rankings de poder de una liga?',
    gamedA: (spots) =>
      `Un equipo no puede subir más de ${es(spots, 'puesto', 'puestos')} de una semana a otra si no ha mejorado al menos una cosa real. Las cuatro que justifican una subida, con sus umbrales:`,
    gamedStarter: 'VALOR DE TITULARES',
    gamedWins: 'VICTORIAS ESPERADAS',
    gamedInjury: 'SALUD DE LA PLANTILLA',
    gamedTrade: 'EFICIENCIA EN INTERCAMBIOS',

    foot:
      'El XP se recalcula cada vez que termina una importación, y las tablas de la comunidad leen las mismas temporadas de liga en menos de un minuto. Si una de tus ligas no se ha sincronizado, sus temporadas simplemente no cuentan todavía: mientras tanto no se estima nada.',
    footLink: 'Comparar con un mánager',
  },
})
