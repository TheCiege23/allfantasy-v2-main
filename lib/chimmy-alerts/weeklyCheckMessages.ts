import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { designationText } from '@/lib/core-app/playerFinderCopy'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * What Chimmy's weekly lineup and waiver checks say, in each manager's own language
 * (`UserProfile.preferredLanguage`): the bell, the phone, the email, and the question the alert types
 * for you. An alert is written once, when it is sent, because a phone cannot re-word one it already
 * showed.
 *
 * The English is the checks' English byte for byte (`lineup-check`, `waiver-check` and
 * `sport-waiver-check` tests pin it). ⚠ Spanish never says «waiver»: the wire is «agentes libres».
 *
 * `who` is "Name (POS, TEAM)". `gain` arrives formatted, without its sign.
 */

const list = (and: string) => (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`

/** The feed writes "Out", "OUT" and "Suspension"; the Spanish is Player Finder's word for each. An abbreviation (IR, PUP) stays. */
function injuryEs(status: string): string {
  const title = status.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
  const word = designationText(title, 'es')
  return word === title ? status : word
}

const SPORT_ES: Record<string, string> = {
  'College football': 'Fútbol americano universitario',
  'College basketball': 'Baloncesto universitario',
  Soccer: 'Fútbol',
}

export const weeklyCheckMessages = defineMessages({
  en: {
    list: list('and'),
    yourLeague: 'your league',
    yourLeagueHeading: 'Your league',
    turnOnAlerts: 'Turn on alerts',
    wantOnPhone: 'Want these on your phone before kickoff?',

    /* ── The lineup check ── */
    lineupPrompt: (prompt: string): string => prompt,
    lineupTitle: (fixes: number, league: string) => `Chimmy's lineup check: ${fixes} ${fixes === 1 ? 'fix' : 'fixes'} for ${league}`,
    lineupTitleMany: (fixes: number, leagues: number) => `Chimmy's lineup check: ${fixes} ${fixes === 1 ? 'fix' : 'fixes'} across ${leagues} leagues`,
    emptySpots: (n: number): string => (n === 1 ? 'A starting spot is empty.' : `${n} starting spots are empty.`),
    onBye: (who: string, week: number) => `${who} is starting but is on a bye in week ${week}.`,
    noTeam: (who: string) => `${who} is starting but is not on a team — released or unsigned.`,
    ruledOut: (who: string, status: string | null) => `${who} is starting but listed ${status}.`,
    gain: (gain: string) => ` (+${gain} projected pts)`,
    swap: (start: string, bench: string, gain: string) => `Start ${start} over ${bench}${gain}.`,
    reshuffle: (start: string, bench: string | null, gain: string) => `Start ${start}${bench ? `, bench ${bench}` : ''}${gain}.`,
    reviewLineup: 'Review lineup',
    lineupEmailCategory: (week: number) => `Week ${week} · Lineup check`,
    lineupEmailTitle: (n: number) => `${n} ${n === 1 ? 'lineup change' : 'lineup changes'} to review`,
    lineupEmailSummary: 'Check your starters before kickoff. Projections use your league’s scoring.',
    start: (names: string) => `Start ${names}`,
    bench: (names: string) => `Bench ${names}`,
    projectedPts: (gain: string) => `+${gain} projected pts`,
    startingListed: (status: string | null) => `Starting · Listed ${status}`,
    startingNoProjection: (week: number) => `Starting · No Week ${week} projection`,
    startingTeamUnverified: 'Starting · Current team unverified',

    /* ── The waiver check: the NFL's, then every other sport's ── */
    pickupPrompt: (add: string, drop: string) => `Should I pick up ${add} and drop ${drop}?`,
    pickTitle: (league: string, player: string, gain: string) => `Chimmy's waiver pick for ${league}: ${player} (+${gain} pts)`,
    pickTitleMany: (n: number) => `Chimmy's waiver picks: ${n} upgrades across your leagues`,
    pick: (add: string, drop: string, gain: string, week: number, faab: string) => `add ${add}, drop ${drop} — +${gain} projected pts in week ${week}${faab}.`,
    faabLeft: (money: string) => ` · ${money} FAAB left`,
    add: (who: string) => `Add ${who}`,
    drop: (name: string) => `Drop ${name}`,
    reviewPickup: 'Review pickup',
    viewWaivers: 'View waivers',
    waiverEmailCategory: (week: number) => `Week ${week} · Waivers`,
    waivers: 'Waivers',
    waiverEmailTitle: (n: number): string => (n === 1 ? 'One pickup to review' : `${n} pickups to review`),
    waiverEmailSummary: 'Confirm each player is available before placing a claim.',

    sport: (label: string): string => label,
    sportPickTitle: (sport: string, league: string, player: string, gain: string) => `Chimmy's ${sport} waiver pick for ${league}: ${player} (+${gain} pts/game)`,
    sportPickTitleMany: (n: number, sports: string) => `Chimmy's waiver picks: ${n} upgrades across your ${sports} leagues`,
    sportPick: (add: string, drop: string, gain: string, faab: string) => `add ${add}, drop ${drop} — +${gain} pts per game${faab}.`,
    perGame: (pts: string) => `${pts} pts/game`,
    sportGain: (gain: string, basis: string) => `+${gain} pts per game ${basis}`,
    basisValueBoard: "on this league's own value board",
    basisLeagueScoring: "under this league's scoring",
    basisDefaultScoring: (sport: string) => `on AllFantasy's default ${sport} scoring`,
    sportEmailSummary: 'Gains are per game. Confirm each player is available before placing a claim.',
  },
  es: {
    list: list('y'),
    yourLeague: 'tu liga',
    yourLeagueHeading: 'Tu liga',
    turnOnAlerts: 'Activar alertas',
    wantOnPhone: '¿Las quieres en tu teléfono antes de que empiecen los partidos?',

    lineupPrompt: (prompt) => coreUiCopy(prompt, 'es'),
    lineupTitle: (fixes, league) => `Chimmy revisó tu alineación: ${fixes} ${fixes === 1 ? 'cambio' : 'cambios'} en ${league}`,
    lineupTitleMany: (fixes, leagues) => `Chimmy revisó tus alineaciones: ${fixes} ${fixes === 1 ? 'cambio' : 'cambios'} en ${leagues} ligas`,
    emptySpots: (n) => (n === 1 ? 'Hay un puesto titular vacío.' : `Hay ${n} puestos titulares vacíos.`),
    onBye: (who, week) => `${who} es titular, pero descansa en la semana ${week}.`,
    noTeam: (who) => `${who} es titular, pero no tiene equipo: fue liberado o no ha firmado.`,
    ruledOut: (who, status) => `${who} es titular, pero figura como «${injuryEs(status ?? '')}».`,
    gain: (gain) => ` (+${gain} pts proyectados)`,
    swap: (start, bench, gain) => `Alinea a ${start} en lugar de ${bench}${gain}.`,
    reshuffle: (start, bench, gain) => `Alinea a ${start}${bench ? ` y deja en la banca a ${bench}` : ''}${gain}.`,
    reviewLineup: 'Revisar alineación',
    lineupEmailCategory: (week) => `Semana ${week} · Revisión de alineación`,
    lineupEmailTitle: (n) => `${n} ${n === 1 ? 'cambio' : 'cambios'} de alineación por revisar`,
    lineupEmailSummary: 'Revisa a tus titulares antes de que empiecen los partidos. Las proyecciones usan la puntuación de tu liga.',
    start: (names) => `Alinea a ${names}`,
    bench: (names) => `A la banca: ${names}`,
    projectedPts: (gain) => `+${gain} pts proyectados`,
    startingListed: (status) => `Titular · Figura como «${injuryEs(status ?? '')}»`,
    startingNoProjection: (week) => `Titular · Sin proyección para la semana ${week}`,
    startingTeamUnverified: 'Titular · Equipo actual sin verificar',

    pickupPrompt: (add, drop) => `¿Debo añadir a ${add} y soltar a ${drop}?`,
    pickTitle: (league, player, gain) => `Chimmy recomienda a ${player} para ${league} (+${gain} pts)`,
    pickTitleMany: (n) => `Agentes libres de Chimmy: ${n} mejoras en tus ligas`,
    pick: (add, drop, gain, week, faab) => `añade a ${add} y suelta a ${drop} — +${gain} pts proyectados en la semana ${week}${faab}.`,
    faabLeft: (money) => ` · te quedan ${money} de FAAB`,
    add: (who) => `Añade a ${who}`,
    drop: (name) => `Suelta a ${name}`,
    reviewPickup: 'Revisar recomendación',
    viewWaivers: 'Ver agentes libres',
    waiverEmailCategory: (week) => `Semana ${week} · Agentes libres`,
    waivers: 'Agentes libres',
    waiverEmailTitle: (n) => (n === 1 ? 'Una recomendación por revisar' : `${n} recomendaciones por revisar`),
    waiverEmailSummary: 'Confirma que cada jugador siga disponible antes de hacer un reclamo.',

    sport: (label) => SPORT_ES[label] ?? label,
    sportPickTitle: (sport, league, player, gain) => `Chimmy recomienda a ${player} para ${league} (${sport}, +${gain} pts por partido)`,
    sportPickTitleMany: (n, sports) => `Agentes libres de Chimmy: ${n} mejoras en tus ligas de ${sports}`,
    sportPick: (add, drop, gain, faab) => `añade a ${add} y suelta a ${drop} — +${gain} pts por partido${faab}.`,
    perGame: (pts) => `${pts} pts por partido`,
    sportGain: (gain, basis) => `+${gain} pts por partido ${basis}`,
    basisValueBoard: 'según los valores de esta liga',
    basisLeagueScoring: 'con la puntuación de esta liga',
    basisDefaultScoring: (sport) => `con la puntuación estándar de AllFantasy para ${sport}`,
    sportEmailSummary: 'Las mejoras son por partido. Confirma que cada jugador siga disponible antes de hacer un reclamo.',
  },
})
