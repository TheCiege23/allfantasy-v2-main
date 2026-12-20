/**
 * The feature a user hit before being sent to upgrade — named, and returnable to.
 *
 * ⚠ THIS EXISTS BECAUSE THE PARAMETER WAS BEING SILENTLY DISCARDED. Gates link to
 * `/upgrade?plan=pro&feature=player_comparison_explanations`, and the upgrade
 * surface read only `?highlight=`. Measured across the codebase: 7 callers send
 * `highlight` (read), 3 send `feature` (dropped). So a third of the gates landed
 * someone on a generic pricing page immediately after they hit a specific lock,
 * with nothing on screen acknowledging what they had just been stopped from doing.
 *
 * The monetization handoff states the gate pattern as three rules — name the tier
 * and its price, carry the feature through in the link, always offer tokens as an
 * alternative. Rule two was written into every gate's href and then thrown away at
 * the destination.
 *
 * ⚠ THESE KEYS ARE THE URL VOCABULARY, NOT `SubscriptionFeatureId`. They overlap
 * but are not the same set: `player_comparison_explanations` and `advanced_scoring`
 * are query values that no feature-id union contains. Typing this against
 * SubscriptionFeatureId would have looked tidier and matched nothing.
 */

import { getPremiumMonetizationForFeature } from "@/lib/monetization/feature-monetization-matrix"
import type { SubscriptionFeatureId } from "@/lib/subscription/types"
import { CORE_DEPTH, type CoreDepth } from "@/lib/core-app/coreDepthAccess"

type LockedFeature = {
  /** What the user was trying to do, in their words. */
  label: string
  /**
   * Where to send them once they have paid.
   *
   * ⚠ NULL IS A REAL ANSWER. Some locks live inside a league or a bracket whose id
   * we do not have on the upgrade page, so there is no honest destination — better
   * a generic "you're all set" than a confident button to the wrong league.
   */
  href: string | null
}

/**
 * Every `?feature=` value in use, verified by grep against the callers rather than
 * imagined. Each href is where that lock actually lives.
 */
const LOCKED_FEATURES: Record<string, LockedFeature> = {
  player_comparison_explanations: {
    label: 'player comparison explanations',
    href: '/core/players',
  },
  league_rankings: {
    // components/app/power-rankings/AICommentary.tsx
    label: 'power rankings commentary',
    href: '/core/rankings?scope=league&panel=power',
  },
  waiver: {
    // components/waivers/AIWaiverRecommendationsPanel.tsx, lib/entitlements/afAccess.ts
    label: 'waiver recommendations',
    href: null, // league-scoped — we do not hold the league id here
  },
  commissioner: {
    // components/waivers/CommissionerWaiverInsightsPanel.tsx, lib/entitlements/afAccess.ts
    label: 'commissioner insights',
    href: '/core/commissioner',
  },
  commissioner_ai_tools: {
    label: 'commissioner tools',
    href: '/core/commissioner',
  },
  advanced_scoring: {
    // World Cup bracket settings + create
    label: 'advanced scoring',
    href: null, // bracket-scoped
  },
  ai_chat: {
    label: 'Chimmy',
    href: null,
  },
}

/**
 * Resolve a raw query value.
 *
 * ⚠ AN UNKNOWN VALUE RETURNS null RATHER THAN A GUESS. A gate could add a new
 * `?feature=` tomorrow, and rendering "you hit the some_new_key feature" would be
 * worse than rendering nothing — the banner exists to be reassuring and specific,
 * and a raw identifier is neither.
 */
export function resolveLockedFeature(raw: string | null | undefined): LockedFeature | null {
  if (!raw) return null
  const key = raw.trim().toLowerCase()
  const listed = LOCKED_FEATURES[key]
  if (listed) return listed
  /*
   * Every `FeatureGate` / `LockedFeatureCard` links with `feature=<SubscriptionFeatureId>`
   * (buildMonetizationUpgradePathForFeature), and almost none of those ids are in the list above — so
   * "You were using …" and "Back to …" stayed blank for nearly every lock. A premium feature has a real
   * title in the plan matrix: that is a name, not a guess. Its href stays null — the lock's own
   * `back=` (lib/monetization/lockReturn.ts) is the honest destination, league id and all.
   */
  const entry = getPremiumMonetizationForFeature(key as SubscriptionFeatureId)
  return entry?.title ? { label: entry.title, href: null } : null
}

/**
 * What the upgrade banner says when someone arrives from a lock (owner's request, 2026-12-19: tapping a
 * blurred premium preview must land on the subscription page saying the thing is "only available with a
 * subscription"). Before this, a /core lock sent `from=lock_<surface>` and `lock=` was not sent at all, and
 * the banner read only `feature=` — so a lock arrival got a bare pricing page.
 *
 * Order: a known `feature=` (the established gates) → a known `lock=<core depth>` → any `from=lock_…`
 * (a lock we cannot name: say so generically rather than invent a name). Anything else renders nothing.
 */
export type LockArrival = {
  /** `feature` — an established `?feature=` gate; `lock` — a /core lock or its preview. */
  kind: 'feature' | 'lock'
  /** The feature's name, or null for a lock we know was hit but cannot name. */
  label: string | null
  /** The plan that unlocks it, when known. */
  planName: string | null
  href: string | null
}

export function resolveLockArrival(params: {
  feature?: string | null
  lock?: string | null
  from?: string | null
}): LockArrival | null {
  const feature = resolveLockedFeature(params.feature)
  if (feature) return { kind: 'feature', label: feature.label, planName: null, href: feature.href }
  const depthKey = params.lock?.trim().toLowerCase()
  if (depthKey && Object.prototype.hasOwnProperty.call(CORE_DEPTH, depthKey)) {
    const spec = CORE_DEPTH[depthKey as CoreDepth]
    return { kind: 'lock', label: spec.label, planName: spec.planName, href: null }
  }
  const from = params.from?.trim().toLowerCase()
  if (from && from.startsWith('lock_')) return { kind: 'lock', label: null, planName: null, href: null }
  return null
}
