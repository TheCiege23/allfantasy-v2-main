'use client'

/**
 * A single action button that shows its plan lock BEFORE it is pressed.
 *
 * `FeatureGate` swaps its children for a full locked card, which is right for a panel and too big for one
 * button in a row. Several dynasty AI buttons (dynasty insights, the 3-5 year plan) had no lock at all: a
 * member without the plan pressed them and only then read the server's refusal (census 2026-11-30). With the
 * plan, or while the plan is still loading, the real button renders unchanged; without it, a locked button
 * names the plans and goes to the upgrade page.
 */
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Lock } from 'lucide-react'
import { useEntitlement } from '@/hooks/useEntitlement'
import type { SubscriptionFeatureId } from '@/lib/subscription/types'
import { getGateDef } from '@/lib/subscription/featureGating'

/** "AF Pro or AF Legacy": the plans the gate itself names (Supreme is implied, as on every lock card). */
export function lockedPlanNames(featureId: SubscriptionFeatureId): string {
  return getGateDef(featureId).requiredPlanDisplay.join(' or ')
}

export function PlanLockedButton({
  featureId,
  label,
  className,
  planClassName = 'text-white/45',
  testId,
  children,
}: {
  featureId: SubscriptionFeatureId
  /** What the action is, for the locked button ("Chimmy's dynasty insights"). */
  label: string
  className?: string
  /** The plan names' colour; the default is for a dark card. */
  planClassName?: string
  testId?: string
  children: ReactNode
}) {
  const { featureAccess, loading, upgradePath } = useEntitlement(featureId)
  if (loading || featureAccess) return <>{children}</>
  return (
    <Link
      href={upgradePath}
      data-testid={testId}
      aria-label={`${label}: included with ${lockedPlanNames(featureId)}`}
      className={className ?? 'inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-white/70 hover:text-white'}
    >
      <Lock className="h-3.5 w-3.5" aria-hidden />
      <span>{label}</span>
      <span className={planClassName}>· {lockedPlanNames(featureId)}</span>
    </Link>
  )
}
