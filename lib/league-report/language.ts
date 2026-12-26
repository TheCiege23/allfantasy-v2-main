import 'server-only'

import { cookies } from 'next/headers'

import { enEsLanguage } from '@/lib/i18n/bilingual'
import { LANG_COOKIE_KEY } from '@/lib/i18n/constants'

/** English or Spanish for the report pages: what the link asks for, else what this visitor chose before. */
export async function reportLanguage(asked: string | string[] | undefined): Promise<'en' | 'es'> {
  const lang = Array.isArray(asked) ? asked[0] : asked
  return enEsLanguage(lang || (await cookies()).get(LANG_COOKIE_KEY)?.value)
}
