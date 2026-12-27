'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { HolidaySaleStrip, useHolidaySale } from '@/components/launch/HolidaySaleStrip'
import { LaunchOfferStrip } from '@/components/launch/LaunchOfferStrip'
import { CoreDepthLockCta } from '@/components/core-app/CoreDepthLockCta'
import type { LaunchOfferView } from '@/lib/monetization/foundingMember'
import { trackLockedFeatureConversionClick, trackLockedFeatureViewed } from '@/lib/monetization-analytics'
import { isTrustedWebActivity } from '@/lib/platform/isTrustedWebActivity'

/**
 * The ONE upgrade ask on the /core home (owner, 2026-12-03: "Sale wins when on"). In order:
 *   1. the holiday sale, while it runs;
 *   2. otherwise the launch offer, before the paywall;
 *   3. otherwise Pro for a player, or the Commissioner plan for someone who runs a league.
 * It replaced up to two strips stacked above the headline. Only a viewer we KNOW has no plan gets one —
 * page.tsx renders nothing at all when the plan read failed.
 *
 * COUNTED WHEN SHOWN. Before this, no ask on the home recorded an impression, so its click rate could
 * not be read. Each ask now records one view when it first scrolls into sight, and its click, under its
 * own entry source (`lock_home_<kind>`, the beacon's id rule in upgradeEntrySource.ts).
 *
 * "NOT NOW" hides that ask on this device for two weeks. It is per ask, so dismissing the Pro card
 * does not also hide a sale that starts tomorrow. Nothing is drawn until the device has been asked,
 * so a dismissed card never flashes in and back out.
 */

export type HomeAskKind = 'sale' | 'launch' | 'pro' | 'commish'

export const HOME_ASK_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000
const snoozeKey = (kind: HomeAskKind) => `af_home_ask_snooze_${kind}`

/** Which ask shows — the rule above, apart from the browser so it can be tested on its own. */
export function chooseHomeAsk(input: { saleOn: boolean; launchOffer: boolean; commissioner: boolean }): HomeAskKind {
  if (input.saleOn) return 'sale'
  if (input.launchOffer) return 'launch'
  return input.commissioner ? 'commish' : 'pro'
}

function snoozed(kind: HomeAskKind, now: number): boolean {
  try {
    const at = Number(window.localStorage.getItem(snoozeKey(kind)))
    return Number.isFinite(at) && at > 0 && now - at < HOME_ASK_SNOOZE_MS
  } catch {
    return false
  }
}

/** Records one view the first time `ref` is on screen. */
function useSeenOnce(ref: React.RefObject<HTMLElement | null>, active: boolean, onSeen: () => void) {
  const seen = useRef(false)
  const cb = useRef(onSeen)
  cb.current = onSeen
  useEffect(() => {
    const el = ref.current
    if (!active || !el || seen.current) return
    const record = () => {
      if (seen.current || el.getClientRects().length === 0) return
      seen.current = true
      cb.current()
    }
    if (typeof IntersectionObserver === 'undefined') {
      record()
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      record()
      observer.disconnect()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [active, ref])
}

export function HomeUpgradeAsk({
  launchOffer,
  saleApplies = true,
  commissioner,
  leagueCount,
  runCount,
  price,
}: {
  launchOffer: LaunchOfferView | null
  /** False when checkout would not give this viewer the running sale (holidaySaleAppliesToUser). */
  saleApplies?: boolean
  /** Runs at least one league: the Commissioner plan is the ask, not Pro. */
  commissioner: boolean
  leagueCount: number
  runCount: number
  /** The plan's monthly price, from the catalog ("$9.99"). */
  price: string | null
}) {
  const m = useMessages(homeGlanceMessages)
  const runningSale = useHolidaySale(launchOffer)
  const sale = saleApplies ? runningSale : null
  /*
   * Read once mounted: whether this is the Android app (a Trusted Web Activity) — the sale strip hides
   * itself there, so the sale must not win and leave a lone "Not now" — and, through it, whether the
   * device has put this ask off. Nothing is drawn before.
   */
  const [env, setEnv] = useState<{ twa: boolean } | null>(null)
  useEffect(() => setEnv({ twa: isTrustedWebActivity() }), [])
  const [dismissed, setDismissed] = useState<HomeAskKind | null>(null)
  const kind = chooseHomeAsk({ saleOn: Boolean(sale) && !env?.twa, launchOffer: Boolean(launchOffer), commissioner })
  const hidden = !env || dismissed === kind || snoozed(kind, Date.now())
  const ref = useRef<HTMLDivElement>(null)
  const source = `lock_home_${kind}`
  const strip = kind === 'sale' || kind === 'launch'
  // The plan card's own link records its view and click (CoreDepthLockCta); the strips get them here.
  useSeenOnce(ref, !hidden && strip, () => trackLockedFeatureViewed({ surface: source }))

  if (hidden) return null
  const notNow = (
    <button
      type="button"
      className="af-hgl-notnow"
      data-testid="home-ask-not-now"
      onClick={() => {
        try {
          window.localStorage.setItem(snoozeKey(kind), String(Date.now()))
        } catch {
          /* private mode: hide it for this visit only */
        }
        setDismissed(kind)
      }}
    >
      {m.notNow}
    </button>
  )

  if (strip) {
    const body: ReactNode = kind === 'sale' ? <HolidaySaleStrip surface="core" /> : <LaunchOfferStrip offer={launchOffer} surface="core" />
    return (
      <div
        ref={ref}
        className="af-hgl-ask-wrap"
        data-testid="home-ask"
        data-hide-in-ios-app
        data-ask={kind}
        onClickCapture={(e) => {
          if ((e.target as Element).closest?.('a')) trackLockedFeatureConversionClick({ surface: source, ctaType: 'upgrade' })
        }}
      >
        {body}
        {notNow}
      </div>
    )
  }

  const pro = kind === 'pro'
  return (
    <section ref={ref} className="af-hgl-ask" data-testid="home-ask" data-ask={kind} data-hide-in-ios-app aria-labelledby="af-hgl-ask-title">
      <h2 id="af-hgl-ask-title">{pro ? m.proTitle : m.commishTitle}</h2>
      <p>
        {pro ? m.proBody(leagueCount) : m.commishBody(runCount)}{price ? <> <span data-ios-purchase>{m.perMonth(price)}</span></> : null}
      </p>
      <div className="af-hgl-ask-row">
        <CoreDepthLockCta
          href={pro ? '/pro' : '/commissioner-upgrade'}
          source={source}
          requiredPlan={pro ? 'AF Pro' : 'AF Commissioner'}
          className="af-hgl-ask-cta"
          testId="home-ask-cta"
          offerTrial={pro}
        >
          {pro ? m.proCta : m.commishCta}
        </CoreDepthLockCta>
        {notNow}
      </div>
    </section>
  )
}
