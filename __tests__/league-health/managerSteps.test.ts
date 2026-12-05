import { describe, expect, it } from 'vitest'
import { REPLACE_AFTER_DAYS, managerMessage, managerStep, managerStepLabel, managersHeadline } from '@/lib/league-health/managerSteps'
import { managersToCheck } from '@/lib/league-media/redraftDeck'

/**
 * "N managers need you" (2026-12-04): each flagged manager gets one next step and a message to copy into league chat.
 * The step comes only from what the health read already says: at risk → nudge, inactive → warn, inactive for two
 * windows → find a replacement.
 */

describe('the step', () => {
  it('at risk is a nudge, inactive is a warning, inactive for 28 days or more is a replacement', () => {
    expect(managerStep({ name: 'A', status: 'at_risk', emptyStarters: 0, idleDays: 60 })).toBe('nudge')
    expect(managerStep({ name: 'A', status: 'inactive', emptyStarters: 0, idleDays: 15 })).toBe('warn')
    expect(managerStep({ name: 'A', status: 'inactive', emptyStarters: 0, idleDays: REPLACE_AFTER_DAYS - 1 })).toBe('warn')
    expect(managerStep({ name: 'A', status: 'inactive', emptyStarters: 0, idleDays: REPLACE_AFTER_DAYS })).toBe('replace')
  })

  it('never guesses a replacement: no idle-day count is a warning', () => {
    expect(managerStep({ name: 'A', status: 'inactive', emptyStarters: 0, idleDays: null })).toBe('warn')
    expect(managerStep({ name: 'A', status: 'inactive', emptyStarters: 0 })).toBe('warn')
  })

  it('labels in English and Spanish', () => {
    expect(['nudge', 'warn', 'replace'].map((s) => managerStepLabel(s as 'nudge'))).toEqual(['Nudge', 'Warn', 'Find a replacement'])
    expect(managerStepLabel('replace', 'es-MX')).toBe('Buscar reemplazo')
  })
})

describe('the message', () => {
  it('a nudge names the empty starters when there are some, or the quiet days when not', () => {
    expect(managerMessage({ name: 'Slow Joe', status: 'at_risk', emptyStarters: 2, idleDays: 3 })).toBe(
      'Hey Slow Joe, you have 2 empty starters this week. Two minutes and you’re set!',
    )
    expect(managerMessage({ name: 'Slow Joe', status: 'at_risk', emptyStarters: 0, idleDays: 9 })).toBe(
      'Hey Slow Joe, haven’t seen a move from you in 9 days. Everything OK? The league’s better with you in it.',
    )
  })

  it('a warning says how long, and offers a way out', () => {
    expect(managerMessage({ name: 'Taco Tuesday', status: 'inactive', emptyStarters: 0, idleDays: 19 })).toBe(
      'Hey Taco Tuesday, it’s been 19 days without a lineup or roster move. If you can’t keep playing this season, tell me and I’ll find someone to take over your team.',
    )
    // No day count read: it does not invent one.
    expect(managerMessage({ name: 'Taco Tuesday', status: 'inactive', emptyStarters: 0, idleDays: null })).not.toMatch(/\d/)
  })

  it('a replacement is the open-seat post, written for the league', () => {
    expect(managerMessage({ name: 'Ghost Team', status: 'inactive', emptyStarters: 0, idleDays: 40 })).toBe(
      'Our league has an open spot: Ghost Team, a team ready to play from this week. Want in? Message me.',
    )
  })

  it('Spanish, one day in the singular', () => {
    expect(managerMessage({ name: 'Joe', status: 'at_risk', emptyStarters: 1, idleDays: 1 }, 'es')).toBe('Hola Joe, tienes 1 titular vacío esta semana. ¡Dos minutos y listo!')
    expect(managerMessage({ name: 'Joe', status: 'at_risk', emptyStarters: 0, idleDays: 1 })).toMatch(/in 1 day\./)
  })

  it('the headline counts managers once, in the singular for one', () => {
    expect(managersHeadline(1)).toBe('1 manager needs you')
    expect(managersHeadline(3)).toBe('3 managers need you')
    expect(managersHeadline(2, 'es')).toBe('2 mánagers te necesitan')
  })
})

describe('the health read carries the idle days the step needs', () => {
  it('managersToCheck keeps idleDays on each card', () => {
    const now = new Date('2026-12-04T12:00:00Z')
    const rows = [
      { rosterId: 'a', managerName: null, teamName: 'A', lineupsSet: 9, expectedStarters: 9, lastActionAt: new Date('2026-11-01T12:00:00Z'), status: 'inactive' as const },
      { rosterId: 'b', managerName: null, teamName: 'B', lineupsSet: 9, expectedStarters: 9, lastActionAt: null, status: 'inactive' as const },
    ]
    const cards = managersToCheck(rows, [], now)
    expect(Object.fromEntries(cards.map((c) => [c.rosterId, c.idleDays]))).toEqual({ a: 33, b: null })
    expect(managerStep(cards.find((c) => c.rosterId === 'a')!)).toBe('replace')
    expect(managerStep(cards.find((c) => c.rosterId === 'b')!)).toBe('warn')
  })
})
