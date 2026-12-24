import type { LineupRefusalCode } from '@/lib/chimmy/actions/types'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * "Swap now" on the player card (components/core-app/player-finder/SwapNow.tsx). The server answers in
 * codes and names (`proposeLineupSwap`), so every sentence a reader sees is one of these.
 */
export const swapNowMessages = defineMessages({
  en: {
    swapNow: 'Swap now',
    checking: 'Checking…',
    cardLabel: (week: number) => `Confirm your week ${week} swap`,
    title: (week: number) => `Week ${week} swap`,
    start: 'Start',
    bench: 'Bench',
    confirm: 'Confirm swap',
    saving: 'Saving…',
    cancel: 'Cancel',
    note: 'Nothing changes until you confirm.',
    saved: (startName: string, benchName: string, week: number) => `Saved. ${startName} starts over ${benchName} in week ${week}.`,
    listed: (name: string, status: string) => `${name} is listed as ${status}.`,
    emptySlots: (n: number) => `This leaves ${n} starting ${n === 1 ? 'spot' : 'spots'} empty.`,
    kickoffUnknown: (name: string) => `We couldn't confirm the kickoff time for ${name}. Check that the game hasn't started.`,
    tryAgain: 'Try again',
    refresh: 'Refresh',
    noAnswer: 'No answer yet. Tap Confirm swap again to check. It never runs twice.',
    expired: 'That swap waited too long, so nothing was changed. Tap Swap now for a fresh one.',
    tooMany: 'That was a lot of taps. Wait a minute, then try again.',
    signIn: 'Sign in again to make this swap.',
    refusal: (code: LineupRefusalCode, names: string) => EN_REFUSAL[code]?.(names) ?? EN_REFUSAL.unavailable(names),
  },
  es: {
    swapNow: 'Cambiar ahora',
    checking: 'Comprobando…',
    cardLabel: (week) => `Confirma tu cambio de la semana ${week}`,
    title: (week) => `Cambio de la semana ${week}`,
    start: 'Alinear',
    bench: 'Sentar',
    confirm: 'Confirmar cambio',
    saving: 'Guardando…',
    cancel: 'Cancelar',
    note: 'Nada cambia hasta que confirmes.',
    saved: (startName, benchName, week) => `Guardado. ${startName} es titular en lugar de ${benchName} en la semana ${week}.`,
    listed: (name, status) => `${name} aparece como ${status}.`,
    emptySlots: (n) => `Esto deja ${n} ${n === 1 ? 'puesto titular vacío' : 'puestos titulares vacíos'}.`,
    kickoffUnknown: (name) => `No pudimos confirmar a qué hora juega ${name}. Comprueba que su partido no haya empezado.`,
    tryAgain: 'Intentar de nuevo',
    refresh: 'Actualizar',
    noAnswer: 'Aún no hay respuesta. Toca Confirmar cambio otra vez para comprobarlo. Nunca se hace dos veces.',
    expired: 'Ese cambio esperó demasiado, así que no se cambió nada. Toca Cambiar ahora para preparar otro.',
    tooMany: 'Fueron muchos intentos seguidos. Espera un minuto y vuelve a intentarlo.',
    signIn: 'Vuelve a iniciar sesión para hacer este cambio.',
    refusal: (code, names) => ES_REFUSAL[code]?.(names) ?? ES_REFUSAL.unavailable(names),
  },
})

type Refusals = Record<LineupRefusalCode, (names: string) => string>

const EN_REFUSAL: Refusals = {
  unavailable: () => "We couldn't check that swap just now, so nothing was changed.",
  not_member: () => "You don't have a team to set in this league.",
  no_team: () => "You don't have a team to set in this league.",
  imported: () => "This league's lineup is set on its own site.",
  not_on_roster: () => 'Your roster changed since this page loaded, so nothing was changed.',
  not_switched: () => 'Your team still sets its lineup on the old platform. Switch it to AllFantasy to set it here.',
  eliminated: () => 'This team has been eliminated, so its lineup is closed.',
  best_ball: () => 'This is a best ball league: your best lineup is set for you.',
  locked: () => 'Lineups are locked in this league right now.',
  started: (names) => (names ? `Too late for this one: the game has started for ${names}.` : 'Too late for this one: a game has started.'),
  needs_save: () => 'Open your lineup in this league and save it once. After that you can swap from here.',
  already_set: () => 'Your lineup is already set that way.',
  no_fit: () => "That swap doesn't fit this league's starting spots. Open your lineup to make the change.",
  changed: () => 'Your lineup changed since this swap was worked out, so nothing was saved.',
  week_moved: () => 'This league has moved on to a new week, so nothing was saved.',
  not_saved: () => "The league didn't accept that swap, so nothing was changed. Open your lineup to make it there.",
}

const ES_REFUSAL: Refusals = {
  unavailable: () => 'No pudimos comprobar ese cambio ahora mismo, así que no se cambió nada.',
  not_member: () => 'No tienes un equipo que alinear en esta liga.',
  no_team: () => 'No tienes un equipo que alinear en esta liga.',
  imported: () => 'La alineación de esta liga se pone en su propio sitio.',
  not_on_roster: () => 'Tu plantilla cambió desde que se cargó esta página, así que no se cambió nada.',
  not_switched: () => 'Tu equipo todavía se alinea en la plataforma anterior. Pásalo a AllFantasy para alinearlo aquí.',
  eliminated: () => 'Este equipo está eliminado, así que su alineación está cerrada.',
  best_ball: () => 'Es una liga best ball: tu mejor alineación se pone sola.',
  locked: () => 'Las alineaciones de esta liga están bloqueadas ahora mismo.',
  started: (names) => (names ? `Ya es tarde: ya empezó el partido de ${names}.` : 'Ya es tarde: ya empezó un partido.'),
  needs_save: () => 'Abre tu alineación en esta liga y guárdala una vez. Después podrás hacer cambios desde aquí.',
  already_set: () => 'Tu alineación ya está así.',
  no_fit: () => 'Ese cambio no encaja en los puestos titulares de esta liga. Abre tu alineación para hacerlo.',
  changed: () => 'Tu alineación cambió desde que se calculó este cambio, así que no se guardó nada.',
  week_moved: () => 'Esta liga ya pasó a otra semana, así que no se guardó nada.',
  not_saved: () => 'La liga no aceptó ese cambio, así que no se cambió nada. Abre tu alineación para hacerlo allí.',
}
