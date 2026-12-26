/**
 * Spanish for the Guilly War Room: the advice its engines write (lib/guillotine-war-room/*) and the labels the
 * panel builds around it. Keyed by the English, like the rest of the Guilly dictionaries, so the engines stay
 * language-free and the same facts still ground Chimmy in English.
 *
 * Owner rulings that hold here: no Spanish value says «waiver» (the wire is «agentes libres») and nothing says "AI".
 * Chop = eliminación, chop line = línea de corte, chop zone = zona de corte, floor = piso, ceiling = techo.
 */

/** Fixed sentences and labels. */
export const GUILLY_WARROOM_ES: Record<string, string> = {
  // Panel labels.
  'Your team': 'Tu equipo',
  'Out of the league': 'Fuera de la liga',
  'No cut line yet this week': 'Aún no hay línea de corte esta semana',
  you: 'tú',
  Team: 'Equipo',
  'Chop zone': 'Zona de corte',
  Danger: 'Peligro',
  critical: 'crítico',
  high: 'alto',
  moderate: 'moderado',
  limited: 'limitado',
  eliminated: 'eliminado',
  'Roster risk': 'Riesgo de plantilla',
  'Lineup safety': 'Alineación segura',
  'FAAB plan': 'Plan de FAAB',
  'Chopped teams’ players': 'Jugadores de equipos eliminados',
  'Trade analyzer': 'Analizador de intercambios',
  'Safest lineup': 'Alineación más segura',
  floor: 'piso',
  'ceiling needed': 'hace falta techo',
  'confidence none': 'sin confianza',
  'confidence low': 'confianza baja',
  'confidence high': 'confianza alta',
  'Ceiling swing': 'Apuesta de techo',
  'no bids': 'sin ofertas',
  aggressive: 'agresivo',
  selective: 'selectivo',
  conserve: 'conservar',
  'max bid': 'oferta máxima',
  'low urgency': 'urgencia baja',
  'medium urgency': 'urgencia media',
  'high urgency': 'urgencia alta',
  target: 'objetivo',
  none: 'ninguno',
  'Players from chopped teams': 'Jugadores de equipos eliminados',
  need: 'necesidad',
  'Player you would give': 'Jugador que darías',
  'Player you would get': 'Jugador que recibirías',
  'Ask Chimmy about this league': 'Pregúntale a Chimmy sobre esta liga',
  'Ask Chimmy about surviving the chop': 'Pregúntale a Chimmy cómo sobrevivir a la eliminación',
  'e.g. Who is most likely to be chopped next?': 'p. ej., ¿quién es el próximo en riesgo de eliminación?',
  'e.g. Am I at risk of elimination, and should I spend FAAB?': 'p. ej., ¿estoy en riesgo de eliminación y debería gastar FAAB?',
  Ask: 'Preguntar',
  'The Guilly War Room did not load.': 'La sala de guerra de Guilly no cargó.',
  'The Guilly War Room is not available for this league.': 'La sala de guerra de Guilly no está disponible en esta liga.',
  'Tool failed.': 'La herramienta falló.',
  'That did not run.': 'No se pudo ejecutar.',
  'Tap the button to try again.': 'Toca el botón para intentarlo de nuevo.',
  'Ask failed.': 'No se pudo enviar la pregunta.',
  'Chimmy is temporarily unavailable — showing grounded facts only.': 'Chimmy no está disponible por ahora: solo se muestran los datos de la liga.',

  // Injury designations, as the feed writes them.
  Questionable: 'Dudoso',
  Doubtful: 'Muy dudoso',
  Out: 'Fuera',
  Probable: 'Probable',
  Suspended: 'Suspendido',

  // Shared by several engines.
  'Roster not found in this league.': 'No se encontró la plantilla en esta liga.',

  // Survival risk.
  'No elimination line yet — risk read is structural only.': 'Aún no hay línea de corte: el riesgo se calcula solo por la estructura de la plantilla.',
  'You are in the chop zone — every extra point this period helps; survival overrides everything.':
    'Estás en la zona de corte: cada punto extra de este periodo ayuda; sobrevivir es lo primero.',
  "You are in the chop zone — maximize this period's floor AND ceiling to climb out; survival overrides everything.":
    'Estás en la zona de corte: sube al máximo el piso Y el techo de este periodo para salir; sobrevivir es lo primero.',
  'Within striking distance of the chop zone — the best lineup counts automatically, so adding a stronger scorer is what helps.':
    'Cerca de la zona de corte: la mejor alineación cuenta sola, así que lo que ayuda es fichar a alguien que anote más.',
  'Within striking distance of the chop zone — secure a safe floor and consider an upside swing.':
    'Cerca de la zona de corte: asegura un piso firme y considera una apuesta de techo.',
  'Comfortably clear of the chop zone — conserve resources.': 'Lejos de la zona de corte: guarda tus recursos.',
  'Comfortably clear of the chop zone — play a stable floor and conserve resources.':
    'Lejos de la zona de corte: juega con un piso estable y guarda tus recursos.',

  // Roster risk.
  'No structural starting holes or injured starters — floor looks stable.':
    'Sin huecos en la alineación ni titulares lesionados: el piso se ve estable.',

  // Lineup safety.
  'This team has been chopped, so it has no lineup to set.': 'Este equipo fue eliminado, así que no tiene alineación que poner.',
  'This is a best ball league: the best lineup counts automatically.': 'Esta es una liga best ball: la mejor alineación cuenta sola.',
  'Safe ahead of the chop zone — start your highest-floor lineup.': 'A salvo de la zona de corte: pon tu alineación de piso más alto.',
  'Survival is at risk — a higher-ceiling swing can be worth the variance to climb out of the chop zone.':
    'Tu supervivencia está en riesgo: una apuesta de más techo puede valer el riesgo para salir de la zona de corte.',

  // FAAB.
  'This team has been chopped, so it can no longer bid on players.': 'Este equipo fue eliminado, así que ya no puede ofertar por jugadores.',
  "In the chop zone — spend aggressively on any add that raises this period's output; surviving is worth the FAAB.":
    'En la zona de corte: gasta fuerte en cualquier fichaje que suba tus puntos de este periodo; sobrevivir vale el FAAB.',
  'Close to the chop line — be willing to spend a large share of FAAB on a survival-relevant upgrade.':
    'Cerca de la línea de corte: no dudes en gastar buena parte del FAAB en una mejora que te ayude a sobrevivir.',
  'Some risk — make selective bids on clear floor/upside upgrades; do not overspend.':
    'Algo de riesgo: oferta solo por mejoras claras de piso o techo; no gastes de más.',
  'Comfortably safe — conserve FAAB for later weeks when the field tightens; only bid on bargains.':
    'A salvo con margen: guarda FAAB para las semanas finales, cuando la liga se aprieta; oferta solo por gangas.',
  'Survival risk is limited (no elimination line) — bid conservatively until scoring data exists.':
    'El riesgo no se puede medir (no hay línea de corte): oferta con cautela hasta que haya puntos.',
  'Bid according to survival risk.': 'Oferta según tu riesgo de eliminación.',

  // Players released by chopped teams.
  'No eliminated-team dropped-player pool is available yet — once a team is chopped, its players release here.':
    'Aún no hay jugadores de equipos eliminados: cuando un equipo sea eliminado, sus jugadores aparecerán aquí.',
  'This team has been chopped, so only the surviving teams can claim them.':
    'Este equipo fue eliminado, así que solo los equipos que siguen vivos pueden reclamarlos.',
  'This team has been chopped, so it can no longer add players.': 'Este equipo fue eliminado, así que ya no puede fichar jugadores.',
  'Lowest-confidence asset (no value signal).': 'El jugador con menos respaldo (sin datos de valor).',
  'Close to the chop line — prioritize a survival-relevant add this period.':
    'Cerca de la línea de corte: prioriza un fichaje que te ayude a sobrevivir este periodo.',
  'Safe — stand pat unless an obvious floor upgrade appears; conserve FAAB.':
    'A salvo: no te muevas salvo que aparezca una mejora clara de piso; guarda FAAB.',

  // Trades.
  'No players resolved for this trade.': 'No se encontraron los jugadores de este intercambio.',
  // The trade grade line (WarRoomTradeGradeLine) and the three reasons the War Room grader itself gives.
  'Not graded:': 'Sin nota:',
  'This trade could not be graded just now.': 'Este intercambio no se pudo calificar por ahora.',
  'Add something to both sides to grade this trade.': 'Agrega algo a ambos lados para calificar este intercambio.',
  'Trades are disabled in this league.': 'Los intercambios están desactivados en esta liga.',

  // Weekly plan.
  'Your team has been chopped.': 'Tu equipo fue eliminado.',
  'No moves left': 'No quedan movimientos',
  'Set the safest lineup': 'Pon la alineación más segura',
  'Start your highest-floor lineup — avoid risky boom/bust starts while safe.':
    'Pon tu alineación de piso más alto: evita apuestas de todo o nada mientras estés a salvo.',
  'CHOP ZONE — maximize this period to survive.': 'ZONA DE CORTE: saca el máximo de este periodo para sobrevivir.',
  'Close to the chop line — your best lineup counts automatically, so add the strongest scorer you can.':
    'Cerca de la línea de corte: tu mejor alineación cuenta sola, así que ficha al que más anote.',
  'Close to the chop line — secure your floor and consider an upside swing.':
    'Cerca de la línea de corte: asegura tu piso y considera una apuesta de techo.',
  'Bubble — one strong pickup can keep you clear of the chop.': 'En el límite: un buen fichaje puede mantenerte lejos de la eliminación.',
  'Bubble — play a strong floor and make selective moves.': 'En el límite: juega con un piso firme y muévete con cuidado.',
  'Safe — protect your lead and conserve FAAB.': 'A salvo: cuida tu ventaja y guarda FAAB.',
  'Survival risk is limited (no elimination line yet).': 'El riesgo aún no se puede medir (no hay línea de corte).',

  // Missing-data notes.
  'Survival risk is limited — the elimination line needs projected/period scores.':
    'El riesgo no se puede medir: la línea de corte necesita proyecciones o puntos del periodo.',
  'Floor analysis is limited — no projections/ADP to rank starter floors.':
    'El análisis de piso es limitado: no hay proyecciones ni ADP para ordenar a los titulares.',
  'Lineup ordering is structural only — no projections/ADP to rank floors.':
    'La alineación se ordenó solo por posición: no hay proyecciones ni ADP para comparar pisos.',
  'FAAB aggressiveness is a fallback — survival risk could not be computed.':
    'El nivel de gasto de FAAB es provisional: no se pudo calcular tu riesgo.',
  'FAAB budget unavailable — plan is qualitative (no bid amounts).':
    'No hay presupuesto de FAAB disponible: el plan no incluye montos.',
  'No eliminated-team dropped-player pool — specific add targets cannot be listed (target positions still apply).':
    'Aún no hay jugadores de equipos eliminados: no se pueden nombrar fichajes concretos (las posiciones objetivo siguen valiendo).',
  'No value signal for the involved players.': 'No hay datos de valor para los jugadores de este intercambio.',
  'Guilly config not found — elimination cadence unknown.': 'No se encontró la configuración de Guilly: no se sabe cada cuánto hay eliminación.',
  'No projected/period scores yet — the elimination line and survival margin cannot be computed (limited).':
    'Aún no hay proyecciones ni puntos del periodo: no se pueden calcular la línea de corte ni tu margen.',
  'No period scores recorded yet for the current week.': 'Aún no hay puntos registrados para la semana actual.',
  'No weekly projections — survival risk uses scores/standings only.':
    'No hay proyecciones semanales: el riesgo usa solo puntos y posiciones.',
  'FAAB budgets unavailable — FAAB plan is qualitative only.': 'No hay presupuestos de FAAB disponibles: el plan de FAAB no incluye montos.',
  'No eliminated-team dropped-player pool available yet.': 'Aún no hay jugadores de equipos eliminados.',
  'No injury data available.': 'No hay datos de lesiones.',
}

type Rule = readonly [RegExp, string | ((...m: string[]) => string)]

const adp = (n: string | undefined) => (n ? ` (ADP ${n})` : '')
const FAAB_POSTURE: Record<string, string> = { aggressive: 'agresivo', selective: 'selectivo', conserve: 'conservar', limited: 'limitado', none: 'sin ofertas' }

/** Sentences built with a name, a position or a number. Each is anchored, so at most one applies. */
const GUILLY_WARROOM_ES_RULES: readonly Rule[] = [
  // Panel.
  [/^week (\d+)$/, 'semana $1'],
  [/^Out since week (\d+)$/, 'Fuera desde la semana $1'],
  [/^([+-]?[\d.]+) points over the chop line$/, '$1 puntos sobre la línea de corte'],
  [/^([+-]?[\d.]+) over the chop line$/, '$1 sobre la línea de corte'],
  [/^(\d+) teams alive · (\d+) chopped$/, '$1 equipos vivos · $2 eliminados'],
  [/^(\d+) teams? chopped each week · danger within ([\d.]+) points of the chop line$/, (_m, n, pts) =>
    `${n === '1' ? '1 equipo eliminado' : `${n} equipos eliminados`} cada semana · peligro a menos de ${pts} puntos de la línea de corte`],
  [/^chopped in week (\d+)$/, 'eliminado en la semana $1'],
  [/^Floor risk: (\d+)\/100$/, 'Riesgo de piso: $1/100'],
  // Survival risk.
  [/^Chopped(?: in week (\d+))?: there is no lineup to set and no bids to make\.$/, (_m, wk) =>
    `Eliminado${wk ? ` en la semana ${wk}` : ''}: no hay alineación que poner ni ofertas que hacer.`],
  [/^(\d+) active teams; (\d+) chopped per period\.$/, (_m, a, c) => `${a} equipos vivos; ${c === '1' ? '1 eliminado' : `${c} eliminados`} por periodo.`],
  // Roster risk.
  [/^(\d+) rostered (\S+) for (\d+) starting slot\(s\) — a hole drags your weekly floor down\.$/,
    '$1 $2 en plantilla para $3 puesto(s) titular(es): un hueco baja tu piso de cada semana.'],
  [/^(\S+) floor is low \(top projection ~([\d.]+)\) — a quiet week here can sink you\.$/,
    'El piso en $1 es bajo (mejor proyección ~$2): una semana floja aquí puede hundirte.'],
  [/^(\S+): (\d+)\/(\d+) starters\.$/, '$1: $2/$3 titulares.'],
  // Lineup safety.
  [/^No eligible (\S+) available\.$/, 'No hay $1 elegible disponible.'],
  // FAAB.
  [/^FAAB remaining (\S+); suggested max bid ~(\S+) \((\d+)%\)\.$/, 'FAAB restante: $1; oferta máxima sugerida ~$2 ($3%).'],
  [/^Max bid ~(\S+) \((\d+)% of remaining\)\.$/, 'Oferta máxima ~$1 ($2% de lo que queda).'],
  [/^FAAB: (aggressive|selective|conserve|limited|none)$/, (_m, p) => `FAAB: ${FAAB_POSTURE[p] ?? p}`],
  // Adds and drops.
  [/^Fills (\S+) need(?: \(ADP ([\d.]+)\))? from an eliminated team's pool\.$/, (_m, pos, n) => `Cubre tu necesidad en ${pos}${adp(n)}; viene de un equipo eliminado.`],
  [/^Best available (\S+)(?: \(ADP ([\d.]+)\))? from an eliminated team's pool\.$/, (_m, pos, n) => `El mejor ${pos} disponible${adp(n)}; viene de un equipo eliminado.`],
  [/^Lowest floor on the roster \(([\d.-]+)\)\.$/, 'El piso más bajo de la plantilla ($1).'],
  [/^Target positions: (.+)\.$/, 'Posiciones objetivo: $1.'],
  [/^Addresses your (\S+) weakness(?: \(ADP ([\d.]+)\))?\.$/, (_m, pos, n) => `Cubre tu debilidad en ${pos}${adp(n)}.`],
  [/^(\S+) depth(?: \(ADP ([\d.]+)\))?\.$/, (_m, pos, n) => `Profundidad en ${pos}${adp(n)}.`],
  [/^(\d+) address a current weakness — strong survival-relevant adds\.$/, '$1 cubren una debilidad actual: buenos fichajes para sobrevivir.'],
  // Trades.
  [/^League grade: You ([A-F]) · Them ([A-F])$/, 'Nota de la liga: tú $1 · ellos $2'],
  [/^You get ([\d,]+) for ([\d,]+) in league value$/, 'Recibes $1 por $2 en valor de liga'],
  [/^Trading (.+) worsens an elimination-risk (\S+) weakness\.$/, 'Intercambiar a $1 agrava una debilidad en $2 que te acerca a la eliminación.'],
  // Weekly plan.
  [/^You are at survival risk — start a high-floor core but consider a ceiling swing(?: \(e\.g\. (.+)\))?\.$/, (_m, who) =>
    `Estás en riesgo: alinea una base de piso alto, pero considera una apuesta de techo${who ? ` (p. ej., ${who})` : ''}.`],
  [/^Address (\S+) weakness$/, 'Cubrir la debilidad en $1'],
  [/^Consider adding (.+) \((\S+)\)\.$/, 'Considera fichar a $1 ($2).'],
  [/^Target (.+) on waivers — (no pool listed yet|from the eliminated-team pool)\.$/, (_m, pos, pool) =>
    `Busca ${pos} en agentes libres: ${pool === 'no pool listed yet' ? 'aún no hay jugadores liberados' : 'entre los jugadores de equipos eliminados'}.`],
]

/** Spanish for a War Room sentence, or null when this file does not know it. */
export function guillyWarRoomEs(english: string): string | null {
  const fixed = GUILLY_WARROOM_ES[english]
  if (fixed != null) return fixed
  for (const [pattern, to] of GUILLY_WARROOM_ES_RULES) {
    if (pattern.test(english)) return english.replace(pattern, to as never)
  }
  return null
}
