/**
 * King of the Hill: the words on the crown card (league home and the League tab) and on the "King +10" beside
 * the King's score, in English and Spanish.
 * Which of them are shown is decided in ./statusText.ts. Pure.
 */
import { defineMessages } from '@/lib/i18n/messages'

export const kothHomeMessages = defineMessages({
  en: {
    name: 'King of the Hill',
    kingBonus: (points: string) => `King +${points}`,
    kingBonusScored: 'bonus points, included in the score',
    kingBonusDue: 'bonus points this week',
    history: 'Crown history',
    rulesAndHistory: 'Crown rules and history',
    rules: 'Crown rules',

    champion: (team: string, season: number) => `${team} is the ${season} King of the Hill`,
    championDetail: 'Champion of the league, and King for the season.',
    king: (team: string) => `${team} wears the crown`,
    kingSince: (week: number) => `King since week ${week}`,
    open: 'The crown is up for grabs',
    firstCrown: 'The highest-scoring team of the league’s first week takes the first crown.',
    pastKing: (season: number) => `${season} King`,

    youChampion: 'That’s you. Long live the King.',
    you: 'You wear the crown.',
    youIntoPlayoffs: 'You wear the crown into the playoffs.',
    youOut: 'You wear the crown, but you’re not in the title bracket, so it goes to one of this round’s winners.',
    youBye: (playoffs: boolean) => `You wear the crown, and you have no opponent ${playoffs ? 'this round' : 'this week'}, so it stays with you.`,
    youBeat: (opponent: string | null, playoffs: boolean) => `You wear the crown. Beat ${opponent ?? 'your opponent'} ${playoffs ? 'this round' : 'this week'} to keep it.`,
    youTopRound: 'You wear the crown. Win your game and post the round’s top score to keep it.',
    youTopWeek: 'You wear the crown. Post the week’s top score to keep it.',
    playsKing: (playoffs: boolean): string => playoffs
      ? 'You’re playing the King this round. Win, and the crown goes to the round’s top-scoring winner.'
      : 'You’re playing the King this week. Win, and the crown goes to the week’s top scorer.',

    week: (n: number) => `Week ${n}`,
    playoffs: 'Playoffs',
    points: (n: number) => `+${n} ${n === 1 ? 'point' : 'points'}`,
    unset: 'The next games are not set yet',
    out: 'The King is out, so the crown is open',
    bye: (bonus: string | null) => `The King has no opponent${bonus ? `, but still scores ${bonus}` : ''}`,
    game: (opponent: string | null, bonus: string | null) => `King vs ${opponent ?? 'an opponent'}${bonus ? ` with ${bonus}` : ''}`,

    bonusLabel: 'King’s bonus',
    bonus: (points: string) => `${points} a week`,
    keepsLabel: 'Keeps the crown by',
    keepsTopRound: 'Winning with the round’s top score',
    keepsTopWeek: 'Outscoring the whole league',
    keepsPlayoffs: 'Winning the playoff game',
    keepsMatchup: 'Winning the weekly matchup',
    fallsLabel: 'If the King falls',
    falls: (players: number) => players === 0 ? 'No players lost'
      : players === 1 ? 'Their top scorer goes to waivers' : `Their top ${players} scorers go to waivers, one per position`,
  },
  es: {
    name: 'Rey de la colina',
    kingBonus: (points: string) => `Rey +${points}`,
    kingBonusScored: 'puntos de bono, incluidos en el puntaje',
    kingBonusDue: 'puntos de bono esta semana',
    history: 'Historial de la corona',
    rulesAndHistory: 'Reglas e historial de la corona',
    rules: 'Reglas de la corona',

    champion: (team: string, season: number) => `${team} es el Rey de la colina de ${season}`,
    championDetail: 'Campeón de la liga y Rey de la temporada.',
    king: (team: string) => `${team} lleva la corona`,
    kingSince: (week: number) => `Rey desde la semana ${week}`,
    open: 'La corona está libre',
    firstCrown: 'El equipo con más puntos de la primera semana de la liga se lleva la primera corona.',
    pastKing: (season: number) => `Rey de ${season}`,

    youChampion: 'Eres tú. Larga vida al Rey.',
    you: 'Llevas la corona.',
    youIntoPlayoffs: 'Llevas la corona a los playoffs.',
    youOut: 'Llevas la corona, pero no estás en el cuadro por el título, así que pasa a uno de los ganadores de esta ronda.',
    youBye: (playoffs: boolean) => `Llevas la corona y no tienes rival ${playoffs ? 'esta ronda' : 'esta semana'}, así que te la quedas.`,
    youBeat: (opponent: string | null, playoffs: boolean) => `Llevas la corona. Gánale a ${opponent ?? 'tu rival'} ${playoffs ? 'esta ronda' : 'esta semana'} para conservarla.`,
    youTopRound: 'Llevas la corona. Gana tu partido y logra el mejor puntaje de la ronda para conservarla.',
    youTopWeek: 'Llevas la corona. Logra el mejor puntaje de la semana para conservarla.',
    playsKing: (playoffs: boolean): string => playoffs
      ? 'Juegas contra el Rey esta ronda. Si ganas, la corona pasa al ganador con más puntos de la ronda.'
      : 'Juegas contra el Rey esta semana. Si ganas, la corona pasa al equipo con más puntos de la semana.',

    week: (n: number) => `Semana ${n}`,
    playoffs: 'Playoffs',
    points: (n: number) => `+${n} ${n === 1 ? 'punto' : 'puntos'}`,
    unset: 'Los próximos partidos aún no están definidos',
    out: 'El Rey quedó fuera, así que la corona está libre',
    bye: (bonus: string | null) => `El Rey no tiene rival${bonus ? `, pero suma ${bonus}` : ''}`,
    game: (opponent: string | null, bonus: string | null) => `El Rey contra ${opponent ?? 'un rival'}${bonus ? ` con ${bonus}` : ''}`,

    bonusLabel: 'Bono del Rey',
    bonus: (points: string) => `${points} por semana`,
    keepsLabel: 'Conserva la corona si',
    keepsTopRound: 'Gana con el mejor puntaje de la ronda',
    keepsTopWeek: 'Supera a toda la liga',
    keepsPlayoffs: 'Gana el partido de playoffs',
    keepsMatchup: 'Gana el enfrentamiento de la semana',
    fallsLabel: 'Si el Rey cae',
    falls: (players: number) => players === 0 ? 'No pierde jugadores'
      : players === 1 ? 'Su máximo anotador pasa a reclamos' : `Sus ${players} máximos anotadores pasan a reclamos, uno por posición`,
  },
})

/** A playoff round's stored English name (lib/playoff-runtime), for the reader. A name it does not know stays as it is. */
export function kothRoundName(name: string, language: string | null | undefined): string {
  if (language !== 'es') return name
  const round = /^(Playoff round|Round) (\d+)$/i.exec(name)
  if (round) return round[1]!.toLowerCase() === 'round' ? `Ronda ${round[2]}` : `Ronda ${round[2]} de playoffs`
  if (/^championship$/i.test(name)) return 'Campeonato'
  if (/^semifinals?$/i.test(name)) return 'Semifinales'
  if (/^quarterfinals?$/i.test(name)) return 'Cuartos de final'
  return name
}
