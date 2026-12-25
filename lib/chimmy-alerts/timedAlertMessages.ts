import { defineMessages } from '@/lib/i18n/messages'

/**
 * Chimmy's less common alerts, in each manager's own language: lineups about to lock, a best ball
 * position with nobody healthy, and a team chopped in a Guilly league. The lines they share with the
 * weekly checks ("a starting spot is empty") come from `weeklyCheckMessages`.
 *
 * The English is each alert's English byte for byte (`run-slate-lock-check`, `run-best-ball-depth-check`
 * and `chop-release` tests pin it). ⚠ Spanish never says «waiver»: the wire is «agentes libres».
 */
export const timedAlertMessages = defineMessages({
  en: {
    askChimmy: 'Ask Chimmy',

    /* ── Lineups about to lock ── */
    lockTitle: (minutes: number, clock: string, fixes: number, where: string) =>
      `Lineups lock in ${minutes} min (${clock}): ${fixes} ${fixes === 1 ? 'fix' : 'fixes'} ${where}`,
    lockIn: (league: string) => `in ${league}`,
    lockAcross: (n: number) => `across ${n} leagues`,
    onBye: (who: string) => `${who} is starting but is on a bye.`,
    /** At least one of the two; no full stop, a gain may follow. */
    moves: (start: string | null, bench: string | null) =>
      start && bench ? `Start ${start} and bench ${bench}` : start ? `Start ${start}` : `Bench ${bench}`,
    laterOne: 'The rest of that swap can wait for later games.',
    laterMany: 'The rest of those swaps can wait for later games.',
    moreLeagues: (n: number) => `+${n} more ${n === 1 ? 'league' : 'leagues'}.`,
    lockSms: 'Your lineup has a fix to make before lock. Open AllFantasy to review it.',

    /* ── Best ball depth ── */
    depthNone: (position: string, league: string) => `Best ball: no healthy ${position} left in ${league}`,
    depthIn: (n: number, league: string) => `Best ball: ${n} thin spots in ${league}`,
    depthAcross: (n: number, leagues: number) => `Best ball: ${n} thin spots across ${leagues} leagues`,
    room: (position: string, healthy: number, rostered: number, out: number, questionable: number) => {
      const parts = [out > 0 ? `${out} out` : null, questionable > 0 ? `${questionable} questionable` : null].filter(Boolean)
      return `${position}: ${healthy} healthy of ${rostered}${parts.length ? ` (${parts.join(', ')})` : ''}`
    },
    depthAdvice: 'The auto lineup can only pick healthy players. Grab a fill-in before kickoff.',
    depthAction: 'Find a fill-in',

    /* ── A chop ── */
    aTeam: 'A team',
    yourLeague: 'your league',
    chopped: (teams: readonly string[]) =>
      teams.length <= 1 ? `${teams[0]} was chopped` : `${teams.slice(0, -1).join(', ')} and ${teams[teams.length - 1]} were chopped`,
    released: (teams: string, n: number) => `${teams} — ${n} player${n === 1 ? '' : 's'} hit waivers.`,
    hold: (money: string | null) => `hold your ${money ?? 'FAAB'}`,
    benches: (name: string) => ` (benches ${name})`,
    moreInPlan: (n: number) => ` (+${n} more in your plan.)`,
    chopNothingTitle: (league: string) => `Chop in ${league}: nothing to chase`,
    chopNothing: (hold: string) => `Nothing released improves your lineup — ${hold}.`,
    chopNoVerified: 'Chimmy found no verified starter upgrades in this release.',
    chopNothingPlan: 'Nothing released improves your lineup. Your full bid plan is a tap away.',
    chopBidTitle: (league: string) => `Chop in ${league}: Chimmy's bid plan`,
    /** The first arrives alone, the rest read on from it. */
    bidFirst: (money: string, player: string) => `bid up to ${money} on ${player}`,
    bidNext: (money: string, player: string) => `${money} on ${player}`,
    chopPlan: (bids: string) => `Your plan: ${bids}.`,
    chopNamesTitle: (league: string) => `Chop in ${league}: upgrades on the wire`,
    chopNames: (names: string) => `Upgrades for you: ${names}.`,
    chopNoAmounts: " Your remaining FAAB isn't on file, so no bid amounts.",
    chopPrompt: 'A team was just chopped in this league. What should I bid on waivers?',
    chopEyebrow: (league: string) => `Chimmy · Chop in ${league}`,
    chopEmailNote:
      "Every released player was priced under this league's scoring against your best legal lineup. Rosters as of the last sync, and unrostered isn't always claimable — confirm on Sleeper before you bid.",
    chopEmailAction: 'Ask Chimmy for the full plan',
  },
  es: {
    askChimmy: 'Preguntar a Chimmy',

    lockTitle: (minutes, clock, fixes, where) => `Las alineaciones cierran en ${minutes} min (${clock}): ${fixes} ${fixes === 1 ? 'cambio' : 'cambios'} ${where}`,
    lockIn: (league) => `en ${league}`,
    lockAcross: (n) => `en ${n} ligas`,
    onBye: (who) => `${who} es titular, pero descansa esta semana.`,
    moves: (start, bench) =>
      start && bench ? `Alinea a ${start} y deja en la banca a ${bench}` : start ? `Alinea a ${start}` : `Deja en la banca a ${bench}`,
    laterOne: 'El resto de ese cambio puede esperar a los próximos partidos.',
    laterMany: 'El resto de esos cambios puede esperar a los próximos partidos.',
    moreLeagues: (n) => `+${n} ${n === 1 ? 'liga' : 'ligas'} más.`,
    // No accents on purpose: one accented letter doubles what the text message costs to send.
    lockSms: 'Tu equipo tiene un cambio por hacer antes del cierre. Abre AllFantasy para revisarlo.',

    depthNone: (position, league) => `Best ball: no te queda ningún ${position} sano en ${league}`,
    depthIn: (n, league) => `Best ball: ${n} posiciones con poca gente sana en ${league}`,
    depthAcross: (n, leagues) => `Best ball: ${n} posiciones con poca gente sana en ${leagues} ligas`,
    room: (position, healthy, rostered, out, questionable) => {
      const parts = [out > 0 ? `${out} fuera` : null, questionable > 0 ? `${questionable} en duda` : null].filter(Boolean)
      return `${position}: ${healthy} de ${rostered} ${rostered === 1 ? 'sano' : 'sanos'}${parts.length ? ` (${parts.join(', ')})` : ''}`
    },
    depthAdvice: 'La alineación automática solo puede usar jugadores sanos. Añade un reemplazo antes de que empiecen los partidos.',
    depthAction: 'Buscar un reemplazo',

    aTeam: 'Un equipo',
    yourLeague: 'tu liga',
    chopped: (teams) => (teams.length <= 1 ? `${teams[0]} quedó eliminado` : `${teams.slice(0, -1).join(', ')} y ${teams[teams.length - 1]} quedaron eliminados`),
    released: (teams, n) => `${teams}: ${n} ${n === 1 ? 'jugador pasó' : 'jugadores pasaron'} a ser ${n === 1 ? 'agente libre' : 'agentes libres'}.`,
    hold: (money) => `guarda tu FAAB${money ? ` (${money})` : ''}`,
    benches: (name) => ` (${name} va a la banca)`,
    moreInPlan: (n) => ` (+${n} más en tu plan.)`,
    chopNothingTitle: (league) => `Eliminación en ${league}: nada que perseguir`,
    chopNothing: (hold) => `Ningún jugador liberado mejora tu alineación: ${hold}.`,
    chopNoVerified: 'Chimmy no encontró titulares confirmados que te mejoren entre los jugadores liberados.',
    chopNothingPlan: 'Ningún jugador liberado mejora tu alineación. Toca para ver tu plan de ofertas completo.',
    chopBidTitle: (league) => `Eliminación en ${league}: el plan de ofertas de Chimmy`,
    bidFirst: (money, player) => `ofrece hasta ${money} por ${player}`,
    bidNext: (money, player) => `${money} por ${player}`,
    chopPlan: (bids) => `Tu plan: ${bids}.`,
    chopNamesTitle: (league) => `Eliminación en ${league}: hay mejoras disponibles`,
    chopNames: (names) => `Mejoras para ti: ${names}.`,
    chopNoAmounts: ' No tenemos registrado cuánto FAAB te queda, así que no sugerimos montos.',
    chopPrompt: 'Acaban de eliminar a un equipo en esta liga. ¿Cuánto FAAB debo ofrecer por los jugadores liberados?',
    chopEyebrow: (league) => `Chimmy · Eliminación en ${league}`,
    chopEmailNote:
      'Valoramos a cada jugador liberado con la puntuación de esta liga frente a tu mejor alineación posible. Las plantillas son las de la última sincronización, y no siempre se puede reclamar a un jugador sin equipo: confírmalo en Sleeper antes de ofertar.',
    chopEmailAction: 'Pedir a Chimmy el plan completo',
  },
})
