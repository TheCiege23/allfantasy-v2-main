/**
 * Position codes in words, for the public player pages. Pure.
 *
 * Per sport, because the codes collide: C is a center in basketball, a catcher in baseball and an offensive
 * lineman in football, and G is a guard, a goalie or a lineman. A code with no entry is left off the page.
 */
type Words = { one: string; many: string }
type Position = { en: Words; es: Words }

const p = (en: string, enMany: string, es: string, esMany: string): Position => ({
  en: { one: en, many: enMany },
  es: { one: es, many: esMany },
})

const OFFENSIVE_LINE = p('offensive lineman', 'offensive linemen', 'liniero ofensivo', 'linieros ofensivos')
const DEFENSIVE_LINE = p('defensive lineman', 'defensive linemen', 'liniero defensivo', 'linieros defensivos')
const LINEBACKER = p('linebacker', 'linebackers', 'apoyador', 'apoyadores')
const SAFETY = p('safety', 'safeties', 'profundo', 'profundos')
const RUNNING_BACK = p('running back', 'running backs', 'corredor', 'corredores')
const OUTFIELDER = p('outfielder', 'outfielders', 'jardinero', 'jardineros')
const PITCHER = p('pitcher', 'pitchers', 'lanzador', 'lanzadores')

const FOOTBALL: Record<string, Position> = {
  QB: p('quarterback', 'quarterbacks', 'mariscal de campo', 'mariscales de campo'),
  RB: RUNNING_BACK,
  HB: RUNNING_BACK,
  FB: p('fullback', 'fullbacks', 'fullback', 'fullbacks'),
  WR: p('wide receiver', 'wide receivers', 'receptor', 'receptores'),
  TE: p('tight end', 'tight ends', 'ala cerrada', 'alas cerradas'),
  K: p('kicker', 'kickers', 'pateador', 'pateadores'),
  PK: p('kicker', 'kickers', 'pateador', 'pateadores'),
  P: p('punter', 'punters', 'despejador', 'despejadores'),
  LS: p('long snapper', 'long snappers', 'centro largo', 'centros largos'),
  OL: OFFENSIVE_LINE,
  OT: OFFENSIVE_LINE,
  OG: OFFENSIVE_LINE,
  T: OFFENSIVE_LINE,
  G: OFFENSIVE_LINE,
  C: OFFENSIVE_LINE,
  DL: DEFENSIVE_LINE,
  DE: DEFENSIVE_LINE,
  DT: DEFENSIVE_LINE,
  NT: DEFENSIVE_LINE,
  EDGE: DEFENSIVE_LINE,
  LB: LINEBACKER,
  ILB: LINEBACKER,
  OLB: LINEBACKER,
  MLB: LINEBACKER,
  DB: p('defensive back', 'defensive backs', 'defensivo secundario', 'defensivos secundarios'),
  CB: p('cornerback', 'cornerbacks', 'esquinero', 'esquineros'),
  S: SAFETY,
  SS: SAFETY,
  FS: SAFETY,
}

const BASKETBALL: Record<string, Position> = {
  PG: p('point guard', 'point guards', 'base', 'bases'),
  SG: p('shooting guard', 'shooting guards', 'escolta', 'escoltas'),
  G: p('guard', 'guards', 'base', 'bases'),
  SF: p('small forward', 'small forwards', 'alero', 'aleros'),
  PF: p('power forward', 'power forwards', 'ala-pívot', 'ala-pívots'),
  F: p('forward', 'forwards', 'alero', 'aleros'),
  GF: p('guard', 'guards', 'base', 'bases'),
  FC: p('forward', 'forwards', 'alero', 'aleros'),
  C: p('center', 'centers', 'pívot', 'pívots'),
}

const HOCKEY: Record<string, Position> = {
  C: p('center', 'centers', 'centro', 'centros'),
  LW: p('left wing', 'left wings', 'extremo izquierdo', 'extremos izquierdos'),
  RW: p('right wing', 'right wings', 'extremo derecho', 'extremos derechos'),
  W: p('wing', 'wings', 'extremo', 'extremos'),
  F: p('forward', 'forwards', 'delantero', 'delanteros'),
  D: p('defenseman', 'defensemen', 'defensa', 'defensas'),
  G: p('goalie', 'goalies', 'portero', 'porteros'),
}

const BASEBALL: Record<string, Position> = {
  P: PITCHER,
  SP: PITCHER,
  RP: PITCHER,
  C: p('catcher', 'catchers', 'receptor', 'receptores'),
  '1B': p('first baseman', 'first basemen', 'primera base', 'primeras bases'),
  '2B': p('second baseman', 'second basemen', 'segunda base', 'segundas bases'),
  '3B': p('third baseman', 'third basemen', 'tercera base', 'terceras bases'),
  SS: p('shortstop', 'shortstops', 'campocorto', 'campocortos'),
  IF: p('infielder', 'infielders', 'jugador de cuadro', 'jugadores de cuadro'),
  OF: OUTFIELDER,
  LF: OUTFIELDER,
  CF: OUTFIELDER,
  RF: OUTFIELDER,
  TWP: p('two-way player', 'two-way players', 'jugador de dos vías', 'jugadores de dos vías'),
  DH: p('designated hitter', 'designated hitters', 'bateador designado', 'bateadores designados'),
}

const BY_SPORT: Record<string, Record<string, Position>> = {
  NFL: FOOTBALL,
  NCAAF: FOOTBALL,
  NBA: BASKETBALL,
  NCAAB: BASKETBALL,
  NHL: HOCKEY,
  MLB: BASEBALL,
}

/** "running back" / "corredor". Null for a code this sport has no words for. */
export function positionWords(sport: string, position: string | null | undefined, lang: 'en' | 'es'): Words | null {
  const code = String(position ?? '').trim().toUpperCase()
  return BY_SPORT[sport]?.[code]?.[lang] ?? null
}

/** A football team's defense is a "player" in fantasy: it has a page, but it cannot be injured. */
export function isTeamDefense(sport: string, position: string | null | undefined): boolean {
  return sport === 'NFL' && /^(DEF|DST|D\/ST)$/i.test(String(position ?? '').trim())
}
