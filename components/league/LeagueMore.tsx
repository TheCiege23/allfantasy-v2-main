'use client'

import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

export function LeagueMore({ children, label, testId, enabled = true, reveal = false, current }: {
  children: ReactNode
  label?: string
  testId?: string
  enabled?: boolean
  reveal?: boolean
  current?: string
}) {
  const { t } = useOptionalLanguage()
  if (!enabled) return <>{children}</>
  return (
    <details className="group/league-more min-w-0 rounded-xl border border-current/15" data-testid={testId} open={reveal || undefined}>
      <summary aria-label={label} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
        <span>{t('draftRoom.shell.mobile.more')}{current ? <span className="font-normal opacity-75"> · {current}</span> : null}</span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open/league-more:rotate-180" aria-hidden />
      </summary>
      <div className="min-w-0 space-y-3 px-3 pb-3">{children}</div>
    </details>
  )
}
