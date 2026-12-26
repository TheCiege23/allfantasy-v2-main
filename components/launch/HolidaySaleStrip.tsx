'use client'

import '@/components/launch/af-holiday-sale.css'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  getHolidaySale,
  holidaySaleHeadline,
  holidaySaleName,
  holidaySaleTerms,
  saleForViewer,
  type HolidaySaleView,
} from '@/lib/monetization/holidaySale'
import type { LaunchOfferView } from '@/lib/monetization/foundingMember'
import { pad2, splitRemaining, type CountdownParts } from '@/components/launch/launchTime'
import { isTrustedWebActivity } from '@/lib/platform/isTrustedWebActivity'

/*
 * The holiday-sale banner (lib/monetization/holidaySale.ts — Black Friday, then New Year): the sale's
 * headline and terms, a countdown to its end, and — off /pricing — a button to the plans.
 *
 * Renders nothing outside the sale window, and it re-checks the clock every second, so a page left
 * open across Friday midnight or Monday midnight turns it on or off without a reload.
 *
 * ⚠ WEB ONLY. `data-hide-in-ios-app` hides it in the iOS app, and it hides itself in the Android app
 * (a Trusted Web Activity) — both sell through their store at the store's price, which this sale does
 * not change. The Android check needs the browser, so it runs after mount.
 */
export type HolidaySaleSurface = 'pricing' | 'landing' | 'signup' | 'core'

/** Pass the viewer's launch offer where it is known, so nobody is shown a sale checkout will not give them. */
export function useHolidaySale(offer: LaunchOfferView | null = null): HolidaySaleView | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return saleForViewer(getHolidaySale(now), {
    foundingMember: offer?.founding?.audience === 'member',
    pastSubscriber: offer?.pastSubscriber === true,
  })
}

function remaining(sale: HolidaySaleView, now: number): CountdownParts | null {
  return splitRemaining(Date.parse(sale.endsAt) - now)
}

export function HolidaySaleStrip({ surface, className }: { surface: HolidaySaleSurface; className?: string }) {
  const sale = useHolidaySale()
  const [inAndroidApp, setInAndroidApp] = useState(false)
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setInAndroidApp(isTrustedWebActivity())
    const tick = () => setNow(Date.now())
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [])
  if (!sale || inAndroidApp) return null

  const parts = now === null ? null : remaining(sale, now)
  const name = holidaySaleName(now ?? Date.now())
  const cls = ['af-hs', className].filter(Boolean).join(' ')
  return (
    <section
      className={cls}
      data-hide-in-ios-app
      data-surface={surface}
      aria-label={`${sale.id === 'bf2026' ? `${name} sale` : name}: ${holidaySaleHeadline(sale)}`}
      data-testid={`holiday-sale-${surface}`}
    >
      <div className="af-hs-copy">
        <span className="af-hs-tag">{name}</span>
        <p className="af-hs-title">{holidaySaleHeadline(sale)}</p>
        <p className="af-hs-body">{holidaySaleTerms(sale)}</p>
      </div>
      <div className="af-hs-side">
        {parts ? (
          <span
            className="af-hs-clock"
            role="timer"
            aria-live="off"
            aria-label={`${parts.days} days, ${parts.hours} hours and ${parts.minutes} minutes left`}
          >
            <span aria-hidden>
              {parts.days > 0 ? `${parts.days}d ` : ''}
              {pad2(parts.hours)}h {pad2(parts.minutes)}m {pad2(parts.seconds)}s
            </span>
            <span className="af-hs-clock-label" aria-hidden>
              left
            </span>
          </span>
        ) : null}
        {/* No button on /pricing (the plans are right there) or /signup (it would pull people out of signing up). */}
        {surface === 'landing' || surface === 'core' ? (
          <Link href="/pricing" className="af-hs-cta" data-testid={`holiday-sale-cta-${surface}`}>
            See the deal
          </Link>
        ) : null}
      </div>
    </section>
  )
}
