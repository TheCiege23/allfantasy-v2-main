import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/** The sentences lib/core-app/leagueCareer.ts writes: why a section is empty, and the trade story's awards. */
const es = countIn('es')

export const leagueCareerFactMessages = defineMessages({
  en: {
    couldNotRead: 'this league could not be read',
    notStarted:
      'this league has not played a week yet. Your career here starts once week 1’s games are final — every score after that lands on this screen.',
    noFinishedWeek:
      'no finished week is on file for this league yet — no head-to-head results and no weekly team scores. Once a week’s games are final and the league next syncs, your record here starts.',
    unknownTeam:
      'we cannot tell which team in this league is yours, and every figure on this screen is about your team specifically',
    notYourHistory:
      'this league has matchup history on file, but none of it involves your team — either the roster was claimed after those seasons or the historical rows belong to a different manager slot',
    unnamedTeam: 'Unnamed team',
    unknownTeamName: 'Unknown team',
    unknownPartner: 'Unknown partner',

    storyNoId: 'Trade history has no provider league id.',
    storyNotRun: 'The historical trade grading pass has not run for this league yet.',
    storyNoIdentity: 'Your manager identity is not linked to this trade history.',
    storyNoTrades: 'No completed trade involving your team is in this league history.',

    partners: 'Favorite trade partners',
    partnersNote: 'Most deals together',
    active: 'The active desk',
    activeNote: 'Most trades completed',
    quiet: 'The quiet desk',
    quietNote: 'Fewest trades completed',
    frenemies: 'Frenemies',
    frenemiesNote: 'Still waiting on their first deal',
    tradeCount: (n: number) => `${n} trades`,

    gradeNoId: 'this league has no platform id on file, and trade grades are keyed on it',
    gradeNotRun:
      'this league’s trades have not been graded yet. Grading walks every season after each trade to see what the pieces actually did, and that pass has not run here.',
    gradeNoIdentity: 'we cannot match your account to a manager in this league’s trade history',
    gradeNoTrades:
      'you have not made a trade in this league. There is nothing to grade, which is not the same as grading badly.',
    gradeSample: (trades: number, seasons: number) =>
      `${trades} ${trades === 1 ? 'trade' : 'trades'} across ${seasons} ${seasons === 1 ? 'season' : 'seasons'}`,

    waiverNoFaab:
      'this league does not run FAAB, so claims carry no bid to measure. A waiver grade compares what you paid against what the room pays, and there is no price here.',
    waiverNoBids:
      'winning FAAB bid amounts are not stored when waiver activity is ingested, so there is no bidding history to price your claims against. The scale is defined and waiting on the amounts.',
  },
  es: {
    couldNotRead: 'no pudimos leer esta liga',
    notStarted:
      'esta liga todavía no ha jugado ninguna semana. Tu trayectoria aquí empieza cuando terminen los partidos de la semana 1, y cada resultado posterior aparecerá en esta pantalla.',
    noFinishedWeek:
      'todavía no hay ninguna semana terminada registrada en esta liga: ni resultados cara a cara ni puntos semanales por equipo. Cuando termine una semana y la liga se vuelva a sincronizar, empezará tu récord aquí.',
    unknownTeam:
      'no podemos saber cuál de los equipos de esta liga es el tuyo, y todas las cifras de esta pantalla son de tu equipo',
    notYourHistory:
      'esta liga tiene historial de partidos, pero ninguno es de tu equipo: o reclamaste la plantilla después de esas temporadas, o esos registros son de otro mánager',
    unnamedTeam: 'Equipo sin nombre',
    unknownTeamName: 'Equipo desconocido',
    unknownPartner: 'Mánager desconocido',

    storyNoId: 'El historial de intercambios no tiene el identificador de la liga en su plataforma.',
    storyNotRun: 'Todavía no se han evaluado los intercambios históricos de esta liga.',
    storyNoIdentity: 'Tu identidad de mánager no está vinculada a este historial de intercambios.',
    storyNoTrades: 'En el historial de esta liga no hay ningún intercambio completado de tu equipo.',

    partners: 'Socios favoritos',
    partnersNote: 'Más intercambios entre sí',
    active: 'El más activo',
    activeNote: 'Más intercambios completados',
    quiet: 'El más tranquilo',
    quietNote: 'Menos intercambios completados',
    frenemies: 'Amigos y rivales',
    frenemiesNote: 'Aún esperan su primer intercambio',
    tradeCount: (n) => es(n, 'intercambio', 'intercambios'),

    gradeNoId:
      'esta liga no tiene registrado su identificador de plataforma, y las notas de intercambios dependen de él',
    gradeNotRun:
      'los intercambios de esta liga todavía no se han evaluado. Para hacerlo revisamos cada temporada posterior a cada intercambio y vemos qué rindió de verdad cada pieza, y aquí eso aún no se ha hecho.',
    gradeNoIdentity: 'no podemos relacionar tu cuenta con ningún mánager del historial de intercambios de esta liga',
    gradeNoTrades:
      'no has hecho ningún intercambio en esta liga. No hay nada que evaluar, que no es lo mismo que sacar mala nota.',
    gradeSample: (trades, seasons) =>
      `${es(trades, 'intercambio', 'intercambios')} en ${es(seasons, 'temporada', 'temporadas')}`,

    waiverNoFaab:
      'esta liga no usa FAAB, así que los reclamos no tienen una oferta que medir. La nota de reclamos compara lo que pagaste con lo que paga el resto, y aquí no hay precio.',
    waiverNoBids:
      'los montos de las ofertas FAAB ganadoras no se guardan cuando registramos los reclamos, así que no hay un historial de ofertas con el que comparar los tuyos. La escala ya está definida y espera esos montos.',
  },
})
