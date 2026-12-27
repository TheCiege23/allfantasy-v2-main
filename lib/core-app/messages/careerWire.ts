import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career → live board and "what changed" (components/core-app/career/CareerWire.tsx, with the lines
 * lib/core-app/careerFeed.ts and careerWireModel.ts write). `…Ask` is a question sent to Chimmy.
 */

export const careerWireMessages = defineMessages({
  en: {
    notReadYet: 'not read yet',
    justNow: 'just now',
    minutesAgo: (n: number) => `${n}m ago`,
    hoursAgo: (n: number) => `${n}h ago`,
    daysAgo: (n: number) => `${n}d ago`,

    // One league's row in "What changed"
    went: (record: string) => `Went ${record}`,
    wonRecord: (record: string) => `Won ${record}`,
    droppedRecord: (record: string) => `Dropped ${record}`,
    slipped: (rank: number) => `Slipped to #${rank}`,
    climbed: (rank: number) => `Climbed to #${rank}`,
    nowRecord: (record: string) => `now ${record}`,
    upTo: (rank: number, was: number) => `up to #${rank} (was #${was})`,
    downTo: (rank: number, was: number) => `down to #${rank} (was #${was})`,
    atRank: (rank: number) => `#${rank}`,
    setLineup: 'Set lineup',
    nextMatchup: 'Next matchup',
    openSync: 'Open Sync',
    resync: 'Re-sync',
    changeAsk: (league: string, since: string | null, rank: number | null, record: string) =>
      `In ${league} I ${since != null ? `went ${since} since I last checked` : 'moved in the standings'}${rank != null ? ` and I'm #${rank} now` : ''} (${record}). What should I focus on this week?`,

    // Leagues whose data needs a look (lib/decision-os/careerSignals.ts)
    syncAttention: 'League data is out of date',
    syncNever: 'League has never been synced',
    syncGone: 'League no longer exists on its platform',
    syncAttentionWhy:
      'The last read is older than the freshness window, or recent reads have failed. Lineup, waiver and trade advice for this league may be working from old rosters.',
    syncNeverWhy:
      'AllFantasy has not completed a read of this league yet, so advice for it has nothing current to work from.',
    syncGoneWhy: 'The platform reports this league no longer exists, so nothing new will arrive for it.',

    // The board (components/core-app/career/CareerWire.tsx)
    wire: 'Career Wire',
    acrossPlatforms: 'across every platform',
    platformSync: 'Platform sync',
    status_ok: 'current',
    status_delayed: 'delayed',
    status_attention: 'needs attention',
    status_never: 'never read',
    status_paused: 'paused',
    status_gone: 'league removed',
    status_native: 'live on AllFantasy',
    leagues: (n: number) => `${n} ${n === 1 ? 'league' : 'leagues'}`,
    live: 'live',
    paused: 'paused',
    delayed: 'delayed',
    read: (ago: string) => `read ${ago}`,
    needAttention: (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} attention`,
    thisSeason: 'This season',
    colLeague: 'League',
    colRecord: 'Record',
    colRank: 'Rank',
    colRead: 'Read',
    showingSome: (shown: number, all: number) => `Showing ${shown} of ${all} leagues, best rank first.`,
    boardNote:
      'Times show when AllFantasy last read each league, not when the platform last changed it. Records count games already played; nothing here is added to your career totals until the season finishes.',
    everyPlatform: 'Every platform · this season',
    sinceVisit: 'Since your last visit',
    moreItems: (n: number) => `${n} more ${n === 1 ? 'item' : 'items'}`,
    firstVisit:
      'This is your first visit we can compare from. Next time, wins, losses and standings moves across all your leagues show up here, each with the screen to act on it.',
    nothingSince: (ago: string) => `No results or standings moves since ${ago}.`,
    askChimmy: 'Ask Chimmy',
    askAbout: (league: string) => `Ask Chimmy about ${league}`,
  },
  es: {
    notReadYet: 'aún sin leer',
    justNow: 'ahora mismo',
    minutesAgo: (n) => `hace ${n} min`,
    hoursAgo: (n) => `hace ${n} h`,
    daysAgo: (n) => `hace ${n} d`,

    went: (record) => `Balance ${record}`,
    wonRecord: (record) => `Buen balance: ${record}`,
    droppedRecord: (record) => `Mal balance: ${record}`,
    slipped: (rank) => `Bajaste al puesto ${rank}`,
    climbed: (rank) => `Subiste al puesto ${rank}`,
    nowRecord: (record) => `ahora ${record}`,
    upTo: (rank, was) => `subiste al puesto ${rank} (estabas en el ${was})`,
    downTo: (rank, was) => `bajaste al puesto ${rank} (estabas en el ${was})`,
    atRank: (rank) => `puesto ${rank}`,
    setLineup: 'Ajustar alineación',
    nextMatchup: 'Próximo partido',
    openSync: 'Abrir Sincronización',
    resync: 'Volver a sincronizar',
    changeAsk: (league, since, rank, record) =>
      `En ${league} ${since != null ? `llevo ${since} desde la última vez que revisé` : 'me moví en la clasificación'}${rank != null ? ` y ahora estoy en el puesto ${rank}` : ''} (${record}). ¿En qué debería enfocarme esta semana?`,

    syncAttention: 'Los datos de la liga están desactualizados',
    syncNever: 'La liga nunca se ha sincronizado',
    syncGone: 'La liga ya no existe en su plataforma',
    syncAttentionWhy:
      'La última lectura es demasiado antigua, o las más recientes fallaron. Los consejos de alineación, reclamos e intercambios para esta liga pueden estar usando plantillas viejas.',
    syncNeverWhy:
      'AllFantasy todavía no ha terminado de leer esta liga, así que no hay datos actuales con los que aconsejarte.',
    syncGoneWhy: 'La plataforma indica que esta liga ya no existe, así que no llegará nada nuevo de ella.',

    wire: 'Novedades',
    acrossPlatforms: 'en todas las plataformas',
    platformSync: 'Sincronización por plataforma',
    status_ok: 'al día',
    status_delayed: 'con retraso',
    status_attention: 'requiere atención',
    status_never: 'nunca leída',
    status_paused: 'en pausa',
    status_gone: 'liga eliminada',
    status_native: 'en vivo en AllFantasy',
    leagues: (n) => `${n} ${n === 1 ? 'liga' : 'ligas'}`,
    live: 'en vivo',
    paused: 'en pausa',
    delayed: 'con retraso',
    read: (ago) => `leída ${ago}`,
    needAttention: (n) => `${n} ${n === 1 ? 'requiere' : 'requieren'} atención`,
    thisSeason: 'Esta temporada',
    colLeague: 'Liga',
    colRecord: 'Récord',
    colRank: 'Puesto',
    colRead: 'Lectura',
    showingSome: (shown, all) => `Mostrando ${shown} de ${all} ligas, de mejor a peor puesto.`,
    boardNote:
      'La hora es la última vez que AllFantasy leyó cada liga, no la última vez que la plataforma la cambió. Los récords cuentan partidos ya jugados; nada de esto suma a tu trayectoria hasta que termina la temporada.',
    everyPlatform: 'Todas las plataformas · esta temporada',
    sinceVisit: 'Desde tu última visita',
    moreItems: (n) => `${n} más`,
    firstVisit:
      'Esta es la primera visita con la que podemos comparar. La próxima vez verás aquí las victorias, derrotas y cambios en la clasificación de todas tus ligas, con la pantalla para actuar en cada una.',
    nothingSince: (ago) => `Sin resultados ni cambios en la clasificación desde ${ago}.`,
    askChimmy: 'Pregúntale a Chimmy',
    askAbout: (league) => `Pregúntale a Chimmy sobre ${league}`,
  },
})
