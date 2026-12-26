import { positionLimitText } from '@/lib/core-app/messages/positionLimits'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { LockGroup } from '@/lib/league/settingsLock'
import { LOCK_AREA_COPY, lockLang } from '@/lib/i18n/settings-lock-copy'

/**
 * The IDP roster page (app/idp/components/settings/IDPRosterPanel.tsx) and its card on League Settings. The route's refusals are
 * written in English on the server; `idpRosterRefusal` says them in the reader's language.
 */
export const idpRosterMessages = defineMessages({
  en: {
    slots: 'Defensive slots',
    slotsNote: 'Sets the defensive starters every lineup in this league uses.',
    locked: 'IDP positions are locked for the season, so the defensive layout can no longer change.',
    none: 'This league has no defensive spots yet, so nobody can start a defender. Pick a roster preset to add them.',
    positionMode: 'Position mode',
    modeStandard: 'Standard (DL, LB, DB)',
    modeAdvanced: 'Advanced (DE, DT, LB, CB, S)',
    modeHybrid: 'Hybrid (grouped + split)',
    rosterPreset: 'Roster preset',
    presetBeginner: 'Beginner IDP',
    presetStandard: 'Standard IDP',
    presetAdvanced: 'Advanced IDP',
    custom: 'Custom layout in use',
    startersNow: 'Starters now',
    flex: 'IDP flex',
    loading: 'Loading…',
    loadFailed: 'Could not load the IDP roster.',
    saveFailed: 'Could not save the IDP roster.',
    cardDefenders: 'Defensive starters',
    cardNone: 'No defensive spots yet, so nobody can start a defender.',
    commissionerOnly: 'Only the commissioner can change the IDP roster.',
    noPermission: 'The head commissioner hasn’t given you permission to change rosters in this league.',
    areaLocked: (area: string) => `${area} settings are locked for the season. A league vote can unlock them.`,
    drafting: 'Roster slots can’t be changed while the draft is in progress. Try again once it finishes.',
    archived: 'Roster slots can’t be changed on an archived league.',
    wrongPhase: 'Roster slots can’t be changed in the league’s current phase.',
    tournament: 'Roster rules are set by the Tournament commissioner.',
    /** A refusal this page has no words of its own for: the server's, which are English. */
    other: (text: string): string => text,
  },
  es: {
    slots: 'Puestos defensivos',
    slotsNote: 'Define los titulares defensivos que usa cada alineación de esta liga.',
    locked: 'Las posiciones IDP están bloqueadas esta temporada, así que la distribución defensiva ya no se puede cambiar.',
    none: 'Esta liga aún no tiene puestos defensivos, así que nadie puede alinear a un defensor. Elige una plantilla predefinida para añadirlos.',
    positionMode: 'Tipo de posiciones',
    modeStandard: 'Estándar (DL, LB, DB)',
    modeAdvanced: 'Avanzado (DE, DT, LB, CB, S)',
    modeHybrid: 'Híbrido (agrupadas y separadas)',
    rosterPreset: 'Plantilla predefinida',
    presetBeginner: 'IDP básico',
    presetStandard: 'IDP estándar',
    presetAdvanced: 'IDP avanzado',
    custom: 'Distribución personalizada en uso',
    startersNow: 'Titulares actuales',
    flex: 'Flex IDP',
    loading: 'Cargando…',
    loadFailed: 'No se pudo cargar la plantilla IDP.',
    saveFailed: 'No se pudo guardar la plantilla IDP.',
    cardDefenders: 'Titulares defensivos',
    cardNone: 'Aún no hay puestos defensivos, así que nadie puede alinear a un defensor.',
    commissionerOnly: 'Solo el comisionado puede cambiar la plantilla IDP.',
    noPermission: 'El comisionado principal no te ha dado permiso para cambiar las plantillas de esta liga.',
    areaLocked: (area: string) => `Bloqueado para la temporada: ${area}. Una votación de la liga puede desbloquearlo.`,
    drafting: 'Los puestos de la plantilla no se pueden cambiar durante el draft. Inténtalo de nuevo cuando termine.',
    archived: 'Los puestos de la plantilla no se pueden cambiar en una liga archivada.',
    wrongPhase: 'Los puestos de la plantilla no se pueden cambiar en la fase actual de la liga.',
    tournament: 'Las reglas de plantilla las fija el comisionado del torneo.',
    other: (): string => 'No se pudo guardar la plantilla IDP.',
  },
})

/** `{ DL: 2, IDP_FLEX: 2 }` as "DL 2 · IDP flex 2", zeros left out. A narrow screen breaks the line between spots, never inside one. */
export function idpSpotsLine(language: string | null | undefined, slots: Readonly<Record<string, number>>): string {
  const m = messagesFor(idpRosterMessages, language)
  return Object.entries(slots)
    .filter(([, count]) => Number(count) > 0)
    .map(([slot, count]) => `${slot === 'IDP_FLEX' ? m.flex : slot} ${count}`.replace(/ /g, '\u00a0'))
    .join(' · ')
}

type IdpRosterRefusal = {
  error?: string
  code?: string
  lockedGroups?: LockGroup[]
  /** The commissioner answered "no" to the mid-season question, which already wrote `error` in their language. */
  cancelled?: boolean
}

/** Why a save was refused, in the reader's language. */
export function idpRosterRefusal(language: string | null | undefined, status: number, body: IdpRosterRefusal): string {
  const m = messagesFor(idpRosterMessages, language)
  const text = body.error ?? ''
  if (body.cancelled) return text
  if (body.code === 'settings_locked' && body.lockedGroups?.length) {
    return m.areaLocked(body.lockedGroups.map((group) => LOCK_AREA_COPY[group][lockLang(language)].label).join(', '))
  }
  if (body.code === 'POSITION_LIMITS') return positionLimitText(language, text)
  if (body.code === 'TOURNAMENT_RULES_FROZEN') return m.tournament
  if (body.code === 'LIFECYCLE_BLOCKED') {
    return text.includes('draft is in progress') ? m.drafting : text.includes('archived league') ? m.archived : m.wrongPhase
  }
  if (body.code === 'co_commissioner_scope') return m.noPermission
  if (status === 401 || status === 403) return m.commissionerOnly
  // The route's own words for this one name a request field, which means nothing to a commissioner.
  if (text.includes('unlockSettings')) return m.locked
  return text ? m.other(text) : m.saveFailed
}
