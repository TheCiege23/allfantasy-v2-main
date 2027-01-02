'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { commissionerWords } from '@/lib/core-app/commissionerWords'

/** The commissioner sentences of lib/core-app/commissionerWords.ts in the reader's language. */
export function useCommissionerWords(): (english: string) => string {
  const { language } = useOptionalLanguage()
  return (english) => commissionerWords(language, english)
}
