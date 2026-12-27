'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { track } from '@/lib/analytics/dataLayer'
import { resolvePlanTierFromSku } from '@/lib/monetization-analytics'
import { useGeoRestriction } from '@/lib/geo/useGeoRestriction'
import { resolveCheckoutUrl } from '@/lib/monetization/checkout-client'
import { manageNativeSubscriptions, restoreNativePurchases, useNativeIapPrices } from '@/lib/monetization/native-iap-client'
import { PLAN_FAMILY_INCLUDES, type PlanFamilyKey } from '@/lib/monetization/planIncludes'
import { FREE_CHIMMY_QUESTIONS_PER_DAY } from '@/lib/tokens/freeChimmyQuestions'
import { LockedFeatureBanner } from '@/components/monetization/LockedFeatureBanner'
import { CheckoutOutcomePanel } from '@/components/monetization/CheckoutOutcomePanel'
import { usePostPurchaseSync } from '@/hooks/usePostPurchaseSync'
import { useLaunchOffer } from '@/components/launch/LaunchOfferContext'
import { BrandShield } from '@/components/brand/BrandShield'
import { LaunchOfferStrip } from '@/components/launch/LaunchOfferStrip'
import { HolidaySaleStrip, useHolidaySale } from '@/components/launch/HolidaySaleStrip'
import { getHolidaySale, holidaySaleHeadline, holidaySalePriceUsd, saleCovers } from '@/lib/monetization/holidaySale'
// af-core.css carries the .af-core token layer (--surface, --line, --chip, --text2 …)
// that every rule in af-pricing.css reads. AfCoreShell imports it for screens inside
// the shell; this one renders standalone at /pricing, so without this line the whole
// token layer is missing. Measured on the live page before this fix: 11 of the 20
// tokens af-pricing.css consumes computed to the EMPTY STRING — --surface, --surface2,
// --line, --line2, --text2, --chip, --chip-line, --accent-ink, --good-soft, --warn-soft
// and --chimmy — while --accent fell through to the unrelated #2563EB in
// app/globals.css instead of the design's #22d3ee teal. Plan cards painted with
// background rgba(0,0,0,0) and no border, the checkout buttons rendered as unfilled
// transparent rectangles, and in dark mode the page background computed to pure black
// rather than #06070f. Must precede af-pricing.css so the tokens exist before use.
//
// Same failure, same fix as LandingV4.tsx and AuthV4.tsx — both of which carry the
// equivalent note. This screen was simply missed when those two were repaired.
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-pricing.css'
import '@/components/core-app/af-pricing-redesign.css'
import '@/components/core-app/af-pricing-compare.css'
import { useMessages } from '@/components/i18n/useMessages'
import { plansScreenMessages } from '@/lib/core-app/messages/plansScreen'
import { pricingCardStatus, type PricingAccount } from '@/lib/core-app/pricingAccount'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { ComparisonCell, ComparisonGroup, ComparisonTier, PlanExample } from '@/lib/monetization/planComparison'
import { pricingGuideMessages } from '@/lib/core-app/messages/pricingGuide'
import { trialAppliesTo, useTrialOffer } from '@/lib/monetization/useTrialOffer'
import {
  pricingHeadline,
  splitComingSoon,
  supremeValue,
  SUPREME_VALUE_BULLET,
  yearlySavingsRange,
} from '@/lib/core-app/pricingGuide'
import '@/components/core-app/af-pricing-guide.css'

/**
 * Screen 18a — pricing.
 *
 * ⚠ EVERY FIGURE COMES FROM THE CATALOG VIA getPlanPresentations. Nothing here is
 * typed as a literal. That is not tidiness: the token grants were wrong in three
 * separate files this morning, each of which had transcribed a number rather than
 * derived it, and the copy customers read was never the load-bearing one. A
 * pricing page that restates prices is a fourth place for them to be wrong.
 *
 * ⚠ TWO DELIBERATE DEPARTURES FROM THE HANDOFF, BOTH BECAUSE THE FACTS MOVED:
 *
 * 1. NO TOKEN LINE ON PLAN CARDS. The design puts an allowance on every one.
 *    Subscriptions no longer grant tokens at all — tokens are the pay-per-use path
 *    for people who do not subscribe — so that line would describe a product we
 *    stopped selling.
 *
 * 2. "BEST VALUE" ON SUPREME, NOT "MOST POPULAR" ON COMMISSIONER. Popularity is a
 *    claim about behaviour and there are currently zero subscribers, so it would be
 *    fabricated social proof. "Best value" is arithmetic anyone can check: Supreme
 *    is $19.99 against $24.98 for Pro and Commissioner bought separately.
 *    (Re-confirmed by the owner 2026-08-19 against handoff 18a build rule 2, which
 *    asks for MOST POPULAR on Commissioner. The departure stands.)
 *
 * ⚠ THE ROOT ELEMENT MUST CARRY `af-core` AS WELL AS `af-pr`. This is the second
 * half of the token fix described at the af-core.css import above, and it is easy
 * to do one without the other: af-core.css declares the palette on the `.af-core`
 * SCOPE rather than at :root — deliberately, so the handoff cannot repaint the
 * rest of the product — so importing the stylesheet without also naming the class
 * leaves every var() in af-pricing.css still resolving to nothing. This screen
 * shipped with neither half.
 */

export type PricingPlan = {
  planFamily: string
  name: string
  description: string
  monthlySku: string | null
  monthlyPrice: number | null
  yearlySku: string | null
  yearlyPrice: number | null
  savings: { savedUsd: number; savedPct: number; effectiveMonthly: number } | null
}

export type PricingPack = {
  sku: string
  title: string
  amountUsd: number
  tokenAmount: number | null
}

type PricingV4Props = {
  plans: PricingPlan[]
  packs: PricingPack[]
  /**
   * Retired 2026-11-14: the chip is now the yearly saving as a RANGE, derived from `plans`
   * (lib/core-app/pricingGuide.ts). Accepted and ignored so older callers still compile.
   */
  savingsHeadline?: string | null
  signedIn?: boolean
  /**
   * The signed-in viewer's plan, renewal and token balance (lib/core-app/pricingAccount.ts), read on the
   * server. Null for a visitor or a failed read: no banner and no YOUR PLAN chip, exactly as before.
   */
  account?: PricingAccount | null
  /** The plain-language comparison table, computed on the server from the paywall's own checks. */
  comparison?: ComparisonGroup[]
  /** Retired 2026-11-14 with the "What you can do" boxes: the cards and the table already say it. */
  examples?: Record<ComparisonTier, readonly PlanExample[]>
}

function ComparisonCellView({ cell }: { cell: ComparisonCell }) {
  if (cell.kind === 'yes') return <span className="af-pr-cmp-yes" aria-label="Included">✓</span>
  if (cell.kind === 'no') return <span className="af-pr-cmp-no" aria-label="Not included">—</span>
  if (cell.kind === 'soon') return <span className="af-pr-cmp-soon">Coming soon</span>
  return <span className="af-pr-cmp-text">{cell.text}</span>
}

/**
 * Plain-language comparison. Every tick is what `hasFeatureAccessForPlans` answers for that plan
 * (lib/monetization/planComparison.ts), so the table cannot promise what the paywall refuses.
 * Scrolls sideways on a phone with the feature column pinned.
 */
function ComparisonTable({ groups: allGroups, columns }: { groups: ComparisonGroup[]; columns: { tier: ComparisonTier; name: string }[] }) {
  const g = useMessages(pricingGuideMessages)
  /*
   * 2026-11-14 guide pass: folded, because the cards above already list what each plan adds — the
   * table is for someone checking one feature, not a third reading of the same list. Rows that are
   * "Coming soon" on every plan compare nothing, so they become one line under it.
   */
  const { groups, soon } = splitComingSoon(allGroups)
  return (
    <details className="af-pr-compare af-prg-compare" data-testid="pricing-compare">
      <summary className="af-prg-compare-summary" id="af-pr-compare-h">
        {g.compareSummary}
      </summary>
      <p className="af-pr-sub af-pr-sub--tight">
        What each plan includes, in plain words. Commissioner features link to where{' '}
        <Link href="/commissioners">Commissioner OS</Link> shows them working.
      </p>
      <div className="af-pr-compare-scroll" tabIndex={0} aria-label="Plan comparison table, scrolls sideways">
        <table className="af-pr-compare-table">
          <thead>
            <tr>
              <th scope="col" className="af-pr-compare-feature">
                <span className="af-pr-visually-hidden">Feature</span>
              </th>
              {columns.map((c) => (
                <th key={c.tier} scope="col">
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id} data-group={g.id}>
              <tr className="af-pr-compare-group">
                <th scope="colgroup" colSpan={columns.length + 1}>
                  {g.title}
                </th>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.id} data-testid={`pricing-compare-row-${r.id}`}>
                  <th scope="row" className="af-pr-compare-feature">
                    <span className="af-pr-compare-label">{r.label}</span>
                    {r.detail ? <span className="af-pr-compare-detail">{r.detail}</span> : null}
                    {r.learnMoreHref ? (
                      <Link href={r.learnMoreHref} className="af-pr-examples-link">
                        See it in Commissioner OS
                      </Link>
                    ) : null}
                  </th>
                  {columns.map((c) => (
                    <td key={c.tier}>
                      <ComparisonCellView cell={r.cells[c.tier]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {soon.length > 0 ? (
        <p className="af-prg-soon" data-testid="pricing-coming-soon">
          {g.comingSoon(soon.map((r) => r.label).join(', '))}
        </p>
      ) : null}
    </details>
  )
}

/** The Plans board's kicker over each lane: who the plan is for. Free sits outside the lane list. */
const KICKER_KEY = {
  af_pro: 'kickerPro',
  af_commissioner: 'kickerCommissioner',
  af_supreme: 'kickerSupreme',
} as const

/**
 * The YOUR PLAN / "Included in AF Supreme" chip. Purely a marker: the checkout button beside it is
 * untouched, because switching interval (monthly to yearly) on the plan you hold is a real purchase.
 */
function CardStatus({ status, supremeName }: { status: 'yours' | 'included' | null; supremeName: string }) {
  const m = useMessages(plansScreenMessages)
  if (status === 'yours') return <span className="af-pr-yours" data-status="yours">{m.yourPlan}</span>
  if (status === 'included') return <span className="af-pr-yours" data-status="included">{m.includedIn(supremeName)}</span>
  return null
}

/** The board's dark account banner: which plan you are on, when it renews or ends, your tokens, and billing. */
function AccountBanner({ account, nativeApp, onManageNative }: { account: PricingAccount; nativeApp: boolean; onManageNative: () => void }) {
  const m = useMessages(plansScreenMessages)
  const locale = getAppIntlLocale()
  const end = account.planEnd
  const endWords = end?.renews === true ? m.renews : end?.renews === false ? m.ends : m.periodEnds
  const detail = [
    end ? endWords(new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(end.date))) : null,
    account.tokenBalance != null ? m.tokens(account.tokenBalance.toLocaleString(locale)) : null,
  ].filter(Boolean).join(' · ')
  return (
    <section className="af-pr-account af-prg-account" data-testid="pricing-account" aria-label={account.planName ? m.youreOn(account.planName) : m.youreFree}>
      {/* The headline already names the plan (2026-11-14), so this strip says only what it adds. */}
      <span className="af-pr-account-text">
        {detail ? <span className="af-pr-account-detail">{detail}</span> : null}
      </span>
      <span className="af-pr-account-actions">
        <Link href="/tokens" className="af-pr-account-btn">{m.seeTokens}</Link>
        {account.planName ? (
          nativeApp ? (
            <button type="button" className="af-pr-account-btn" onClick={onManageNative}>{m.manageBilling}</button>
          ) : (
            <Link href="/settings?tab=billing" className="af-pr-account-btn">{m.manageBilling}</Link>
          )
        ) : null}
      </span>
    </section>
  )
}

/**
 * Tokens spent per week, net of refunds (lib/tokens/weeklyTokenSpend.ts). One series, so the title
 * names it and there is no legend box; every bar answers on hover and keyboard focus, and the same
 * numbers sit in a table under "Show the numbers". The current week is partial and drawn lighter.
 */
function TokenSpendChart({ weeks }: { weeks: { weekStart: string; spent: number }[] }) {
  const m = useMessages(plansScreenMessages)
  const locale = getAppIntlLocale()
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))
  const total = weeks.reduce((sum, w) => sum + w.spent, 0)
  const max = Math.max(1, ...weeks.map((w) => w.spent))
  return (
    <section className="af-pr-spend" data-testid="pricing-spend" aria-label={m.spendTitle}>
      <header className="af-pr-spend-head">
        <h2 className="af-pr-spend-title">{m.spendTitle}</h2>
        {total > 0 ? <span className="af-pr-spend-total">{m.spendTotal(total.toLocaleString(locale))}</span> : null}
      </header>
      {total === 0 ? (
        <p className="af-pr-spend-none">{m.spendNone}</p>
      ) : (
        <>
          <ol className="af-pr-spend-bars">
            {weeks.map((w, i) => {
              const current = i === weeks.length - 1
              const label = m.spendWeek(day(w.weekStart), w.spent.toLocaleString(locale)) + (current ? ` (${m.spendThisWeek})` : '')
              return (
                <li key={w.weekStart} className="af-pr-spend-col" data-current={current || undefined} data-testid="pricing-spend-bar">
                  <span className="af-pr-spend-bar" tabIndex={0} aria-label={label} title={label}
                    style={{ height: `${w.spent > 0 ? Math.max(4, Math.round((w.spent / max) * 100)) : 0}%` }}>
                    <span className="af-pr-spend-tip" aria-hidden>{w.spent.toLocaleString(locale)}</span>
                  </span>
                  <span className="af-pr-spend-x" aria-hidden>{day(w.weekStart)}</span>
                </li>
              )
            })}
          </ol>
          <p className="af-pr-spend-note">{m.spendNote}</p>
          <details className="af-pr-spend-data">
            <summary>{m.spendTable}</summary>
            <table>
              <thead><tr><th scope="col">{m.spendColWeek}</th><th scope="col">{m.spendColTokens}</th></tr></thead>
              <tbody>
                {weeks.map((w) => <tr key={w.weekStart}><td>{day(w.weekStart)}</td><td>{w.spent.toLocaleString(locale)}</td></tr>)}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  )
}

type Interval = 'month' | 'year'

/**
 * ⚠ ASCENDING BY PRICE, so Supreme is the natural endpoint — which is what it is.
 *
 * ⚠ AF LEGACY (af_war_room) IS OFF THE LAUNCH PRICING — owner's decision 2026-09-24. At
 * $9.99 it sat beside Pro at the same price and was hard to tell apart from it, and
 * Supreme already includes its tools. The SKU is not retired: it still sells from
 * /upgrade?plan=war_room, and an existing subscriber keeps it. Leaving it out of this
 * list is the whole change — `ordered` below renders only what this names.
 */
const LANE_ORDER = ['af_pro', 'af_commissioner', 'af_supreme'] as const

/*
 * 🛑 THE FREE TIER LEADS WITH RUNNING LEAGUES, BECAUSE THAT IS THE RULE: creating,
 * importing and running leagues is free and unlimited (Oct 15 paywall). It used to list
 * only "see your leagues" items, which read as if running one were the paid part.
 */
const FREE_INCLUDES = [
  'Create and import unlimited leagues',
  'Drafts, trades, waivers and live scoring',
  'Commissioner basics: settings, invites and playoffs',
  'Every league you play, in one place',
  `${FREE_CHIMMY_QUESTIONS_PER_DAY} free Chimmy answers each day`,
]

function money(n: number): string {
  // Whole dollars lose the .00 — "$80" reads as a price, "$80.00" as an invoice.
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`
}

/**
 * Same mark as the landing nav. Here it also gets this viewer's founding offer
 * (server-resolved, LaunchOfferContext), so the "50% OFF" sale art can show —
 * only while that offer applies to them and its label says 50%.
 */
function Shield({ founding }: { founding: { label: string | null } | null }) {
  return <BrandShield founding={founding} />
}

/**
 * ⚠ THE COMPLIANCE ANSWER IS VERBATIM FROM THE HANDOFF AND MUST STAY THAT WAY —
 * build rule 5. The WA block and the HI/ID/MT/NV restriction are real
 * geo-restrictions enforced by useGeoRestriction, not filler copy.
 *
 * ⚠ NO TOKEN-ALLOWANCE OR TOKEN-DISCOUNT CLAIM APPEARS HERE. The handoff's trust
 * strip promises "every plan discounts token costs on top: 20% on Pro and
 * Commissioner, 25% on Legacy, 45% on Supreme". Every one of those is 0 in
 * lib/tokens/subscription-policy.ts, and that file notes the zeroes are
 * load-bearing — grantMonthlyCreditsFromInvoice bails on <= 0, so they are what
 * actually stops the Stripe webhook crediting anything. Printing the discounts
 * would advertise a product that was deliberately withdrawn.
 */
/*
 * ⚠ `appleA` IS THE ANSWER INSIDE THE iOS APP. A StoreKit subscription can only be
 * cancelled through Apple, so "Settings → Billing" is wrong there and App Review
 * reads this screen.
 */
const FAQS: { q: string; a: string; appleA?: string }[] = [
  {
    q: 'What stays free?',
    a: "Creating, importing and running your leagues — drafts, trades, waivers, live scoring, standings and the commissioner basics. League creation and imports are unlimited, with no trial clock.",
  },
  {
    q: 'Do you take league dues?',
    a: "No. AllFantasy never holds your league's money. Members pay dues straight to the league — Venmo, Cash App, PayPal, LeagueSafe or FanCred — and the commissioner tracks who has paid in the dues tracker.",
  },
  {
    q: 'Can I cancel?',
    a: 'Any time, from Settings → Billing. Purchases follow the pricing shown at checkout and the applicable refund policy.',
    appleA:
      'Any time. Subscriptions bought in the iPhone app are managed by Apple: tap Manage Subscriptions below, or open iPhone Settings → your name → Subscriptions. Refunds for App Store purchases are handled by Apple.',
  },
  {
    q: 'Is this gambling?',
    a: 'No. 100% season-long fantasy — no sportsbook, no daily fantasy. Not available in WA; paid leagues restricted in HI, ID, MT, NV.',
  },
]

function PlanBenefits({ benefits, moreLabel }: { benefits: readonly string[]; moreLabel: string }) {
  const topBenefits = benefits.slice(0, 3)
  const otherBenefits = benefits.slice(3)
  const renderList = (items: readonly string[]) => (
    <ul className="af-pr-features">
      {items.map(item => <li key={item}><span className="af-pr-tick" aria-hidden>✓</span>{item}</li>)}
    </ul>
  )
  return (
    <>
      {renderList(topBenefits)}
      {otherBenefits.length ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{moreLabel}</summary>
          {renderList(otherBenefits)}
        </details>
      ) : null}
    </>
  )
}

export function PricingV4({ plans, packs, signedIn = false, account = null, comparison }: PricingV4Props) {
  const pm = useMessages(plansScreenMessages)
  const g = useMessages(pricingGuideMessages)
  const { nativeApp, prices: nativePrices, needsUpdate, playApp, error: playError } = useNativeIapPrices()
  // The AF Pro free trial — web only: a store build never asks, and never shows it (App Store 3.1.1 / 3.1.3).
  const trialOffer = useTrialOffer(!nativeApp && !playApp)
  // A sale that covers yearly plans opens the yearly view: its headline deal is there.
  const [interval, setInterval] = useState<Interval>(() => (saleCovers(getHolidaySale(), 'year') ? 'year' : 'month'))
  const [pendingSku, setPendingSku] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const geo = useGeoRestriction()
  const blocked = geo.isPaidBlocked && !geo.loading
  const postPurchase = usePostPurchaseSync({
    successMessage: 'Purchase complete. We refreshed your access.',
  })
  // Countdown + founding-member offer, from app/pricing/layout.tsx. Null outside that layout.
  const launchOffer = useLaunchOffer()
  /*
   * The holiday sale (lib/monetization/holidaySale.ts — Black Friday, then New Year), applied by
   * Stripe checkout. Web only — a store build sells at the store's price, so it shows nothing there.
   */
  const holidaySale = useHolidaySale(launchOffer)
  const saleOn = Boolean(holidaySale) && !nativeApp && !playApp
  // The New Year sale is monthly only: the yearly cards keep their regular price.
  const saleOnCards = saleOn && saleCovers(holidaySale, interval)
  const salePrice = (usd: number) => (holidaySale ? holidaySalePriceUsd(usd, holidaySale.percentOff) : usd)

  /*
   * app/pricing/page.tsx is a server component, so the view event has to live
   * here. Empty deps: one push per mount, not one per interval toggle or
   * checkout attempt. Deliberately NOT once-guarded across mounts — a repeat
   * pricing view is a real signal, and view_pricing is not a conversion.
   *
   * ⚠ THE REF IS NOT BELT-AND-BRACES. next.config.js sets reactStrictMode: true,
   * which double-invokes effects in dev — measured on /pricing before this guard:
   * two view_pricing entries on one load, with two different event_ids. React
   * does not do that in a production build, so this is not a prod double-count,
   * but the guide's verification pass counts occurrences by hand in GTM Preview
   * and a phantom second hit there is a false alarm worth not shipping.
   */
  const viewTracked = useRef(false)
  useEffect(() => {
    if (viewTracked.current) return
    viewTracked.current = true
    track({ event: 'view_pricing' })
  }, [])

  const ordered = useMemo(
    () =>
      LANE_ORDER.map((f) => plans.find((p) => p.planFamily === f)).filter(
        (p): p is PricingPlan => p != null
      ),
    [plans]
  )

  /*
   * 2026-11-14 guide pass: the answer first. A paid viewer is told their plan; anyone else the rule
   * (every league is free) and the cheapest monthly price. All derived from the catalog plans.
   */
  const headline = pricingHeadline(account, ordered)
  const saveRange = yearlySavingsRange(ordered)
  const value = supremeValue(ordered, interval)

  async function startCheckout(sku: string, productType: 'subscription' | 'token_pack') {
    setError(null)
    setPendingSku(sku)
    /*
     * Fired on the click, before resolveCheckoutUrl — this is intent, not
     * outcome, and a checkout that fails to resolve is still a begin_checkout.
     * Not once-guarded: a user comparing two plans genuinely begins checkout
     * twice, and begin_checkout is a funnel step rather than a conversion.
     */
    track({ event: 'begin_checkout', plan: resolvePlanTierFromSku(sku) })
    const result = await resolveCheckoutUrl({ sku, productType, returnPath: '/pricing' })
    if (!result.ok) {
      setError(result.error)
      setPendingSku(null)
      return
    }
    if ('completed' in result) {
      window.location.reload()
      return
    }
    window.location.assign(result.url)
  }

  async function restorePurchases() {
    setError(null)
    try {
      await restoreNativePurchases()
      window.location.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore purchases.')
    }
  }

  return (
    <div className="af-core af-pr" data-redesign="plans">
      {playError && <p role="status">{playError}</p>}
      {needsUpdate && <p role="status">Update the AllFantasy iOS app to make purchases.</p>}
      {/*
        ⚠ THIS PAGE HAD NO NAVIGATION AT ALL. Measured on the live page: zero
        <nav> elements and zero links to "/". A visitor who arrived here could
        not get back to the site, could not sign in, and could not reach Terms
        or Privacy — the only <footer> was the Stripe disclaimer paragraph. The
        handoff draws this 62px header and it is the fix.

        The wordmark is the way home, matching the auth screens.
      */}
      <nav className="af-pr-nav" aria-label="Main">
        <Link href={signedIn ? '/core' : '/'} className="af-pr-brand">
          <Shield founding={launchOffer?.founding ?? null} />
          <span className="af-pr-wordmark">Pricing</span>
        </Link>
        <div className="af-pr-nav-right">
          {/* Same destination as every other "For commissioners" link: what Commissioner OS does. */}
          <Link href="/commissioners" className="af-pr-nav-link">For commissioners</Link>
          {signedIn ? (
            <Link href="/core" className="af-pr-nav-cta">Back to app</Link>
          ) : !signedIn ? (
            <>
              <Link href="/login" className="af-pr-nav-link">Sign in</Link>
              <Link href="/signup" className="af-pr-nav-cta">Start free</Link>
            </>
          ) : null}
        </div>

        {/*
          Phones (≤780px): the landing page's header pattern — Sign in and Start free side by
          side, the other links behind a menu. The desktop row above wrapped onto three lines
          here and pushed "Start free" down onto the header's border. `details` keeps the menu
          working in the server-rendered page and without JavaScript.
        */}
        <div className="af-pr-mobile-actions">
          {signedIn ? (
            <Link href="/core" className="af-btn af-pr-mobile-primary" data-testid="pricing-mobile-primary">
              Back to app
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="af-btn af-btn--ghost af-pr-mobile-signin"
                data-testid="pricing-mobile-sign-in"
              >
                Sign in
              </Link>
              <Link href="/signup" className="af-btn af-pr-mobile-primary" data-testid="pricing-mobile-primary">
                Start free
              </Link>
            </>
          )}
          <details className="af-pr-mobile-menu">
            <summary aria-label="Open navigation menu">
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
                <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="af-pr-mobile-panel">
              <Link href={signedIn ? '/core' : '/'}>{signedIn ? 'Your leagues' : 'Home'}</Link>
              <Link href="/commissioners">For commissioners</Link>
              <Link href="/demo">Try the demo</Link>
            </div>
          </details>
        </div>
      </nav>

      {/*
        Answers to questions the visitor arrived with, above the pitch. Both render
        nothing in the ordinary case.
      */}
      <div className="af-pr-alerts">
        <CheckoutOutcomePanel phase={postPurchase.state.phase} onRetry={postPurchase.retrySync} />
        <LockedFeatureBanner />
      </div>

      <header className="af-pr-hero">
        <span className="af-pr-eyebrow">Pricing</span>
        <h1 className="af-pr-title af-prg-title" data-testid="pricing-headline">
          {headline.kind === 'plan'
            ? g.headPlan(headline.planName)
            : headline.fromMonthly != null && !nativeApp
              ? g.headFree(money(saleOn ? salePrice(headline.fromMonthly) : headline.fromMonthly))
              : g.headFreeNoPrice}
        </h1>
        <p className="af-pr-sub" data-testid="pricing-intro">
          {headline.kind === 'plan' ? (headline.supreme ? g.introSupreme : g.introPlan) : g.introFree}
        </p>

        <div className="af-pr-toggle-row">
          <div className="af-pr-toggle" role="group" aria-label="Billing interval">
            <button
              type="button"
              className="af-pr-toggle-btn"
              data-on={interval === 'month'}
              onClick={() => setInterval('month')}
            >
              Monthly
            </button>
            <button
              type="button"
              className="af-pr-toggle-btn"
              data-on={interval === 'year'}
              onClick={() => setInterval('year')}
            >
              Yearly
            </button>
          </div>
          {/*
            ⚠ COMPUTED FROM THE CATALOG, NOT WRITTEN DOWN. The handoff specifies
            "yearly = 2 months free". That was true of the old prices and is not of
            these. Deriving it means the chip cannot outlive the prices it describes.
          */}
          {!nativeApp && saveRange ? (
            <span className="af-pr-savechip" data-testid="pricing-save-chip">
              {g.saveRange(saveRange.min, saveRange.max)}
            </span>
          ) : null}
        </div>
      </header>

      {account ? (
        <AccountBanner
          account={account}
          nativeApp={nativeApp}
          onManageNative={() => void manageNativeSubscriptions().catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to open subscription settings.'))}
        />
      ) : null}
      {/* Only when something was spent: an empty "no tokens spent" box answers a question nobody asked. */}
      {account?.weeklySpend?.some((w) => w.spent > 0) ? <TokenSpendChart weeks={account.weeklySpend} /> : null}

      {blocked ? (
        <p className="af-pr-blocked">
          Paid plans are not available in your state. Everything free stays available.
        </p>
      ) : null}
      {error ? <p className="af-pr-error">{error}</p> : null}

      {/*
        Directly above the plans: how long everything stays free, and — for a founding member or
        a visitor who can still become one — that the founding discount is applied at checkout.
        Renders nothing after launch for anyone without a founding offer.
      */}
      {/* A sale's banner replaces this strip, except for a founding member whose own discount beats it. */}
      {saleOn ? <HolidaySaleStrip surface="pricing" /> : <LaunchOfferStrip offer={launchOffer} surface="pricing" />}

      <div className="af-pr-grid">
        {/* ── Free ─────────────────────────────────────────────── */}
        <section className="af-pr-card" data-yours={pricingCardStatus('free', account) === 'yours' || undefined}>
          <div className="af-pr-kicker-row">
            <span className="af-pr-kicker">{pm.kickerFree}</span>
            <CardStatus status={pricingCardStatus('free', account)} supremeName="AF Supreme" />
          </div>
          <h2 className="af-pr-name">Free</h2>
          <p className="af-pr-desc">Create, import and run every league. No card, no trial clock.</p>
          <div className="af-pr-price">
            <span className="af-pr-amount">$0</span>
          </div>
          <p className="af-pr-per">free forever</p>
          {signedIn ? (
            <Link href="/core" className="af-pr-cta af-pr-cta--ghost">Go to my leagues</Link>
          ) : !signedIn ? (
            <Link href="/signup" className="af-pr-cta af-pr-cta--ghost">Create an account</Link>
          ) : null}
          <hr className="af-pr-rule" />
          <PlanBenefits benefits={FREE_INCLUDES} moreLabel={g.allBenefits} />
        </section>

        {/* ── Paid lanes ───────────────────────────────────────── */}
        {ordered.map((plan) => {
          const sku = interval === 'month' ? plan.monthlySku : plan.yearlySku
          const price = interval === 'month' ? plan.monthlyPrice : plan.yearlyPrice
          const best = plan.planFamily === 'af_supreme'
          // Supreme's "cheaper than both" bullet is said once, with numbers, as the card's description.
          const includes = (PLAN_FAMILY_INCLUDES[plan.planFamily as PlanFamilyKey] ?? []).filter(
            (f) => !(best && value && f === SUPREME_VALUE_BULLET)
          )
          const description =
            best && value && !nativeApp
              ? (interval === 'month' ? g.supremeMonth : g.supremeYear)(money(value.supreme), money(value.separately))
              : plan.description
          const status = pricingCardStatus(plan.planFamily, account)
          /*
           * The exact plan + interval the viewer already pays for (any store). It used to keep its
           * "Choose AF Pro" button — so right after an App Store purchase the page reloaded looking as if
           * nothing had happened. It now says so. The SAME plan on the other interval is still a real
           * purchase (monthly → yearly), so that card keeps a button, worded as the switch it is.
           */
          const currentSku = Boolean(sku && account?.heldSkus?.includes(sku))
          const switchInterval = status === 'yours' && !currentSku
          const kickerKey = KICKER_KEY[plan.planFamily as keyof typeof KICKER_KEY]
          const supremeName = ordered.find((p) => p.planFamily === 'af_supreme')?.name ?? 'AF Supreme'

          return (
            <section key={plan.planFamily} className="af-pr-card" data-best={best} data-yours={status === 'yours' || undefined}>
              {best && !value ? <span className="af-pr-tab">Best value</span> : null}
              <div className="af-pr-kicker-row">
                {kickerKey ? <span className="af-pr-kicker">{pm[kickerKey]}</span> : <span />}
                <CardStatus status={status} supremeName={supremeName} />
              </div>
              {/* Named per interval so the card matches the App Store product it sells. */}
              <h2 className="af-pr-name">{plan.name} {interval === 'month' ? 'Monthly' : 'Yearly'}</h2>
              <p className="af-pr-desc" data-testid={best ? 'pricing-supreme-value' : undefined}>{description}</p>

              <div className="af-pr-price">
                {price == null ? (
                  <span className="af-pr-amount af-pr-amount--none">—</span>
                ) : (
                  <span className="af-pr-amount" data-testid={saleOnCards && sku ? `pricing-sale-price-${sku}` : undefined}>
                    {nativeApp ? (sku ? nativePrices[sku] ?? 'Loading store price…' : '—') : money(saleOnCards ? salePrice(price) : price)}
                    {saleOnCards ? <s className="af-hs-was" aria-label={`was ${money(price)}`}>{money(price)}</s> : null}
                  </span>
                )}
              </div>
              <p className="af-pr-per">
                {price == null
                  ? `not sold ${interval === 'month' ? 'monthly' : 'yearly'}`
                  : interval === 'month'
                    ? 'per month'
                    : 'per year'}
              </p>

              {/*
                On the yearly view, show what it works out to per month and what
                that saves. Both are computed; neither is a rounded month count,
                because .99 pricing makes "2 months free" a fudge in one direction
                or the other.
              */}
              {saleOnCards && holidaySale && price != null ? (
                <p className="af-hs-note">
                  {interval === 'year'
                    ? `${holidaySaleHeadline(holidaySale)}, then ${money(price)}/yr`
                    : `${money(salePrice(price))}/mo for ${holidaySale.monthlyMonths} months, then ${money(price)}`}
                </p>
              ) : !nativeApp && interval === 'year' && plan.savings ? (
                <p className="af-pr-save">
                  {money(plan.savings.effectiveMonthly)}/mo · save {money(plan.savings.savedUsd)} (
                  {plan.savings.savedPct}%)
                </p>
              ) : (
                <p className="af-pr-save af-pr-save--empty" aria-hidden />
              )}

              {/*
                ⚠ THE data-testid IS A CONTRACT, NOT DECORATION. The monetization
                e2e suite drives every purchase path through
                `pricing-subscription-cta-{sku}` and `pricing-token-cta-{sku}` —
                the ids the previous /pricing surface
                (components/monetization/MonetizationPurchaseSurface.tsx) emitted.
                This screen replaced that surface and kept the behaviour but not
                the ids, so 18 checkout tests started failing on "element(s) not
                found" and the purchase flow lost its coverage silently. The
                shards were already red for other reasons, so nothing surfaced it.
              */}
              {/*
                A plan already inside the viewer's AF Supreme is not for sale to them: buying it would
                pay twice for the same tools. Their OWN card keeps its button — on the yearly view it is
                a real purchase (monthly to yearly), which is why CardStatus is only a marker.
              */}
              {status === 'included' ? (
                <p className="af-pr-cta af-prg-included" data-testid={`pricing-included-${plan.planFamily}`}>
                  {g.inYourPlan}
                </p>
              ) : currentSku ? (
                <p className="af-pr-cta af-prg-included" data-testid={`pricing-current-${sku}`}>
                  ✓ Current plan
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    className="af-pr-cta"
                    data-testid={sku ? `pricing-subscription-cta-${sku}` : undefined}
                    disabled={!sku || blocked || pendingSku === sku || (nativeApp && !nativePrices[sku])}
                    onClick={() => sku && startCheckout(sku, 'subscription')}
                  >
                    {pendingSku === sku
                      ? 'Opening checkout…'
                      : !nativeApp && trialOffer.eligible === true && trialAppliesTo(trialOffer, sku)
                        ? g.trialCta(trialOffer.days)
                        : switchInterval
                          ? `Switch to ${interval === 'month' ? 'monthly' : 'yearly'}`
                          : `Choose ${plan.name}`}
                  </button>
                  {/* The trial's terms, said before the click. Web only; marked for the iOS hide rule too. */}
                  {!nativeApp && price != null && trialAppliesTo(trialOffer, sku) ? (
                    <p className="af-pr-trial" data-testid={`pricing-trial-${sku}`} data-ios-purchase>
                      {trialOffer.eligible === true
                        ? g.trialTerms(trialOffer.days, money(saleOnCards ? salePrice(price) : price), g.trialPer(interval))
                        : g.trialNewMembers(trialOffer.days)}
                    </p>
                  ) : null}
                </>
              )}

              <hr className="af-pr-rule" />
              <PlanBenefits benefits={includes} moreLabel={g.allBenefits} />
            </section>
          )
        })}
      </div>

      {comparison?.length ? (
        <ComparisonTable
          groups={comparison}
          columns={[
            { tier: 'free' as ComparisonTier, name: 'Free' },
            ...ordered.map((p) => ({ tier: p.planFamily as ComparisonTier, name: p.name })),
          ]}
        />
      ) : null}

      {/*
        2026-11-14 guide pass: the separate "Yearly, if you'd rather pay once" box is gone. The toggle
        above already shows every yearly price, per-month figure and saving on the cards themselves, so
        the box was the same three prices a second time.
      */}
      <div className="af-pr-row af-prg-row">
      {/* ── Tokens ─────────────────────────────────────────────── */}
      <details className="af-pr-tokens" id="tokens">
        <summary className="af-pr-faq-q">{pm.tokenPackDisclosure}</summary>
        <p className="af-pr-sub af-pr-sub--tight">{g.tokensSub}</p>
        <div className="af-pr-packs">
          {packs.map((pack) => (
            <div key={pack.sku} className="af-pr-pack">
              <span className="af-pr-pack-tokens">
                {pack.tokenAmount != null ? pack.tokenAmount.toLocaleString(getAppIntlLocale()) : '—'}
              </span>
              <span className="af-pr-pack-label">tokens</span>
              <span className="af-pr-pack-price">{nativeApp ? (nativePrices[pack.sku] ?? 'Loading store price…') : money(pack.amountUsd)}</span>
              <button
                type="button"
                className="af-pr-cta af-pr-cta--small"
                data-testid={`pricing-token-cta-${pack.sku}`}
                disabled={blocked || pendingSku === pack.sku || (nativeApp && !nativePrices[pack.sku])}
                onClick={() => startCheckout(pack.sku, 'token_pack')}
              >
                {pendingSku === pack.sku ? 'Opening…' : 'Buy'}
              </button>
            </div>
          ))}
        </div>
      </details>
      </div>

      {/* ── FAQ ────────────────────────────────────────────────── */}
      <section className="af-pr-faq" aria-labelledby="af-pr-faq-h">
        <h2 className="af-pr-h2" id="af-pr-faq-h">
          {pm.planQuestionsDisclosure}
        </h2>
        <div className="af-pr-faq-grid">
          {FAQS.map((f) => (
            <details key={f.q} className="af-pr-faq-item">
              <summary className="af-pr-faq-q">{f.q}</summary>
              <p className="af-pr-faq-a">{playApp && f.appleA ? "Google Play manages Android subscriptions, renewals and refund requests. Use Manage Subscriptions below to cancel future renewals; access continues until your paid period ends. Token packs are credited once and do not refill on restore." : nativeApp && f.appleA ? f.appleA : f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/*
        Trust strip + closing CTA, as drawn — minus the token-discount sentence,
        which describes percentages that are all 0. What is left is true and is
        the part a hesitating buyer actually needs.
      */}
      <footer className="af-pr-foot">
        {nativeApp && <button type="button" onClick={restorePurchases} className="af-pr-foot-cta">Restore Purchases</button>}
        {nativeApp && <button type="button" onClick={() => void manageNativeSubscriptions().catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to open subscription settings.'))} className="af-pr-foot-cta">Manage Subscriptions</button>}
        {!nativeApp && <p>
          Checkout is handled by Stripe — we never see your card details. League dues are paid
          straight to your league, never to AllFantasy, and are separate from your subscription.
        </p>}
        {/* A signed-in viewer has Back to app in the header already; a visitor ends on the next step. */}
        {!signedIn ? <Link href="/signup" className="af-pr-foot-cta">Start free</Link> : null}
      </footer>
    </div>
  )
}

