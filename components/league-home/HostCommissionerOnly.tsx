'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { onlyHostCommissionerText } from '@/lib/league/hostCommissioner'
import { MAKE_NATIVE_LABEL, NATIVE_SWITCH_ANCHOR } from '@/lib/league/makeNativeLeague'

export type HostCommissionerNames = { names: string[]; platformLabel: string }

/**
 * In place of a "Switch to AllFantasy" card, for someone who runs their own import here but not the league itself: one
 * sentence naming who can switch it (lib/league/nativeSwitchAccess.ts). No button, since the server would refuse it.
 */
export function HostCommissionerOnly({ who }: { who: HostCommissionerNames }) {
  const { language } = useOptionalLanguage()
  const t = (text: string) => hubText(language, text)
  return (
    <section
      id={NATIVE_SWITCH_ANCHOR}
      className="af-readiness scroll-mt-4 rounded-2xl border border-white/[0.08] p-4"
      data-testid="native-switch-other-commissioner"
      aria-labelledby="native-switch-other-title"
    >
      <p id="native-switch-other-title" className="af-admin-eyebrow text-[11px] font-black uppercase tracking-[0.18em]">{t(MAKE_NATIVE_LABEL)}</p>
      <p className="mt-1 break-words text-sm leading-6 text-white/80">{onlyHostCommissionerText(who, t)}</p>
    </section>
  )
}

/** "I'm the commissioner of this league on ESPN": asked only when the import stored no commissioner. */
export function ConfirmHostCommissioner({ platformLabel, checked, onChange }: { platformLabel: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const { language } = useOptionalLanguage()
  const t = (text: string) => hubText(language, text)
  return (
    <label className="mt-3 flex min-h-[44px] items-start gap-2 text-xs leading-5 text-white/80" data-testid="native-switch-confirm-commissioner">
      <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>
        <span className="font-bold text-white">{t(`I'm the commissioner of this league on ${platformLabel}.`)}</span>{' '}
        {t('The import didn’t say who is, so we keep a record of your answer.')}
      </span>
    </label>
  )
}
