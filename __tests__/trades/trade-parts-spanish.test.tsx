/** The trade cards read in Spanish: a pick's row says what the sentence above it says. */
import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

const lang = vi.hoisted(() => ({ value: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()),
  useOptionalLanguage: () => ({ language: lang.value, t: (k: string) => k }),
}))
vi.mock('@/components/i18n/useMessages', async () => {
  const { messagesFor } = await import('@/lib/i18n/messages')
  return { useMessages: (defs: never) => messagesFor(defs, lang.value as never) }
})

import { TradeMoveCard } from '@/components/trades/TradeParts'

const pick = { id: 'k', label: '2027 1st', sublabel: 'Draft pick', pick: { season: 2027, round: 1 }, value: 1500 }
const text = (language: string, asset: object = pick) => {
  lang.value = language
  return render(<TradeMoveCard dir="get" title="x" empty="-" assets={[asset as never]} />).container.textContent
}

describe('a pick row', () => {
  it('is worded in the reader’s language', () => {
    expect(text('es')).toContain('1.ª ronda de 2027Selección del draft')
    expect(text('en')).toContain('2027 1stDraft pick')
  })
  it('keeps a label that says more than the round, and the team it comes from', () => {
    expect(text('es', { ...pick, label: '2026 Round 1, Pick 4', note: 'De Night Shift' })).toContain('2026 Round 1, Pick 4De Night Shift')
  })
})
