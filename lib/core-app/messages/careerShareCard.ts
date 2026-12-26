import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The career share poster (components/career/ShareCard.tsx, filled by lib/core-app/shareCard.ts) and
 * the preview around it on Career → Share. The poster is a fixed 620px image: keep its labels short.
 */
const enN = numberIn('en')
const es = countIn('es')
const esN = numberIn('es')

export const careerShareCardMessages = defineMessages({
  en: {
    era: 'ALLFANTASY CAREER',
    level: (level: number, name: string | null) => `LVL ${level}${name ? ` ${name.toUpperCase()}` : ''}`,
    liveLeagues: (n: number) => `${n} LIVE ${n === 1 ? 'LEAGUE' : 'LEAGUES'}`,
    sports: (n: number) => `${n} ${n === 1 ? 'SPORT' : 'SPORTS'}`,
    yourCareer: 'Your career',
    prestige: 'GM PRESTIGE',
    legacy: 'LEGACY SCORE',
    titles: 'TITLES',
    record: 'RECORD',
    winPct: 'WIN %',
    xp: 'AF XP',
    rings: 'THE RINGS',
    noRings: 'No championships on record yet.',
    more: (n: number) => `+ ${n} more not shown`,

    runInSports: (run: number, end: number, sports: number) =>
      `${run === 2 ? 'Back-to-back champion' : run === 3 ? 'Three-peat champion' : `${run} straight championship seasons`} through ${end}, and titles in ${sports} different sports.`,
    run: (run: number, end: number) =>
      `${run === 2 ? 'Back-to-back champion' : run === 3 ? 'Three-peat champion' : `${run} straight championship seasons`} through ${end}.`,
    inSports: (n: number, sports: string[]) => `Championships in ${n} different sports — ${sports.join(' and ')}.`,
    inOneLeague: (n: number, league: string, seasons: string) => `${n} titles in ${league} — ${seasons}.`,
    firstSeason: (season: number) => `Won a championship in ${season}, the first season on record.`,
    across: (n: number, leagueSeasons: number) =>
      `${n} ${n === 1 ? 'championship' : 'championships'} across ${enN(leagueSeasons)} completed league-seasons.`,
    number: (n: number) => enN(n),
  },
  es: {
    era: 'TRAYECTORIA EN ALLFANTASY',
    level: (level, name) => `NIVEL ${level}${name ? ` ${name.toUpperCase()}` : ''}`,
    liveLeagues: (n) => `${n} ${n === 1 ? 'LIGA ACTIVA' : 'LIGAS ACTIVAS'}`,
    sports: (n) => `${n} ${n === 1 ? 'DEPORTE' : 'DEPORTES'}`,
    yourCareer: 'Tu trayectoria',
    prestige: 'PRESTIGIO DE GM',
    legacy: 'LEGADO',
    titles: 'TÍTULOS',
    record: 'RÉCORD',
    winPct: '% VICT.',
    xp: 'XP DE AF',
    rings: 'LOS ANILLOS',
    noRings: 'Todavía no hay campeonatos registrados.',
    more: (n) => `+ ${n} más`,

    runInSports: (run, end, sports) =>
      `${run === 2 ? 'Bicampeón' : run === 3 ? 'Tricampeón' : `Campeón ${run} temporadas seguidas`} hasta ${end}, con títulos en ${sports} deportes distintos.`,
    run: (run, end) =>
      `${run === 2 ? 'Bicampeón' : run === 3 ? 'Tricampeón' : `Campeón ${run} temporadas seguidas`} hasta ${end}.`,
    inSports: (n, sports) => `Campeonatos en ${n} deportes distintos: ${sports.join(' y ')}.`,
    inOneLeague: (n, league, seasons) => `${n} títulos en ${league}: ${seasons}.`,
    firstSeason: (season) => `Campeón en ${season}, la primera temporada registrada.`,
    across: (n, leagueSeasons) =>
      `${es(n, 'campeonato', 'campeonatos')} en ${es(leagueSeasons, 'temporada de liga terminada', 'temporadas de liga terminadas')}.`,
    number: (n) => esN(n),
  },
})
