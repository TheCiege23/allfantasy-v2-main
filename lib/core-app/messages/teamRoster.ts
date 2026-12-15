import { defineMessages } from '@/lib/i18n/messages'

/**
 * Team roster workspace (components/core-app/TeamRosterWorkspace.tsx). Every string is the one the
 * screen printed before the move, byte for byte, in both languages — a relocation, not a rewrite.
 */
export const teamRosterMessages = defineMessages({
  en: {
    bothStart: 'Both start in the best lineup. Review the full lineup before moving either player.',
    neitherStarts: 'The best lineup uses other players in these slots.',
    noPick: 'No recommendation yet. Check the roster and league projections.',
    fit: (name: string) => `${name} fits the best lineup under the slot rules.`,
    pick: (name: string) => `Start ${name}`,
    close: 'Close call. Either choice is reasonable.',
    reviewSwap: 'Review lineup change',
    confirmSwap: (name: string, slot: string, outgoing: string) => `Start ${name} in ${slot} and bench ${outgoing}?`,
    confirmEmpty: (name: string, slot: string) => `Start ${name} in the empty ${slot} slot?`,
    cancel: 'Cancel',
    kickoffPassed: 'A game has started. Refresh your lineup before making changes.',
    askPrefill: (league: string, starter: string | null | undefined, slotLabel: string | undefined, bench: string | null | undefined) =>
      `In ${league}, compare ${starter ?? 'the empty ' + slotLabel + ' slot'} with ${bench ?? 'eligible bench players'}. Use this league’s scoring, injury status, and individual kickoff evidence. Explain missing data and provider eligibility.`,
    rosterHealth: (n: number) => `Roster health · ${n} ${n === 1 ? "check" : "checks"} to review`,
    projected: 'Projected: ',
    projectedUnder: 'projected points under this league’s scoring.',
    estimates: 'Projections are estimates.',
    saveIn: (player: string, slot: string) => `Save ${player} in ${slot}`,
    reviewIn: 'Review roster and substitutes in ',
    week: 'Week',
  },
  es: {
    bothStart: 'Ambos son titulares en la mejor alineación. Revisa todos los puestos antes de moverlos.',
    neitherStarts: 'La mejor alineación usa otros jugadores en estos puestos.',
    noPick: 'Aún no hay recomendación. Revisa la plantilla y las proyecciones de tu liga.',
    fit: (name) => `${name} encaja en la mejor alineación según las reglas de los puestos.`,
    pick: (name) => `Alinea a ${name}`,
    close: 'Decisión ajustada. Ambas opciones son razonables.',
    reviewSwap: 'Revisar cambio de alineación',
    confirmSwap: (name, slot, outgoing) => `¿Alinear a ${name} en ${slot} y dejar a ${outgoing} en el banco?`,
    confirmEmpty: (name, slot) => `¿Alinear a ${name} en el puesto vacío de ${slot}?`,
    cancel: 'Cancelar',
    kickoffPassed: 'Ya empezó un partido. Actualiza tu alineación antes de hacer cambios.',
    askPrefill: (league, starter, slotLabel, bench) =>
      `En ${league}, compara ${starter ?? 'la plaza vacía ' + slotLabel} con ${bench ?? 'suplentes elegibles'}. Usa la puntuación de esta liga, el estado de lesión y el inicio de cada partido. Explica los datos faltantes y la elegibilidad en la plataforma.`,
    rosterHealth: (n) => `Estado de plantilla · ${n} ${n === 1 ? "revisión pendiente" : "revisiones pendientes"}`,
    projected: 'Proyección: ',
    projectedUnder: 'puntos proyectados según la puntuación de esta liga.',
    estimates: 'Las proyecciones son estimaciones.',
    saveIn: (player, slot) => `Guardar a ${player} en ${slot}`,
    reviewIn: 'Revisar plantilla y sustitutos en ',
    week: 'Semana',
  },
})
