/**
 * The Whisperer reveal: who was drawn and how, shown once to each member when the league plays an open
 * Whisperer. Pure and client-safe.
 *
 * 🛑 A SECRET LEAGUE NEVER GETS ONE, for anybody. The commissioner and the Whisperer may know the identity,
 * but a full-screen "The Whisperer is…" opened next to someone else is how a secret gets out. They have the
 * Whisperer card and a private message instead.
 */
import { canViewerSeeWhisperer } from './whispererVisibility'

/** How long after the draw the reveal is still news. A member who first opens the league later just sees the card. */
export const WHISPERER_REVEAL_DAYS = 14
const DAY_MS = 86_400_000

export type WhispererReveal = {
  names: string[]
  selectionMode: string
  /** Stable per draw, so each member sees each draw once (a replaced Whisperer is a new draw). */
  key: string
}

type RevealRecord = {
  userId: string
  displayName: string
  selectionMode: string
  selectedAt: Date
  isPubliclyRevealed: boolean
  wasDefeated: boolean
}

export function pickWhispererReveal(input: {
  whispererIsPublic: boolean | null | undefined
  records: readonly RevealRecord[]
  nameOf: (userId: string) => string | null
  now: Date
}): WhispererReveal | null {
  const open = input.records.filter(
    (r) =>
      !r.wasDefeated &&
      canViewerSeeWhisperer({
        whispererIsPublic: input.whispererIsPublic,
        isPubliclyRevealed: r.isPubliclyRevealed,
        viewerIsCommissioner: false,
        viewerIsWhisperer: false,
      }),
  )
  if (!open.length) return null
  const latest = Math.max(...open.map((r) => r.selectedAt.getTime()))
  const age = input.now.getTime() - latest
  if (age < 0 || age > WHISPERER_REVEAL_DAYS * DAY_MS) return null
  return {
    names: open.map((r) => input.nameOf(r.userId) ?? r.displayName),
    selectionMode: open[0].selectionMode,
    key: open.map((r) => `${r.userId}:${r.selectedAt.getTime()}`).sort().join('|'),
  }
}

/** How the Whisperer was picked, in one sentence. The card and the reveal say the same thing. */
export function whispererMethod(selectionMode: string | null | undefined, es = false): string {
  switch (selectionMode) {
    case 'beta_2025_offer':
      return es
        ? 'Los veteranos recibieron las primeras ofertas y luego los demás mánagers, en un sorteo separado del orden del draft.'
        : 'Veterans received the first offers, then every other manager, in a draw held separately from the draft order.'
    case 'offer_random':
      return es
        ? 'El papel se ofreció a un mánager a la vez, en un sorteo separado del orden del draft.'
        : 'Managers were offered the role one at a time, in a random draw held separately from the draft order.'
    case 'veteran_priority':
      return es ? 'Los mánagers que regresaron tuvieron prioridad en el sorteo.' : 'Returning eligible managers had priority in the draw.'
    case 'random':
      return es ? 'El Whisperer salió de un sorteo al azar.' : 'The Whisperer was selected by a random draw.'
    case 'manual':
      return es ? 'El comisionado eligió al Whisperer.' : 'The commissioner selected the Whisperer.'
    default:
      return es ? 'La liga guarda cómo se eligió al Whisperer en su historial.' : 'The league records the Whisperer selection in its role history.'
  }
}
