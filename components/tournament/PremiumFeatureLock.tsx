'use client'

import Link from 'next/link'
import { Lock } from 'lucide-react'
import type { AfPlanId } from '@/lib/tournament/af-premium-plans'
import { AF_PLANS } from '@/lib/tournament/af-premium-plans'
import { withLockReturn } from '@/lib/monetization/lockReturn'
import { upgradePathForPlan } from '@/lib/monetization/upgradeDestination'
import { cn } from '@/lib/utils'

export function PremiumFeatureLock({
  requiredPlan,
  featureLabel,
  returnTo,
  className,
}: {
  requiredPlan: AfPlanId
  featureLabel: string
  returnTo?: string
  className?: string
}) {
  const plan = AF_PLANS[requiredPlan]
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/80',
        className,
      )}
    >
      <Lock className="h-3.5 w-3.5 shrink-0 text-white/60" aria-hidden />
      <span>
        <span className="font-semibold">{featureLabel}</span> is included with{' '}
        <span className="text-white">{plan.label}</span>.
      </span>
      {/* The plan's checkout — `/settings` sells nothing. */}
      <Link href={withLockReturn(upgradePathForPlan(requiredPlan), { back: returnTo, source: returnTo ? "lock_tournament_brief" : undefined })} className="inline-flex min-h-9 items-center rounded-sm font-semibold focus-visible:outline focus-visible:outline-2 sm:ml-auto text-cyan-300 underline-offset-2 hover:text-cyan-200 hover:underline">
        View plans
      </Link>
    </div>
  )
}
