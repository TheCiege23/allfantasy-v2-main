import { defineMessages } from '@/lib/i18n/messages'
import { injuryEs } from './injuryWords'

/**
 * Chimmy's injury alerts in each manager's own language (`UserProfile.preferredLanguage`): the bell, the
 * phone, the text and the email. Used by `injuryFanOutCopy`, `finalCallSms` and `renderInjuryEmail`.
 *
 * The English is each alert's English byte for byte (`injury-fan-out`, `game-day-digest`,
 * `final-call-sms` and `injury-email` tests pin it). ⚠ Spanish never says «waiver»: the wire is
 * «agentes libres». ⚠ THE DESIGNATION IS STATED, NEVER UPGRADED, in either language.
 */
export const injuryAlertMessages = defineMessages({
  en: {
    yourStarter: 'Your starter',
    yourLeague: 'your league',
    flagged: 'flagged',
    status: (designation: string): string => designation,
    title: (name: string, status: string | null) => `${name} is ${status ?? 'inactive'} and still starting`,
    titleMany: (name: string, status: string | null, leagues: number) =>
      `${name} is ${status ?? 'inactive'} — still starting in ${leagues} of your leagues`,
    alsoStarts: (n: number) => ` He also starts for you in ${n} other league${n === 1 ? '' : 's'}.`,
    lead: (name: string, status: string | null, minutes: number | null) =>
      `${status == null ? `${name} was declared inactive` : `${name} is listed ${status}`}${minutes != null ? `, ${minutes} minutes to lock.` : '.'}`,
    inLineup: (league: string) => ` He is in your starting lineup in ${league}.`,
    startHere: (league: string, player: string) => `${league}: start ${player}.`,
    addFreeAgent: (league: string, player: string, projected: string | null) =>
      `${league}: no bench player can come in — add ${player}${projected ? ` (${projected} proj)` : ''}, he's a free agent.`,
    checkFreeAgents: (league: string) => `${league}: no bench player can come in — check free agents.`,
    nobody: (league: string) => `${league}: no bench player can come in for him.`,
    stale: ' This designation has not updated recently — check before acting.',

    digestLine: (name: string, status: string | null, leagues: string, more: number) =>
      `${name} (${status ?? 'inactive'}): ${leagues}${more > 0 ? ` +${more} more` : ''}.`,
    digestTitle: (players: number, allOut: boolean, lineups: number) =>
      `${players} of your starters ${allOut ? 'are out' : 'are flagged'} — fix ${lineups} lineup${lineups === 1 ? '' : 's'}`,

    finalCall: (title: string) => `Final call: ${title}`,
    smsFix: (url: string) => ` Fix: ${url}`,
    openCard: 'Open his card',

    emailCategory: 'Injury alert',
    emailSubjectMany: (n: number) => `${n} starters need a look before kickoff`,
    emailTitle: (n: number) => (n === 1 ? 'A starter needs attention' : `${n} starters need attention`),
    emailSummary: 'From the injury feed and your current lineups.',
    fixLineup: (league: string) => `Fix your lineup in ${league}`,
    openLineups: 'Open your lineups',
    addIn: (player: string, league: string) => `Add ${player} in ${league}`,
    freeAgentsIn: (league: string) => `Free agents in ${league}`,
  },
  es: {
    yourStarter: 'Tu titular',
    yourLeague: 'tu liga',
    flagged: 'en duda',
    status: (designation) => injuryEs(designation),
    title: (name, status) => (status == null ? `${name} está inactivo y sigue de titular` : `${name} figura como «${status}» y sigue de titular`),
    titleMany: (name, status, leagues) =>
      `${name} ${status == null ? 'está inactivo' : `figura como «${status}»`}: sigue de titular en ${leagues} de tus ligas`,
    alsoStarts: (n) => ` También es titular en ${n === 1 ? 'otra de tus ligas' : `otras ${n} de tus ligas`}.`,
    lead: (name, status, minutes) =>
      `${status == null ? `${name} fue declarado inactivo` : `${name} figura como «${status}»`}${
        minutes != null ? `; ${minutes === 1 ? 'falta 1 minuto' : `faltan ${minutes} minutos`} para el cierre.` : '.'
      }`,
    inLineup: (league) => ` Está en tu alineación titular en ${league}.`,
    startHere: (league, player) => `${league}: alinea a ${player}.`,
    addFreeAgent: (league, player, projected) =>
      `${league}: nadie de tu banca puede entrar; añade a ${player}${projected ? ` (${projected} pts proyectados)` : ''}, es agente libre.`,
    checkFreeAgents: (league) => `${league}: nadie de tu banca puede entrar; revisa los agentes libres.`,
    nobody: (league) => `${league}: nadie de tu banca puede entrar por él.`,
    stale: ' Este estado no se ha actualizado hace poco: compruébalo antes de hacer un cambio.',

    digestLine: (name, status, leagues, more) => `${name} (${status ?? 'inactivo'}): ${leagues}${more > 0 ? ` y ${more} más` : ''}.`,
    digestTitle: (players, allOut, lineups) =>
      `${players} de tus titulares ${allOut ? 'no juegan' : 'están en duda'}: corrige ${lineups === 1 ? '1 alineación' : `${lineups} alineaciones`}`,

    finalCall: (title) => `Último aviso: ${title}`,
    smsFix: (url) => ` Corregir: ${url}`,
    openCard: 'Ver su ficha',

    emailCategory: 'Alerta de lesión',
    emailSubjectMany: (n) => `${n} titulares por revisar antes de que empiecen los partidos`,
    emailTitle: (n) => (n === 1 ? 'Un titular necesita tu atención' : `${n} titulares necesitan tu atención`),
    emailSummary: 'Según el reporte de lesiones y tus alineaciones actuales.',
    fixLineup: (league) => `Corregir tu alineación en ${league}`,
    openLineups: 'Ver tus alineaciones',
    addIn: (player, league) => `Añadir a ${player} en ${league}`,
    freeAgentsIn: (league) => `Agentes libres en ${league}`,
  },
})
