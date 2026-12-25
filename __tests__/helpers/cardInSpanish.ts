import { expect } from 'vitest'
import { actionCardInLanguage, actionResultText } from '@/lib/chimmy/actions/cardText'
import type { ChimmyActionCard, ChimmyActionConfirmResult } from '@/lib/chimmy/actions/types'
import { hasEnglish } from './englishLeft'

/** Every sentence on a card made by the real builder, in Spanish. Fails on one that is still English. */
export function cardInSpanish(card: ChimmyActionCard, names: readonly string[] = []): string[] {
  const es = actionCardInLanguage(card, 'es')
  const said = [
    es.title,
    ...es.warnings,
    ...(es.automation?.changes ?? []),
    ...(es.settings?.changes.flatMap((c) => [c.label, c.from, c.to]) ?? []),
    ...(es.trade?.reviewNote ? [es.trade.reviewNote] : []),
  ]
  expect(said.filter((text) => hasEnglish(text, names))).toEqual([])
  expect(es.token).toBe(card.token)
  expect(actionCardInLanguage(card, 'en')).toBe(card)
  return said
}

/** How a confirm ended, in Spanish, from the executor's own message. */
export function resultInSpanish(result: { ok: boolean; message: string } & Partial<ChimmyActionConfirmResult>, names: readonly string[] = []): string {
  const said = actionResultText({ status: result.ok ? 'executed' : 'refused', ...result }, 'es')
  expect(hasEnglish(said, names), said).toBe(false)
  return said
}
