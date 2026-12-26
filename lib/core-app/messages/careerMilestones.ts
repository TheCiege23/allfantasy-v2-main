import { countIn, englishOrdinal, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career → "In play" (lib/core-app/careerMilestones.ts): what this season could add, and the marks
 * that are close. `ask*` are the questions sent to Chimmy when the card's button is tapped, so they
 * are written in the reader's own voice.
 */
const en = countIn('en')
const es = countIn('es')
const enN = numberIn('en')
const esN = numberIn('es')

export const careerMilestoneMessages = defineMessages({
  en: {
    unlockTier: (award: string, tier: string) => ` and takes ${award} to ${tier}`,
    unlockAward: (award: string) => ` and earns ${award}`,
    soFar: (record: string) => ` You are ${record} so far.`,
    firstTitle: (unlock: string) => `It would be your first career title${unlock}.`,
    defending: (lastSeason: number, ring: number, unlock: string) =>
      `You won it in ${lastSeason}. A repeat is ring #${ring}${unlock}.`,
    anotherHere: (ring: number, here: number, unlock: string) =>
      `Ring #${ring} of your career, your ${englishOrdinal(here)} in this league${unlock}.`,
    firstHere: (ring: number, unlock: string) => `Ring #${ring} of your career and your first in this league${unlock}.`,
    defend: (league: string) => `Defend ${league}`,
    win: (league: string) => `Win ${league}`,
    askWithRecord: (record: string, league: string) =>
      `I'm ${record} in ${league} this season. What do I need to do to win the title?`,
    askWin: (league: string) => `What would it take for me to win ${league} this season?`,

    toGo: (n: number, one: string, many: string) => `${en(n, one, many)} to go`,
    awardDetail: (evidence: string, n: number, one: string, many: string) => `${evidence}. ${en(n, one, many)} to go.`,
    askAward: (award: string, tier: string, n: number, one: string, many: string) =>
      `How can I get ${award} to ${tier}? I need ${en(n, one, many)} more.`,

    winsTitle: (mark: number) => `${enN(mark)} career wins`,
    winsDetail: (wins: number, left: number) =>
      `${en(wins, 'win', 'wins')} in finished seasons. ${en(left, 'more win', 'more wins')} gets there.`,
    winsToGo: (left: number) => `${en(left, 'win', 'wins')} to go`,
    askWins: (left: number, mark: number) =>
      `I'm ${left} wins from ${mark} career wins. Which of my leagues gives me the best shot at getting there this season?`,

    levelTitle: (level: string) => `Reach ${level}`,
    levelDetail: (xp: number, from: number | null) =>
      `${enN(xp)} XP to the next level${from != null ? ` from level ${from}` : ''}.`,
    levelToGo: (xp: number) => `${enN(xp)} XP to go`,
    askLevel: (level: string) => `What's the fastest way for me to earn XP and reach ${level} on AllFantasy?`,

    leagueWinsTitle: (mark: number, league: string) => `${mark} wins in ${league}`,
    leagueWinsDetail: (wins: number, since: number, left: number) =>
      `${en(wins, 'win', 'wins')} here since ${since}. ${en(left, 'more win', 'more wins')} gets there.`,
    askLeagueWins: (left: number, mark: number, league: string) =>
      `I'm ${left} wins from ${mark} all-time wins in ${league}. How do I get there this season?`,

    leagueSeasonTitle: (n: number, league: string) => `${englishOrdinal(n)} season in ${league}`,
    leagueSeasonDetail: (seasons: number, since: number) =>
      `${en(seasons, 'season', 'seasons')} played here since ${since}.`,
    nextSeason: 'next season',
    askLeagueSeasons: (seasons: number, league: string) =>
      `Looking back over my ${seasons} seasons in ${league}, what have I done well and what should I change?`,
  },
  es: {
    unlockTier: (award, tier) => `, y «${award}» sube a ${tier}`,
    unlockAward: (award) => `, y ganas «${award}»`,
    soFar: (record) => ` Vas ${record}.`,
    firstTitle: (unlock) => `Sería el primer título de tu trayectoria${unlock}.`,
    defending: (lastSeason, ring, unlock) => `La ganaste en ${lastSeason}. Repetir sería tu anillo n.º ${ring}${unlock}.`,
    anotherHere: (ring, here, unlock) => `El anillo n.º ${ring} de tu trayectoria, el ${here}.º en esta liga${unlock}.`,
    firstHere: (ring, unlock) => `El anillo n.º ${ring} de tu trayectoria, el primero en esta liga${unlock}.`,
    defend: (league) => `Defiende ${league}`,
    win: (league) => `Gana ${league}`,
    askWithRecord: (record, league) => `Voy ${record} en ${league} esta temporada. ¿Qué tengo que hacer para ganar el título?`,
    askWin: (league) => `¿Qué me haría falta para ganar ${league} esta temporada?`,

    toGo: (n, one, many) => `${n === 1 ? 'Falta' : 'Faltan'} ${es(n, one, many)}`,
    awardDetail: (evidence, n, one, many) => `${evidence}. ${n === 1 ? 'Falta' : 'Faltan'} ${es(n, one, many)}.`,
    askAward: (award, tier, n, one, many) =>
      `¿Cómo puedo llevar «${award}» a ${tier}? ${n === 1 ? 'Me falta' : 'Me faltan'} ${es(n, one, many)}.`,

    winsTitle: (mark) => `${esN(mark)} victorias en tu trayectoria`,
    winsDetail: (wins, left) => `${es(wins, 'victoria', 'victorias')} en temporadas terminadas. Con ${esN(left)} más llegas.`,
    winsToGo: (left) => `${left === 1 ? 'Falta' : 'Faltan'} ${es(left, 'victoria', 'victorias')}`,
    askWins: (left, mark) =>
      `${left === 1 ? 'Me falta' : 'Me faltan'} ${es(left, 'victoria', 'victorias')} para llegar a ${esN(mark)} en mi trayectoria. ¿Cuál de mis ligas me da la mejor oportunidad de lograrlo esta temporada?`,

    levelTitle: (level) => `Llega a ${level}`,
    levelDetail: (xp, from) => `${esN(xp)} XP para el siguiente nivel${from != null ? ` desde el nivel ${from}` : ''}.`,
    levelToGo: (xp) => `Faltan ${esN(xp)} XP`,
    askLevel: (level) => `¿Cuál es la forma más rápida de ganar XP y llegar a ${level} en AllFantasy?`,

    leagueWinsTitle: (mark, league) => `${mark} victorias en ${league}`,
    leagueWinsDetail: (wins, since, left) =>
      `${es(wins, 'victoria', 'victorias')} aquí desde ${since}. Con ${esN(left)} más llegas.`,
    askLeagueWins: (left, mark, league) =>
      `${left === 1 ? 'Me falta' : 'Me faltan'} ${es(left, 'victoria', 'victorias')} para llegar a ${mark} en ${league}. ¿Cómo lo logro esta temporada?`,

    leagueSeasonTitle: (n, league) => `${n}.ª temporada en ${league}`,
    leagueSeasonDetail: (seasons, since) => `${es(seasons, 'temporada jugada', 'temporadas jugadas')} aquí desde ${since}.`,
    nextSeason: 'la próxima temporada',
    askLeagueSeasons: (seasons, league) =>
      `Repasando mis ${seasons} temporadas en ${league}, ¿qué he hecho bien y qué debería cambiar?`,
  },
})
