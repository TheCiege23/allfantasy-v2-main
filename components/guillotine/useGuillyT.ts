'use client'

import { useCallback } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { guillyText } from '@/lib/guillotine/guillySpanish'

/**
 * `t('Chop line')` for the Guilly screens: the Spanish when the viewer reads Spanish, the English otherwise, and
 * the English for any label the dictionary does not hold yet (lib/guillotine/guillySpanish.ts).
 */
export function useGuillyT(): (english: string) => string {
  const { language } = useOptionalLanguage()
  return useCallback((english: string) => guillyText(language, english), [language])
}
