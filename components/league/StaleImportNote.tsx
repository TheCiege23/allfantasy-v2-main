'use client'

import { TriangleAlert } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { staleImport, staleImportNote } from '@/lib/league/staleImport'

/** "Not updated since Dec 15…" under a league's header. Renders nothing for a league that is up to date. */
export function StaleImportNote({ platform, lastSyncedAt, className }: {
  platform: string | null | undefined
  lastSyncedAt: Date | string | null | undefined
  className: string
}) {
  const { language } = useOptionalLanguage()
  const stale = staleImport({ platform, lastSyncedAt }, new Date(), language)
  if (!stale) return null
  return (
    <p className={className} data-testid="stale-import-note">
      <TriangleAlert size={14} aria-hidden />
      <span>{staleImportNote(stale, language)}</span>
    </p>
  )
}
