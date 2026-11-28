'use client'

import { useLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * "How do I connect LeagueSafe?" — step by step, for the commissioner and for every manager who wonders how their
 * payment shows up here (owner, 2026-11-28: "add a step by step faq for users to add the leaguesafe account so we
 * can track payments of users in the league"). The steps are the connect card's own (LeagueSafeConnectCard), in
 * plain words; AllFantasy never holds the money. English and Spanish (`dues.lsFaq.*`).
 */
const STEPS = [1, 2, 3, 4, 5, 6] as const

export function LeagueSafeFaq() {
  const { t } = useLanguage()
  return (
    <details className="rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="leaguesafe-faq">
      <summary className="cursor-pointer text-[13px] font-semibold text-white">{t('dues.lsFaq.summary')}</summary>
      <ol className="mt-3 space-y-3">
        {STEPS.map((n) => (
          <li key={n} className="flex gap-3">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-[12px] font-bold text-emerald-300">{n}</span>
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-white">{t(`dues.lsFaq.s${n}t`)}</span>
              <span className="block text-[12px] leading-relaxed text-white/65">{t(`dues.lsFaq.s${n}b`)}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[11px] text-white/45">{t('dues.lsFaq.note')}</p>
    </details>
  )
}
