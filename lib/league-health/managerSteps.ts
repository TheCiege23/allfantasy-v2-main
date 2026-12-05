/**
 * "N managers need you" on the Commissioner Hub (2026-12-04, Phase 3 of docs/simplify/PLAN.md): each flagged manager
 * gets ONE next step and a message the commissioner can copy into league chat as it stands. Pure: no React, no fetch,
 * no clock of its own, so the card and its tests share it.
 *
 * The step comes only from facts the health read already carries (`managersToCheck` in lib/league-media/redraftDeck):
 *   - nudge    going quiet: `at_risk` (no roster move in MANAGER_AT_RISK_DAYS, or a thin lineup)
 *   - warn     `inactive`: idle past the 14-day window (INACTIVE_AFTER_MS)
 *   - replace  inactive for REPLACE_AFTER_DAYS or more: two windows with nothing, time to fill the seat
 * Nothing is guessed: with no idle-day count an inactive manager is a warn, never a replacement.
 */

export type ManagerStep = 'nudge' | 'warn' | 'replace'

/** Two inactive windows (2 x 14 days) with no lineup or roster move. */
export const REPLACE_AFTER_DAYS = 28

export type ManagerStepInput = {
  name: string
  status: 'at_risk' | 'inactive'
  emptyStarters: number
  /** Whole days since the manager's last lineup or roster move; null when it could not be read. */
  idleDays?: number | null
}

export function managerStep(m: ManagerStepInput): ManagerStep {
  if (m.status === 'at_risk') return 'nudge'
  return m.idleDays != null && m.idleDays >= REPLACE_AFTER_DAYS ? 'replace' : 'warn'
}

type Lang = 'en' | 'es'
const lang = (l: string | null | undefined): Lang => (String(l ?? '').toLowerCase().startsWith('es') ? 'es' : 'en')

const STEP_LABEL: Record<ManagerStep, { en: string; es: string }> = {
  nudge: { en: 'Nudge', es: 'Recordatorio' },
  warn: { en: 'Warn', es: 'Aviso' },
  replace: { en: 'Find a replacement', es: 'Buscar reemplazo' },
}

export function managerStepLabel(step: ManagerStep, language?: string | null): string {
  return STEP_LABEL[step][lang(language)]
}

const days = (n: number, l: Lang) => (l === 'es' ? `${n} ${n === 1 ? 'día' : 'días'}` : `${n} ${n === 1 ? 'day' : 'days'}`)
const starters = (n: number, l: Lang) =>
  l === 'es' ? `${n} ${n === 1 ? 'titular vacío' : 'titulares vacíos'}` : `${n} empty ${n === 1 ? 'starter' : 'starters'}`

/**
 * The message to paste into league chat. Addressed to the team by name, says the one fact that flagged it, and asks
 * for one thing. A replacement message is written for the league, not the quiet manager: it is the open-seat post.
 */
export function managerMessage(m: ManagerStepInput, language?: string | null): string {
  const l = lang(language)
  const step = managerStep(m)
  const idle = m.idleDays != null && m.idleDays >= 1 ? m.idleDays : null
  if (step === 'replace') {
    return l === 'es'
      ? `Nuestra liga busca a alguien para llevar ${m.name}: un equipo listo para jugar desde esta semana. ¿Te interesa? Escríbeme.`
      : `Our league has an open spot: ${m.name}, a team ready to play from this week. Want in? Message me.`
  }
  if (step === 'warn') {
    const gap = idle != null ? (l === 'es' ? `${days(idle, l)} sin cambios en tu alineación o plantilla` : `${days(idle, l)} without a lineup or roster move`) : null
    return l === 'es'
      ? `Hola ${m.name}, ${gap ? `llevas ${gap}` : 'no hemos visto movimientos tuyos en un tiempo'}. Si no puedes seguir esta temporada, avísame y busco a alguien que lleve tu equipo.`
      : `Hey ${m.name}, ${gap ? `it’s been ${gap}` : 'we haven’t seen a move from you in a while'}. If you can’t keep playing this season, tell me and I’ll find someone to take over your team.`
  }
  if (m.emptyStarters > 0) {
    return l === 'es'
      ? `Hola ${m.name}, tienes ${starters(m.emptyStarters, l)} esta semana. ¡Dos minutos y listo!`
      : `Hey ${m.name}, you have ${starters(m.emptyStarters, l)} this week. Two minutes and you’re set!`
  }
  return l === 'es'
    ? `Hola ${m.name}, ${idle != null ? `no vemos un movimiento tuyo en ${days(idle, l)}` : 'hace rato que no te vemos'}. ¿Todo bien? La liga es mejor contigo.`
    : `Hey ${m.name}, ${idle != null ? `haven’t seen a move from you in ${days(idle, l)}` : 'haven’t seen you around lately'}. Everything OK? The league’s better with you in it.`
}

/** "2 managers need you" — the Commissioner Hub's headline. */
export function managersHeadline(count: number, language?: string | null): string {
  const l = lang(language)
  if (l === 'es') return count === 1 ? '1 mánager te necesita' : `${count} mánagers te necesitan`
  return count === 1 ? '1 manager needs you' : `${count} managers need you`
}
