'use client'

import { useSearchParams } from 'next/navigation'
import { resolveLockArrival } from '@/lib/monetization/lockedFeature'
import '@/components/monetization/af-monetization.css'

/**
 * "You hit X. Nothing was lost." — the banner the gate pattern was missing.
 *
 * ⚠ THE REASSURANCE IS THE POINT, NOT THE LABEL. Someone arrives here mid-task,
 * having been stopped. The handoff specifies a `--warn-soft` banner that names the
 * feature AND says nothing was lost, because the unspoken worry on a paywall is
 * that the draft pick, the trade, or the waiver claim went away when the modal
 * appeared. Naming the feature without answering that leaves the anxiety intact.
 *
 * ⚠ RENDERS NOTHING WHEN THE FEATURE IS UNKNOWN. `resolveLockedFeature` returns
 * null for any value not verified against a real caller, and null must stay
 * silent — a banner reading "you hit the some_new_key feature" is worse than no
 * banner, because it converts a reassurance into evidence that we do not know what
 * happened either.
 */
export function LockedFeatureBanner() {
  const searchParams = useSearchParams()
  const arrival = resolveLockArrival({
    feature: searchParams?.get('feature'),
    lock: searchParams?.get('lock'),
    from: searchParams?.get('from'),
  })
  if (!arrival) return null

  /*
   * A lock arrival (a /core lock or its blurred preview, `lock=` / `from=lock_…`) says plainly that the thing is
   * only available with a subscription and which plan includes it — the owner's ask, 2026-12-19: people did not
   * know what they were paying for. The established `feature=` gates keep their "You were using …" wording.
   */
  const fromLock = arrival.kind === 'lock'
  return (
    <div className="af-mz-lockbanner" role="status" data-testid="locked-feature-banner">
      <span className="af-mz-lockbanner-glyph" aria-hidden>
        ⦿
      </span>
      <div>
        {fromLock ? (
          <p className="af-mz-lockbanner-title">
            {arrival.label ? (
              <>
                <strong>{arrival.label}</strong> is only available with a subscription.
              </>
            ) : (
              <>That feature is only available with a subscription.</>
            )}
          </p>
        ) : (
          <p className="af-mz-lockbanner-title">
            You were using <strong>{arrival.label}</strong>.
          </p>
        )}
        <p className="af-mz-lockbanner-body">
          {arrival.planName ? <>It&apos;s included with {arrival.planName}. </> : null}
          Nothing was lost — pick a plan below, or use tokens for one-off access, and you can carry
          straight on.
        </p>
      </div>
    </div>
  )
}
