import type { ChimmyLeagueSnapshot } from './chimmy-league-snapshot'

/** Deliberately whole questions. A second clause or an ambiguous scope needs the normal engine. */
export function directFact(question: string, league: ChimmyLeagueSnapshot | null, es: boolean): string | null {
  const q = question.trim().toLowerCase().replace(/[?.!]+$/, '').replace(/^¿/, '').replace(/\s+/g, ' ')
  if (/^(hi|hello|hey|hola|buenas)( chimmy)?$/.test(q)) {
    return es ? '¡Hola! ¿Quieres revisar tu equipo, el draft o las reglas de tu liga?' : 'Hi! Want to check your lineup, draft or league settings?'
  }
  if (/^(thanks|thank you|gracias)( chimmy)?$/.test(q)) return es ? '¡De nada!' : 'You’re welcome!'
  if (!league) return null
  if (/^(how many teams (are )?in (this|my|our) league|what is (my|our|the) league size|cuántos equipos hay en (mi|esta|nuestra) liga)$/.test(q) &&
      league.leagueSize && league.leagueSize > 0) {
    return es ? `La liga está configurada para ${league.leagueSize} equipos.` : `The league is set up for ${league.leagueSize} teams.`
  }
  if (/^(what (is|are) (my|our|this) league'?s? (scoring|scoring format|scoring settings)|what scoring (format )?do we use|qué formato de puntuación usamos)$/.test(q) &&
      league.scoring?.trim() && /^[\p{L}\d ._-]{1,50}$/u.test(league.scoring)) {
    return es ? `El formato de puntuación guardado es ${league.scoring}.` : `The saved scoring format is ${league.scoring}.`
  }
  if (/^(what (is )?(season|year) (is )?(this|our|my) league( in)?|en qué temporada está mi liga)$/.test(q) && league.season > 0) {
    return es ? `La temporada guardada es ${league.season}.` : `The selected league is on the ${league.season} season.`
  }
  if (/^(how many keepers (do we get|are allowed|can i keep)|cuántos jugadores puedo conservar)$/.test(q) && league.keeperCount != null && league.keeperCount >= 0) {
    return es ? `El límite guardado es de ${league.keeperCount} jugadores.` : `The saved keeper limit is ${league.keeperCount}.`
  }
  return null
}

export function opponentQuestion(question: string): boolean {
  return /^(?:who (?:(?:do i play|am i playing)(?: next(?: week)?)?|is my (?:next )?opponent(?: next week)?)|¿?contra quién juego(?: después| la próxima semana)?)\??$/i.test(question.trim())
}

/** Only call with the snapshot returned by loadLeagueGroundingForUser for this user. */
export async function quickLeagueAnswer(question: string, league: ChimmyLeagueSnapshot | null, userId: string, es: boolean) {
  const answer = directFact(question, league, es)
  if (answer || !league || !opponentQuestion(question)) return answer
  const { directOpponent } = await import('./matchupPreviewGrounding')
  const followingWeek = /(?:next week|la próxima semana)\??$/i.test(question.trim())
  const match = await directOpponent(league.id, userId, undefined, followingWeek)
  if (!match) return null
  return es ? `En la semana ${match.week} juegas contra ${match.opponent}.`
    : `Your Week ${match.week} opponent is ${match.opponent}.`
}
