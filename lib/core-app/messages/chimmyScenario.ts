import { defineMessages } from '@/lib/i18n/messages'

/**
 * The before/after card, the verdict chip and the FAAB bid plan under a Chimmy answer. The numbers, the
 * slots and the engine's own explanations arrive from the server; the card's words are here, and the
 * English is the card's English byte for byte.
 */
export const chimmyScenarioMessages = defineMessages({
  en: {
    ptsPerGame: 'pts / game',
    leaguePtsWk: (week: number) => `league pts, wk ${week}`,
    leaguePtsThisWeek: 'league pts, this week',
    unfilled: (slots: string, n: number) =>
      `Totals leave out ${slots}: nobody who can fill ${n === 1 ? 'that slot' : 'those slots'} has a projection under your league’s scoring.`,
    playoffOdds: 'Playoff odds',
    notComputedTrade: 'Not computed for a hypothetical trade',
    notComputedMove: 'Not computed for a hypothetical move',
    notComputedLineup: 'Not computed for a hypothetical lineup',
    notComputed: (why: string | null) => `Not computed${why ? ` — ${why}` : ''}`,
    before: 'Before',
    after: 'After',
    change: 'Change',
    lineup: 'Starting lineup',

    recommendation: 'Chimmy’s recommendation',
    YES: 'YES',
    NO: 'NO',
    COUNTER: 'COUNTER',
    HOLD: 'HOLD',
    withPartner: (team: string) => `Trade scenario · with ${team}`,
    give: 'You give',
    receive: 'You receive',
    pick: 'PICK',
    value: 'Value',
    playoffEstimate: 'Playoff estimate',
    offerUnavailable: 'Offer estimate unavailable',
    noPlayoffScenario: 'No eligible playoff scenario was computed.',
    depth: (position: string) => `${position} depth`,
    basis: 'Scoring basis and limitations',
    yourChart: 'Your league value chart',
    roundAverages: 'Pick values use round averages when a more specific draft slot is unavailable.',
    coveragePartial: (pct: number) => `Value is partial: only ${pct}% of the assets could be priced.`,
    coverageBlocked: (pct: number) => `Value is blocked: only ${pct}% of the assets could be priced.`,

    noProjection: (week: number) => `no wk ${week} projection`,
    ptsWk: (pts: string, week: number) => `${pts} wk ${week}`,
    waiverTitle: 'Waiver scenario',
    waiverTopClaim: ' · the waiver engine’s top claim',
    add: 'Add',
    drop: 'Drop',
    nobody: 'nobody named',
    oneWeek: (week: number) => `Week ${week} only, under your league’s scoring — the weeks after it are not in these numbers.`,
    engine: (score: number | null, bid: number | null) =>
      `Engine${score != null ? ` score ${score}/100` : ''}${bid != null ? ` · suggested bid $${bid}` : ''}. Whether the claim succeeds is not modelled.`,
    noDrop: 'No drop named, so whether your roster has room was not checked.',

    startSit: (verdict: string) => `Start / sit · ${verdict}`,
    start: (name: string) => `Start ${name}`,
    startBoth: 'Both are in your best lineup — start both',
    startNeither: 'Neither is in your best lineup',
    wkPts: (week: number) => `Wk ${week} pts`,
    bestLineup: 'Best lineup',
    ifStarted: (unit: string | null) => `Lineup if started${unit ? ` (${unit})` : ''}`,
    in: 'In',
    out: 'Out',
    difference: 'Difference',
    notModelled: (week: number) =>
      `Week ${week} projections under your league’s scoring — weather, late injury news and game locks are not modelled.`,
    leftOut: (n: number, week: number) => `${n} active player${n === 1 ? '' : 's'} with no week ${week} projection left out.`,
  },
  es: {
    ptsPerGame: 'pts por partido',
    leaguePtsWk: (week) => `pts de liga, sem. ${week}`,
    leaguePtsThisWeek: 'pts de liga, esta semana',
    unfilled: (slots, n) =>
      `Los totales no incluyen ${slots}: nadie que pueda ocupar ${n === 1 ? 'ese puesto' : 'esos puestos'} tiene proyección con la puntuación de tu liga.`,
    playoffOdds: 'Probabilidad de playoffs',
    notComputedTrade: 'No se calcula para un intercambio hipotético',
    notComputedMove: 'No se calcula para un movimiento hipotético',
    notComputedLineup: 'No se calcula para una alineación hipotética',
    notComputed: (why) => `Sin calcular${why ? `: ${why}` : ''}`,
    before: 'Antes',
    after: 'Después',
    change: 'Cambio',
    lineup: 'Alineación titular',

    recommendation: 'La recomendación de Chimmy',
    YES: 'SÍ',
    NO: 'NO',
    COUNTER: 'CONTRAOFERTA',
    HOLD: 'ESPERA',
    withPartner: (team) => `Intercambio con ${team}`,
    give: 'Das',
    receive: 'Recibes',
    pick: 'SEL.',
    value: 'Valor',
    playoffEstimate: 'Estimación de playoffs',
    offerUnavailable: 'No hay estimación para la oferta',
    noPlayoffScenario: 'No se calculó ningún escenario de playoffs.',
    depth: (position) => `Profundidad en ${position}`,
    basis: 'Cómo se calculó y sus límites',
    yourChart: 'La tabla de valores de tu liga',
    roundAverages: 'Las selecciones usan el promedio de su ronda cuando no se conoce el puesto exacto del draft.',
    coveragePartial: (pct) => `El valor es parcial: solo se pudo valorar el ${pct}% de lo que se intercambia.`,
    coverageBlocked: (pct) => `No hay un valor fiable: solo se pudo valorar el ${pct}% de lo que se intercambia.`,

    noProjection: (week) => `sin proyección para la sem. ${week}`,
    ptsWk: (pts, week) => `${pts} en la sem. ${week}`,
    waiverTitle: 'Añadir y soltar',
    waiverTopClaim: ' · el mejor reclamo según el motor',
    add: 'Añadir',
    drop: 'Soltar',
    nobody: 'no se nombró a nadie',
    oneWeek: (week) => `Solo la semana ${week}, con la puntuación de tu liga: las semanas siguientes no están en estos números.`,
    engine: (score, bid) =>
      `Motor${score != null ? `: puntuación ${score}/100` : ''}${bid != null ? ` · oferta sugerida $${bid}` : ''}. No calcula si ganarás el reclamo.`,
    noDrop: 'No se nombró a quién soltar, así que no se revisó si hay lugar en tu plantilla.',

    startSit: (verdict) => `A quién alinear · ${verdict}`,
    start: (name) => `Alinea a ${name}`,
    startBoth: 'Los dos están en tu mejor alineación: alinea a ambos',
    startNeither: 'Ninguno está en tu mejor alineación',
    wkPts: (week) => `Pts sem. ${week}`,
    // Short words on purpose: these head narrow columns, and «alineación» split in the middle at phone width.
    bestLineup: 'Titular',
    ifStarted: (unit) => `Total con él${unit ? ` (${unit})` : ''}`,
    in: 'Sí',
    out: 'No',
    difference: 'Diferencia',
    notModelled: (week) =>
      `Proyecciones de la semana ${week} con la puntuación de tu liga: no incluyen el clima, las lesiones de última hora ni los cierres de partido.`,
    leftOut: (n, week) =>
      `No se ${n === 1 ? 'incluyó' : 'incluyeron'} ${n} ${n === 1 ? 'jugador activo' : 'jugadores activos'} sin proyección para la semana ${week}.`,
  },
})

/** The fixed reasons `tradeDecisionRecommendation` gives. The league review's own sentence is the engine's. */
export const tradeReasonMessages = defineMessages({
  en: {
    withheld: 'Recommendation withheld: league valuation is incomplete.',
    reviewAccepts: 'the league review supports accepting this offer.',
    projectionsMissing:
      'Some rostered players lack projections and were excluded. Resolve that coverage gap before treating the lineup comparison as an acceptance recommendation.',
    valueNotEnough:
      'The value grade alone is not enough to accept. Lineup impact is unavailable; confirm replacements before giving up roster pieces.',
    lowersPlayoffs: (points: string) =>
      `The season scenario lowers your estimated playoff chance by ${points} percentage points. Retain a scoring contributor or ask for a usable replacement before accepting for a win-now plan.`,
    lowersLineup: (points: string, week: string, positions: string | null) =>
      `This deal lowers your projected starting lineup by ${points} points in week ${week}. Ask for a usable replacement${positions ? ` at ${positions}` : ''}, or retain an outgoing starter. A favorable value grade does not repair that loss.`,
    conditional: 'This is conditional on current availability and your longer-term strategy.',
  },
  es: {
    withheld: 'Sin recomendación: no se pudieron valorar todos los jugadores de la liga.',
    reviewAccepts: 'la revisión de la liga apoya aceptar esta oferta.',
    projectionsMissing:
      'Algunos jugadores de las plantillas no tienen proyección y quedaron fuera. Resuelve eso antes de usar la comparación de alineaciones para aceptar.',
    valueNotEnough:
      'La calificación de valor no basta para aceptar. No sabemos cómo cambia tu alineación; confirma los reemplazos antes de dar jugadores.',
    lowersPlayoffs: (points) =>
      `La simulación baja tu probabilidad de playoffs en ${points} puntos porcentuales. Si quieres ganar ahora, conserva a un jugador que sume puntos o pide un reemplazo útil antes de aceptar.`,
    lowersLineup: (points, week, positions) =>
      `Este intercambio baja la proyección de tus titulares en ${points} puntos en la semana ${week}. Pide un reemplazo útil${positions ? ` en ${positions}` : ''} o conserva a uno de los titulares que das. Una buena calificación de valor no compensa esa pérdida.`,
    conditional: 'Depende de quién esté disponible ahora y de tu plan a largo plazo.',
  },
})

export const chimmyVerdictMessages = defineMessages({
  en: {
    yes: 'YES',
    no: 'NO',
    hold: 'HOLD',
    counter: 'COUNTER',
    counter_hold: 'COUNTER / HOLD',
    start: 'START',
    start_both: 'START BOTH',
    sit_both: 'SIT BOTH',
    bid: 'BID',
    safe: 'SAFE',
    out: 'OUT',
    trade_engine: 'Decided by the AllFantasy trade engine',
    lineup_engine: "Decided by this week's lineup projection under your league's scoring",
    faab_plan: 'Decided by the FAAB bid plan',
    elimination_settle: "Decided by this week's finished games, not by a projection",
  },
  es: {
    yes: 'SÍ',
    no: 'NO',
    hold: 'ESPERA',
    counter: 'CONTRAOFERTA',
    counter_hold: 'CONTRAOFERTA O ESPERA',
    start: 'ALINEA',
    start_both: 'ALINEA A LOS DOS',
    sit_both: 'LOS DOS A LA BANCA',
    bid: 'OFRECE',
    safe: 'A SALVO',
    out: 'ELIMINADO',
    trade_engine: 'Lo decidió el motor de intercambios de AllFantasy',
    lineup_engine: 'Lo decidió la proyección de esta semana con la puntuación de tu liga',
    faab_plan: 'Lo decidió el plan de ofertas de FAAB',
    elimination_settle: 'Lo decidieron los partidos terminados de esta semana, no una proyección',
  },
})

export const chimmyFaabMessages = defineMessages({
  en: {
    label: 'FAAB bid plan',
    title: (league: string) => `FAAB bid plan · ${league}`,
    yourLeague: 'your league',
    left: (left: string, of: string | null) => `${left} left${of ? ` of ${of}` : ''}`,
    notOnFile: 'Remaining FAAB not on file',
    hold: (n: number) => `Hold your FAAB: none of the ${n} valued unrostered players would improve your starting lineup.`,
    ranked: 'Not an elimination league, so these are ranked with no dollar amounts.',
    bidUpTo: (money: string) => `bid up to ${money}`,
    share: (pct: number) => `${pct}% of this week's share`,
    upgrade: 'upgrade over your weakest starter at his spot',
    benches: (name: string) => `benches ${name}`,
    fills: 'fills an empty starting seat',
    ofUpgrade: (pct: number) => ` · ${pct}% of the upgrade value`,
    more: (n: number) => `${n} smaller upgrades not listed.`,
    others: (n: number) => `${n} other valued players would not improve your lineup: bid nothing on them.`,
    assumed: "Your league's starting slots are not on file, so a standard lineup was assumed.",
    claimable: 'Unrostered is not the same as claimable — confirm waiver periods and pending claims on your platform.',
    asOf: (date: string) => ` Values as of ${date}.`,
    openWaivers: (platform: string) => `Open waivers on ${platform}`,
  },
  es: {
    label: 'Plan de ofertas de FAAB',
    title: (league) => `Plan de ofertas de FAAB · ${league}`,
    yourLeague: 'tu liga',
    left: (left, of) => `Te quedan ${left}${of ? ` de ${of}` : ''}`,
    notOnFile: 'No tenemos registrado cuánto FAAB te queda',
    hold: (n) => `Guarda tu FAAB: ninguno de los ${n} jugadores sin equipo que valoramos mejoraría tu alineación titular.`,
    ranked: 'No es una liga de eliminación, así que van en orden y sin montos.',
    bidUpTo: (money) => `ofrece hasta ${money}`,
    share: (pct) => `${pct}% de lo de esta semana`,
    upgrade: 'mejora a tu titular más débil en ese puesto',
    benches: (name) => `${name} va a la banca`,
    fills: 'cubre un puesto titular vacío',
    ofUpgrade: (pct) => ` · ${pct}% del valor de la mejora`,
    more: (n) => (n === 1 ? 'Hay 1 mejora más pequeña que no aparece.' : `Hay ${n} mejoras más pequeñas que no aparecen.`),
    others: (n) =>
      n === 1 ? 'Otro jugador valorado no mejoraría tu alineación: no ofrezcas nada por él.' : `Otros ${n} jugadores valorados no mejorarían tu alineación: no ofrezcas nada por ellos.`,
    assumed: 'No tenemos los puestos titulares de tu liga, así que usamos una alineación estándar.',
    claimable: 'No siempre se puede reclamar a un jugador sin equipo: confirma en tu plataforma los plazos y los reclamos pendientes.',
    asOf: (date) => ` Valores del ${date}.`,
    openWaivers: (platform) => `Ver agentes libres en ${platform}`,
  },
})
