import { defineMessages } from '@/lib/i18n/messages'

type DraftRoomKind = 'rookie' | 'startup' | 'veteran_startup' | 'supplemental' | 'dispersal' | 'devy' | 'college'

/** Draft HQ's dynasty draft room (components/core-app/screens/DraftHqRookieRoom.tsx). */
export const draftHqRookieRoomMessages = defineMessages({
  en: {
    /** The Intl locale dates are formatted in (a catalog entry, not an inline language ternary). */
    intlLocale: 'en-US',
    roomLabel: 'Rookie draft room',
    dynasty: 'Dynasty',
    title: (kind: DraftRoomKind, season: number | null): string => {
      const name = ({ startup: 'Startup draft', veteran_startup: 'Veteran startup draft', supplemental: 'Supplemental draft', dispersal: 'Dispersal draft', rookie: 'Rookie draft', devy: 'Devy draft', college: 'College draft' } as const)[kind]
      return season != null ? `${season} ${name}` : name
    },
    tagline: (kind: DraftRoomKind): string =>
      ({
        startup: 'Every roster in this dynasty starts here.',
        veteran_startup: 'Draft 1 of 2: veterans only. The rookie draft opens when this one ends, in reverse order.',
        supplemental: 'Players who joined the league after the draft, drafted in.',
        dispersal: 'Rosters without a manager, drafted back into the league.',
        rookie: 'A new class arrives. The picks you traded for are on the clock.',
        devy: 'College prospects only. Each one you draft fills a devy spot.',
        college: 'College players only. They join your campus roster.',
      } as const)[kind],
    rounds: 'Rounds',
    teams: 'Teams',
    status: (status: string): string =>
      ({ pre_draft: 'Not started', in_progress: 'Live now', paused: 'Paused' } as Record<string, string>)[status] ??
      status.replace(/_/g, ' '),
    statusLabel: 'Status',
    starts: (when: string) => `Starts ${when}`,
    opens: (when: string) => `Opens ${when}`,
    daysUnit: (n: number): string => (n === 1 ? 'day' : 'days'),
    picksTitle: 'Your picks',
    picksHeld: (n: number): string => (n === 1 ? 'pick in this draft' : 'picks in this draft'),
    firstRounders: (n: number) => (n === 1 ? '1 first-rounder' : `${n} first-rounders`),
    via: (team: string) => `via ${team}`,
    tradedAway: 'Traded away',
    tradedTo: (label: string, team: string) => `${label} to ${team}`,
    noPicks: 'You hold no picks in this draft.',
    roundLevel: 'Exact slots are set once the draft order is.',
    partial: 'Only picks that changed hands are on file for this draft.',
    boardTitle: 'Draft order',
    round: (n: number) => `Round ${n}`,
    you: 'You',
    yourPickAria: (label: string) => `${label}, your pick`,
    taxiTitle: 'Taxi squad',
    taxiUsed: (count: number, slots: number) => `${count} of ${slots} slots used`,
    taxiOf: (count: number, slots: number) => `${count} of ${slots}`,
    taxiSlotsWord: 'slots used',
    taxiCount: (count: number) => (count === 1 ? '1 stashed player' : `${count} stashed players`),
    taxiRoom: (n: number) => (n === 1 ? 'Room to stash 1 rookie.' : `Room to stash ${n} rookies.`),
    taxiFull: 'Taxi squad is full — open a slot to stash a rookie.',
    slotFilled: 'Filled taxi slot',
    slotOpen: 'Open taxi slot',
    myTeam: 'My team →',
  },
  es: {
    intlLocale: 'es-US',
    roomLabel: 'Sala del draft de novatos',
    dynasty: 'Dinastía',
    title: (kind, season) => {
      const name = ({ startup: 'Draft inicial', veteran_startup: 'Draft inicial de veteranos', supplemental: 'Draft suplementario', dispersal: 'Draft de dispersión', rookie: 'Draft de novatos', devy: 'Draft devy', college: 'Draft universitario' } as const)[kind]
      return season != null ? `${name} ${season}` : name
    },
    tagline: (kind) =>
      ({
        startup: 'Cada plantilla de esta dinastía empieza aquí.',
        veteran_startup: 'Draft 1 de 2: solo veteranos. El draft de novatos abre al terminar este, en orden inverso.',
        supplemental: 'Jugadores que llegaron a la liga después del draft.',
        dispersal: 'Plantillas sin mánager, repartidas de nuevo en la liga.',
        rookie: 'Llega una nueva generación. Las selecciones que conseguiste ya están en el reloj.',
        devy: 'Solo prospectos universitarios. Cada uno que elijas ocupa un puesto devy.',
        college: 'Solo jugadores universitarios. Se unen a tu plantilla universitaria.',
      } as const)[kind],
    rounds: 'Rondas',
    teams: 'Equipos',
    status: (status) =>
      ({ pre_draft: 'Sin empezar', in_progress: 'En vivo', paused: 'En pausa' } as Record<string, string>)[status] ??
      status.replace(/_/g, ' '),
    statusLabel: 'Estado',
    starts: (when) => `Empieza ${when}`,
    opens: (when) => `Abre ${when}`,
    daysUnit: (n) => (n === 1 ? 'día' : 'días'),
    picksTitle: 'Tus selecciones',
    picksHeld: (n) => (n === 1 ? 'selección en este draft' : 'selecciones en este draft'),
    firstRounders: (n) => (n === 1 ? '1 de primera ronda' : `${n} de primera ronda`),
    via: (team) => `vía ${team}`,
    tradedAway: 'Intercambiadas',
    tradedTo: (label, team) => `${label} a ${team}`,
    noPicks: 'No tienes selecciones en este draft.',
    roundLevel: 'Las posiciones exactas se fijan cuando se define el orden del draft.',
    partial: 'Solo constan las selecciones que cambiaron de manos en este draft.',
    boardTitle: 'Orden del draft',
    round: (n) => `Ronda ${n}`,
    you: 'Tú',
    yourPickAria: (label) => `${label}, tu selección`,
    taxiTitle: 'Escuadra taxi',
    taxiUsed: (count, slots) => `${count} de ${slots} plazas ocupadas`,
    taxiOf: (count, slots) => `${count} de ${slots}`,
    taxiSlotsWord: 'plazas ocupadas',
    taxiCount: (count) => (count === 1 ? '1 jugador reservado' : `${count} jugadores reservados`),
    taxiRoom: (n) => (n === 1 ? 'Espacio para reservar 1 novato.' : `Espacio para reservar ${n} novatos.`),
    taxiFull: 'La escuadra taxi está llena: libera una plaza para reservar un novato.',
    slotFilled: 'Plaza del taxi ocupada',
    slotOpen: 'Plaza del taxi libre',
    myTeam: 'Mi equipo →',
  },
})
