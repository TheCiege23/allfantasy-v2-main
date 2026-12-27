import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/** Career → Timeline (lib/core-app/careerTimeline.ts): every event line the timeline writes. */
const es = countIn('es')
const enN = numberIn('en')
const esN = numberIn('es')

export const careerTimelineMessages = defineMessages({
  en: {
    kindTitle: 'Championships',
    kindMilestone: 'Milestones',
    kindAward: 'Awards',
    kindDraft: 'Drafts',
    kindTrade: 'Trades',
    kindRival: 'Rivals',
    kindLeague: 'Leagues',

    champion: (league: string) => `Champion — ${league}`,
    begins: 'Career on record begins',
    beginsDetail: (n: number, season: number) => `${n} ${n === 1 ? 'league' : 'leagues'} finished in ${season}`,
    firstTitle: 'First championship',
    winNumber: (n: number) => `Win number ${enN(n)}`,
    winNumberDetail: (wins: number, season: number) => `${enN(wins)} career wins by the end of ${season}`,
    bestSeason: 'Best league-season on record',
    wasChampion: 'champion',
    madePlayoffs: 'playoffs',

    joined: (n: number) => `Joined ${n} ${n === 1 ? 'league' : 'leagues'}`,
    joinedDetail: 'First season on record for each',
    left: (n: number) => `Last season in ${n} ${n === 1 ? 'league' : 'leagues'}`,
    leftDetail: (season: number) => `Not on record after ${season}`,

    drafted: (n: number) => `Drafted in ${n} ${n === 1 ? 'league' : 'leagues'}`,
    draftedDetail: (picks: number, graded: number) => `${picks} picks${graded ? ` · ${graded} graded` : ''}`,
    draftOpened: (league: string, player: string, round: number, pick: number) =>
      `${league} — opened with ${player} (round ${round}, pick ${pick})`,
    draftPicks: (league: string, picks: number) => `${league} — ${picks} picks`,
    draftGrade: (grade: string) => ` · grade ${grade}`,

    nothingListed: 'nothing listed',
    morePlayers: (n: number) => `${n} more ${n === 1 ? 'player' : 'players'}`,
    traded: (gave: string, got: string) => `Traded ${gave} for ${got}`,
    withPartner: (partner: string) => `with ${partner}`,
    pointsHeld: (signed: string) => `${signed} pts while held`,
    nowGrade: (grade: string) => `now ${grade}`,
    moreTrades: (n: number, season: number) => `${n} more ${n === 1 ? 'trade' : 'trades'} in ${season}`,
    moreTradesDetail: 'Filter the timeline to trades to see every one.',

    rivalry: (name: string) => `Rivalry: ${name}`,
    inMeetings: (record: string, meetings: number) => `${record} in ${meetings} meetings`,

    noteTradesOmitted: (n: number) =>
      `${n} older trades are on file but not listed — the timeline stops at 400.`,
    noteNoDrafts: 'No draft picks of yours are on file. Drafts appear once a league’s history has been backfilled.',
    noteNoRivals: 'No head-to-head games are on file for your claimed teams, so no rivalries can be named yet.',
  },
  es: {
    kindTitle: 'Campeonatos',
    kindMilestone: 'Hitos',
    kindAward: 'Premios',
    kindDraft: 'Drafts',
    kindTrade: 'Intercambios',
    kindRival: 'Rivales',
    kindLeague: 'Ligas',

    champion: (league) => `Campeón: ${league}`,
    begins: 'Empieza tu trayectoria registrada',
    beginsDetail: (n, season) => `${es(n, 'liga terminada', 'ligas terminadas')} en ${season}`,
    firstTitle: 'Primer campeonato',
    winNumber: (n) => `Victoria número ${esN(n)}`,
    winNumberDetail: (wins, season) => `${es(wins, 'victoria', 'victorias')} en tu trayectoria al terminar ${season}`,
    bestSeason: 'Mejor temporada de liga registrada',
    wasChampion: 'campeón',
    madePlayoffs: 'playoffs',

    joined: (n) => `Entraste a ${es(n, 'liga', 'ligas')}`,
    joinedDetail: 'Primera temporada registrada en cada una',
    left: (n) => `Última temporada en ${es(n, 'liga', 'ligas')}`,
    leftDetail: (season) => `Sin registro después de ${season}`,

    drafted: (n) => `Hiciste draft en ${es(n, 'liga', 'ligas')}`,
    draftedDetail: (picks, graded) =>
      `${es(picks, 'selección', 'selecciones')}${graded ? ` · ${es(graded, 'draft evaluado', 'drafts evaluados')}` : ''}`,
    draftOpened: (league, player, round, pick) => `${league}: empezaste con ${player} (ronda ${round}, selección ${pick})`,
    draftPicks: (league, picks) => `${league}: ${es(picks, 'selección', 'selecciones')}`,
    draftGrade: (grade) => ` · nota ${grade}`,

    nothingListed: 'nada registrado',
    morePlayers: (n) => `${es(n, 'jugador', 'jugadores')} más`,
    traded: (gave, got) => `Intercambiaste ${gave} por ${got}`,
    withPartner: (partner) => `con ${partner}`,
    pointsHeld: (signed) => `${signed} pts mientras lo tuviste`,
    nowGrade: (grade) => `ahora ${grade}`,
    moreTrades: (n, season) => `${es(n, 'intercambio', 'intercambios')} más en ${season}`,
    moreTradesDetail: 'Filtra la línea de tiempo por intercambios para verlos todos.',

    rivalry: (name) => `Rivalidad: ${name}`,
    inMeetings: (record, meetings) => `${record} en ${es(meetings, 'partido', 'partidos')}`,

    noteTradesOmitted: (n) =>
      `Hay ${es(n, 'intercambio', 'intercambios')} más antiguos registrados que no se muestran: la línea de tiempo llega hasta 400.`,
    noteNoDrafts:
      'No tenemos selecciones de draft tuyas. Los drafts aparecen cuando se completa el historial de una liga.',
    noteNoRivals: 'No hay partidos cara a cara registrados de tus equipos, así que todavía no podemos nombrar rivalidades.',
  },
})
