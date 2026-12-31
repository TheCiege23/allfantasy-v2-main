import type { LeagueActionsCopy } from '../leagueActionsCopy'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The per-league action cards and sheet and the phone-only search dock and folds
 * (lib/core-app/leagueActionsCopy.ts). Every string is the one the module produced before the move,
 * byte for byte, in both languages — a relocation, not a rewrite. The table's type stays exported from
 * leagueActionsCopy.ts, which callers already import; this file imports it as a type only.
 */
export const leagueActionsMessages = defineMessages<LeagueActionsCopy>({
  en: {
    cardsLabel: 'Your move in each league',
    cardsHint: 'Swipe for more leagues',
    actionLabel: (a, last) => {
      const where = a.platformLabel === 'AllFantasy' ? '' : ` in ${a.platformLabel}`
      switch (a.kind) {
        case 'start':
          return `Start ${last}${where}`
        case 'bench':
          return `Bench ${last}${where}`
        case 'activate':
          return `Move ${last} off IR${where}`
        case 'lineup':
          return `Set lineup${where}`
        case 'open_league':
          return `Open league${where}`
        case 'trade_away':
          return `Trade ${last} away`
        case 'trade_for':
          return `Trade for ${last}`
        case 'propose':
          return `Propose${where}`
        case 'add':
          return `Add ${last}${where}`
        case 'league_home':
          return 'League home'
      }
    },
    state: (s, owner) =>
      s === 'start' ? 'Starting' : s === 'bench' ? 'On your bench' : s === 'ir' ? 'On your IR' : s === 'taxi' ? 'On your taxi squad' : s === 'free' ? 'Free agent' : owner ? `${owner} has him` : 'Taken',
    bestBall: 'Best ball — the platform sets the lineup',
    nothingHere: 'Nothing to open for this league yet',
    ruledOut: 'He is ruled out right now.',
    doubtful: 'He is doubtful, so he will probably not play.',
    moreFor: (l) => `More actions in ${l}`,
    sheetTitle: (last, l) => `${last} in ${l}`,
    close: 'Close',
    readOnly: 'AllFantasy opens the screen; the change is made on the platform.',
    dockSearch: 'Search players',
    foldShow: (t) => `Show ${t}`,
    foldHide: (t) => `Hide ${t}`,
    foldNews: 'News',
    foldValue: 'Market value',
    foldDepth: 'Depth chart',
    foldWhoStarts: "Who'd start",
    foldSeason: 'This season',
  },
  es: {
    cardsLabel: 'Tu jugada en cada liga',
    cardsHint: 'Desliza para ver más ligas',
    actionLabel: (a, last) => {
      const where = a.platformLabel === 'AllFantasy' ? '' : ` en ${a.platformLabel}`
      switch (a.kind) {
        case 'start':
          return `Alinear a ${last}${where}`
        case 'bench':
          return `Mandar a ${last} a la banca${where}`
        case 'activate':
          return `Sacar a ${last} de IR${where}`
        case 'lineup':
          return `Ajustar alineación${where}`
        case 'open_league':
          return `Abrir liga${where}`
        case 'trade_away':
          return `Intercambiar a ${last}`
        case 'trade_for':
          return `Pedir a ${last} en un intercambio`
        case 'propose':
          return `Proponer${where}`
        case 'add':
          return `Fichar a ${last}${where}`
        case 'league_home':
          return 'Inicio de la liga'
      }
    },
    state: (s, owner) =>
      s === 'start'
        ? 'Titular'
        : s === 'bench'
          ? 'En tu banca'
          : s === 'ir'
            ? 'En tu IR'
            : s === 'taxi'
              ? 'En tu taxi'
              : s === 'free'
                ? 'Agente libre'
                : owner
                  ? `Lo tiene ${owner}`
                  : 'Tiene dueño',
    bestBall: 'Best ball: la plataforma fija la alineación',
    nothingHere: 'Todavía no hay nada que abrir en esta liga',
    ruledOut: 'Por ahora está descartado.',
    doubtful: 'Es muy dudoso, así que probablemente no juegue.',
    moreFor: (l) => `Más acciones en ${l}`,
    sheetTitle: (last, l) => `${last} en ${l}`,
    close: 'Cerrar',
    readOnly: 'AllFantasy abre la pantalla; el cambio se hace en la plataforma.',
    dockSearch: 'Buscar jugadores',
    foldShow: (t) => `Mostrar ${t}`,
    foldHide: (t) => `Ocultar ${t}`,
    foldNews: 'Noticias',
    foldValue: 'Valor de mercado',
    foldDepth: 'Profundidad',
    foldWhoStarts: 'Quién jugaría',
    foldSeason: 'Esta temporada',
  },
})
