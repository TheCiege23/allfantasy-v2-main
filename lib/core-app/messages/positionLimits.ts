import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { PositionLimitDrafts } from '@/lib/league/positionLimitsFit'

/**
 * Position limits (lib/league/positionLimits.ts): the League Settings card, the create form, the hub's row, and the refusal a manager
 * sees. The refusal is written in English on the server; `positionLimitText` says it in the reader's language.
 */
const FOOTBALL_EN: Record<string, string> = {
  QB: 'Quarterback', RB: 'Running back', WR: 'Wide receiver', TE: 'Tight end', K: 'Kicker', DEF: 'Team defense',
  DL: 'Defensive line', LB: 'Linebacker', DB: 'Defensive back',
}
const FOOTBALL_ES: Record<string, string> = {
  QB: 'Mariscal de campo', RB: 'Corredor', WR: 'Receptor abierto', TE: 'Ala cerrada', K: 'Pateador', DEF: 'Defensa del equipo',
  DL: 'Línea defensiva', LB: 'Apoyador', DB: 'Defensivo secundario',
}
const BASKETBALL_EN: Record<string, string> = { G: 'Guards', F: 'Forwards', C: 'Centers' }
const BASKETBALL_ES: Record<string, string> = { G: 'Bases y escoltas', F: 'Aleros y ala-pívots', C: 'Pívots' }

type Names = Record<string, Record<string, string>>

const NAMES_EN: Names = {
  NFL: FOOTBALL_EN,
  NCAAF: FOOTBALL_EN,
  NBA: BASKETBALL_EN,
  NCAAB: BASKETBALL_EN,
  MLB: { C: 'Catcher', '1B': 'First base', '2B': 'Second base', '3B': 'Third base', SS: 'Shortstop', OF: 'Outfield', DH: 'Designated hitter', P: 'Pitchers' },
  NHL: { C: 'Centers', W: 'Wingers', D: 'Defense', G: 'Goalies' },
  SOCCER: { GK: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', FWD: 'Forwards' },
}
const NAMES_ES: Names = {
  NFL: FOOTBALL_ES,
  NCAAF: FOOTBALL_ES,
  NBA: BASKETBALL_ES,
  NCAAB: BASKETBALL_ES,
  MLB: { C: 'Receptor', '1B': 'Primera base', '2B': 'Segunda base', '3B': 'Tercera base', SS: 'Campocorto', OF: 'Jardineros', DH: 'Bateador designado', P: 'Lanzadores' },
  NHL: { C: 'Centros', W: 'Extremos', D: 'Defensas', G: 'Porteros' },
  SOCCER: { GK: 'Porteros', DEF: 'Defensas', MID: 'Centrocampistas', FWD: 'Delanteros' },
}

export const positionLimitsMessages = defineMessages({
  en: {
    title: 'Position limits',
    intro: 'The most players a team can hold at one position. IR and taxi players don’t count.',
    appliesTo: (drafts: PositionLimitDrafts): string =>
      drafts === 'none' ? 'Applies to pickups, waiver claims and trades. This league’s drafts have no limit.'
        : drafts === 'startup' ? 'Applies to pickups, waiver claims, trades and the startup draft. Rookie drafts have no limit.'
          : 'Applies to pickups, waiver claims, trades and the draft.',
    changeLater: 'You can change this later in League Settings.',
    noLimit: 'No limit',
    none: 'No limits',
    starts: (n: number) => (n === 1 ? 'Starts 1' : `Starts ${n}`),
    name: (sport: string, position: string) => NAMES_EN[sport]?.[position] ?? position,
    limitFor: (name: string) => `Limit for ${name}`,
    save: 'Save limits',
    saving: 'Saving…',
    saved: 'Position limits saved.',
    failed: 'Those limits didn’t save. Try again.',
    overTitle: 'Already over a limit',
    overNote: 'These teams keep their players. They can’t add another at that position until they are under the limit.',
    over: (team: string | null, count: number, position: string, limit: number) => `${team ?? 'A team'}: ${count} at ${position} (limit ${limit})`,
    refusedYou: (count: number, position: string, limit: number) => `Position limit: You would have ${count} at ${position}, and this league allows ${limit}.`,
    refusedTeam: (team: string, count: number, position: string, limit: number) => `Position limit: ${team} would have ${count} at ${position}, and this league allows ${limit}.`,
    otherTeam: 'The other team',
    oneTeam: 'One team',
    cannotFill: (slots: string) => `With these position limits a team could not fill every starting spot (${slots}). Raise the limit for a position that starts there.`,
    tooFew: (allowed: number, spots: number) => `These position limits allow ${allowed} players in all, but a team has ${spots} spots. Raise one, or leave a position with no limit.`,
    rosterCannotFill: (slots: string) => `This roster does not fit your position limits: a team could not fill every starting spot (${slots}). Change the limits first.`,
    rosterTooFew: (allowed: number, spots: number) => `This roster does not fit your position limits: they allow ${allowed} players in all and it has ${spots} spots. Change the limits first.`,
  },
  es: {
    title: 'Límites por posición',
    intro: 'El máximo de jugadores que un equipo puede tener en una posición. Los de IR y taxi no cuentan.',
    appliesTo: (drafts: PositionLimitDrafts): string =>
      drafts === 'none' ? 'Se aplica a fichajes, reclamos e intercambios. Los drafts de esta liga no tienen límite.'
        : drafts === 'startup' ? 'Se aplica a fichajes, reclamos, intercambios y el draft inicial. Los drafts de novatos no tienen límite.'
          : 'Se aplica a fichajes, reclamos, intercambios y el draft.',
    changeLater: 'Puedes cambiarlo después en la configuración de la liga.',
    noLimit: 'Sin límite',
    none: 'Sin límites',
    starts: (n: number) => (n === 1 ? '1 titular' : `${n} titulares`),
    name: (sport: string, position: string) => NAMES_ES[sport]?.[position] ?? position,
    limitFor: (name: string) => `Límite para ${name}`,
    save: 'Guardar límites',
    saving: 'Guardando…',
    saved: 'Límites por posición guardados.',
    failed: 'No se guardaron los límites. Inténtalo de nuevo.',
    overTitle: 'Ya superan un límite',
    overNote: 'Estos equipos conservan a sus jugadores. No pueden añadir otro en esa posición hasta estar por debajo del límite.',
    over: (team: string | null, count: number, position: string, limit: number) => `${team ?? 'Un equipo'}: ${count} en ${position} (límite ${limit})`,
    refusedYou: (count: number, position: string, limit: number) => `Límite por posición: tendrías ${count} en ${position} y esta liga permite ${limit}.`,
    refusedTeam: (team: string, count: number, position: string, limit: number) => `Límite por posición: ${team} tendría ${count} en ${position} y esta liga permite ${limit}.`,
    otherTeam: 'El otro equipo',
    oneTeam: 'Un equipo',
    cannotFill: (slots: string) => `Con estos límites un equipo no podría cubrir todos los puestos titulares (${slots}). Sube el límite de una posición que juegue ahí.`,
    tooFew: (allowed: number, spots: number) => `Estos límites permiten ${allowed} jugadores en total, pero un equipo tiene ${spots} plazas. Sube alguno o deja una posición sin límite.`,
    rosterCannotFill: (slots: string) => `Esta plantilla no cabe en tus límites por posición: un equipo no podría cubrir todos los puestos titulares (${slots}). Cambia los límites primero.`,
    rosterTooFew: (allowed: number, spots: number) => `Esta plantilla no cabe en tus límites por posición: permiten ${allowed} jugadores en total y tiene ${spots} plazas. Cambia los límites primero.`,
  },
})

/** `{ QB: 3, K: 1 }` as "QB 3 · K 1", or "No limits". */
export function positionLimitsSummary(language: string | null | undefined, limits: Readonly<Record<string, number>>): string {
  const rows = Object.entries(limits).map(([position, limit]) => `${position} ${limit}`)
  return rows.length ? rows.join(' · ') : messagesFor(positionLimitsMessages, language).none
}

const REFUSED = /^Position limit: (.+) would have (\d+) at (\S+), and this league allows (\d+)\.$/
const CANNOT_FILL = /^(With these position limits a team|This roster does not fit your position limits: a team) could not fill every starting spot \(([^)]*)\)\. /
const TOO_FEW = /^(?:(These) position limits allow|This roster does not fit your position limits: they allow) (\d+) players in all(?:, but a team| and it) has (\d+) spots\. /

/** A position-limit message from the server in the reader's language. Any other text comes back unchanged. */
export function positionLimitText(language: string | null | undefined, text: string): string {
  const m = messagesFor(positionLimitsMessages, language)
  const refused = REFUSED.exec(text)
  if (refused) {
    const [, who, count, position, limit] = refused as unknown as [string, string, string, string, string]
    if (who === 'You') return m.refusedYou(Number(count), position, Number(limit))
    const team = who === 'The other team' ? m.otherTeam : who === 'One team' ? m.oneTeam : who
    return m.refusedTeam(team, Number(count), position, Number(limit))
  }
  const cannotFill = CANNOT_FILL.exec(text)
  if (cannotFill) return cannotFill[1]!.startsWith('With') ? m.cannotFill(cannotFill[2]!) : m.rosterCannotFill(cannotFill[2]!)
  const tooFew = TOO_FEW.exec(text)
  if (tooFew) return tooFew[1] ? m.tooFew(Number(tooFew[2]), Number(tooFew[3])) : m.rosterTooFew(Number(tooFew[2]), Number(tooFew[3]))
  return text
}
