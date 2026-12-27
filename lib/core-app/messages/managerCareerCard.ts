import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The original 1200×630 career image (components/career/ManagerCareerCard.tsx) and what
 * `/api/share/career-card` answers when there is no image to draw.
 *
 * The image is about the manager and is read by other people, so Spanish speaks of them in the third
 * person, not «tú».
 */
const en = countIn('en')
const es = countIn('es')
const esN = numberIn('es')

export const managerCareerCardMessages = defineMessages({
  en: {
    title: 'MANAGER CAREER CARD',
    unnamed: 'Manager',
    synced: (leagues: number, seasons: number) =>
      `${en(leagues, 'league', 'leagues')} · ${en(seasons, 'season synced', 'seasons synced')}`,
    record: 'ALL-TIME RECORD',
    titles: 'TITLES',
    pointsFor: 'POINTS FOR',
    recordsHeld: 'RECORDS HELD',
    trades: (graded: number, tooEarly: number) =>
      `TRADE RÉSUMÉ · ${graded} graded${tooEarly > 0 ? ` · ${tooEarly} too early` : ''}`,
    tradeNet: (points: string) => `net ${points} pts while assets held`,
    drafts: (graded: number) => `DRAFT RÉSUMÉ · ${graded} graded`,
    draftValue: (value: string) => `${value} value over round medians`,
    source: 'Counted from synced league history, graded trades, and graded drafts',
    maker: 'AllFantasy.ai · a Brown Pig LLC product',

    noRank: 'No rank to share for this view yet — you need a ranked career with results in it.',
    noAwards: 'No career award earned yet — awards come from finished seasons.',
    awardNotEarned: 'You have not earned that award.',
    noSeasons: 'No completed seasons yet — import past seasons to build a career card.',
    noCareer: 'No career data yet — import a Sleeper league first.',
  },
  es: {
    title: 'TARJETA DE TRAYECTORIA',
    unnamed: 'Mánager',
    synced: (leagues, seasons) =>
      `${es(leagues, 'liga', 'ligas')} · ${es(seasons, 'temporada sincronizada', 'temporadas sincronizadas')}`,
    record: 'RÉCORD HISTÓRICO',
    titles: 'TÍTULOS',
    pointsFor: 'PUNTOS A FAVOR',
    recordsHeld: 'RÉCORDS VIGENTES',
    trades: (graded, tooEarly) =>
      `INTERCAMBIOS · ${es(graded, 'evaluado', 'evaluados')}${tooEarly > 0 ? ` · ${esN(tooEarly)} aún sin evaluar` : ''}`,
    tradeNet: (points) => `saldo de ${points} pts mientras tuvo lo que recibió`,
    drafts: (graded) => `DRAFTS · ${es(graded, 'evaluado', 'evaluados')}`,
    draftValue: (value) => `${value} de valor sobre la mediana de cada ronda`,
    source: 'Calculado con el historial sincronizado y los intercambios y drafts evaluados',
    maker: 'AllFantasy.ai · un producto de Brown Pig LLC',

    noRank: 'Todavía no hay un puesto que compartir en esta vista: hace falta una trayectoria clasificada y con resultados.',
    noAwards: 'Todavía no has ganado ningún premio: los premios salen de temporadas terminadas.',
    awardNotEarned: 'No has ganado ese premio.',
    noSeasons: 'Todavía no hay temporadas terminadas: importa temporadas pasadas para crear tu tarjeta.',
    noCareer: 'Todavía no hay datos de tu trayectoria: importa primero una liga de Sleeper.',
  },
})
