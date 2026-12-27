"use client"

import { readerLocale } from "@/lib/i18n/appLocale"
import { getIntlLocale } from "@/lib/i18n/constants"
import { useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowUpRight, BadgeCheck, Check, CreditCard, Gift, Smartphone } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { useSettledEntitlements } from "@/hooks/useSettledEntitlements"
import { TokenBalanceWidget } from "@/components/tokens/TokenBalanceWidget"
import { isTrustedWebActivity } from "@/lib/platform/isTrustedWebActivity"
import { manageNativeSubscriptions } from "@/lib/monetization/native-iap-client"
import { isAppleApp } from "@/lib/monetization/apple-iap-client"
import { PLAN_FAMILY_INCLUDES, PLAN_FAMILY_SHORT_TAGLINE, type PlanFamilyKey } from "@/lib/monetization/planIncludes"
import { planDisplayNameForSku } from "@/lib/monetization/planPresentation"
import type { BillingLine } from "@/lib/subscription/billingSummary"
import { summarizePlans } from "../planSummary"
import { billingScreenMessages } from "./settingsScreensMessages"

/** The plans the pricing page sells, in its order — what the free plan's "what a plan adds" lists. */
const SOLD_FAMILIES: PlanFamilyKey[] = ["af_pro", "af_commissioner", "af_supreme"]

function isPlanFamily(value: string | null): value is PlanFamilyKey {
  return value != null && Object.prototype.hasOwnProperty.call(PLAN_FAMILY_INCLUDES, value)
}

type Pill = { text: string; tone?: "ok" | "warn" | "danger" | "accent" }

/**
 * Settings › Billing: the plan, how each subscription is billed, what it includes, and tokens.
 *
 * ⚠ TWO SOURCES, ON PURPOSE. `ents.snapshot` (plans, status) is what unlocks features — one merged
 * answer for gating. `ents.billing` is each subscription as it is. The tab used to draw everything
 * from the snapshot, and the snapshot cannot describe an account: it drops a plan whose payment
 * failed, so that subscriber read "AF Free" beside a "past due" chip with no button to fix the card.
 *
 * ⚠ "RENEWS" ONLY WHEN THE STORE SAID SO (`line.renews === true`), and "won't renew" likewise. Until it
 * has told us, the tab says when the paid period ends, which is true either way.
 */
export function BillingSettingsSection() {
  const { t, language } = useLanguage()
  const m = useMessages(billingScreenMessages)
  // Settled: a refresh on window focus must not blank this tab or flip "Unable to verify" to "Free".
  const ents = useSettledEntitlements()
  // Set by /api/subscription/billing-portal when it could not open a portal session.
  const billingParam = useSearchParams()?.get("billing")
  const portalError = billingParam === "portal_error"
  const noBillingAccount = billingParam === "no_billing_account"
  /*
   * Inside the iOS app, "Manage billing" opens Apple's own subscription sheet (StoreKit, through the
   * same bridge /pricing's "Manage Subscriptions" uses) — a subscription bought in the app can only
   * be changed or cancelled there, and the app does not hand Stripe pages to Apple's reviewers.
   * Read after mount: the bridge exists only in the client, so the server render is the web button.
   */
  const [appleApp, setAppleApp] = useState(false)
  const [appleManageError, setAppleManageError] = useState<string | null>(null)
  useEffect(() => {
    setAppleApp(isAppleApp() || isTrustedWebActivity())
  }, [])

  if (ents.loading) {
    return (
      <div className="nsx-screen" aria-busy="true" data-testid="settings-billing-loading">
        <div className="h-7 w-40 animate-pulse rounded-lg bg-white/[0.06]" />
        <div className="h-44 animate-pulse rounded-2xl bg-white/[0.05]" />
        <div className="h-28 animate-pulse rounded-2xl bg-white/[0.04]" />
      </div>
    )
  }

  const snap = ents.snapshot
  const hasAnySub = ents.hasAnyPaid
  const status = snap?.status ?? "none"
  /** null (or absent) = the server could not read the rows: unknown, never "no subscriptions". */
  const billing = ents.billing ?? null
  const lines: BillingLine[] = billing?.lines ?? []
  const liveLines = lines.filter((line) => line.state !== "past_due")
  const pastDueLines = lines.filter((line) => line.state === "past_due")

  const formatDate = (iso: string | null | undefined): string | null => {
    if (!iso) return null
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return null
    try {
      return date.toLocaleDateString(getIntlLocale(language), { year: "numeric", month: "short", day: "numeric" })
    } catch {
      return date.toLocaleDateString(readerLocale())
    }
  }
  const lineName = (line: BillingLine): string => planDisplayNameForSku(line.planFamily) ?? t("settings.billing.currentPlan")

  // The plan names, worked out in the one place the sidebar, hub and Account tab also read.
  const { liveNames, liveFamilies, pastDueNames } = summarizePlans(ents)

  const paymentIssue = status === "grace" || status === "past_due" || pastDueLines.length > 0
  /** Someone with a subscription to look after — live, or failed and still fixable. */
  const subscriber = hasAnySub || pastDueLines.length > 0 || status === "past_due"
  const unverified = Boolean(ents.error) && !subscriber

  const pill: Pill = unverified
    ? { text: m.pillUnknown }
    : ents.isAdminBypassAccount
      ? { text: m.pillAdmin, tone: "accent" }
      : status === "grace"
        ? { text: m.pillGrace, tone: "warn" }
        : hasAnySub
          ? { text: m.pillActive, tone: "ok" }
          : paymentIssue
            ? { text: m.pillPastDue, tone: "danger" }
            : status === "expired"
              ? { text: m.pillEnded }
              : { text: m.pillFree }

  // A live plan no subscription row accounts for was granted — it has no store and no bill.
  const supremeLine = liveLines.some((line) => line.planFamily === "af_supreme")
  const accountedFor = new Set(liveLines.map(lineName))
  const grantedNames = billing && !supremeLine ? liveNames.filter((name) => !accountedFor.has(name)) : []

  const storeText = (line: BillingLine): string | null =>
    line.store === "stripe"
      ? m.storeStripe
      : line.store === "apple"
        ? m.storeApple
        : line.store === "google_play"
          ? m.storeGooglePlay
          : line.store === "reward"
            ? m.storeReward
            : null

  const lineStatus = (line: BillingLine): { text: string; tone?: "warn" | "danger" } | null => {
    if (line.state === "past_due") return { text: m.pastDueLine, tone: "danger" }
    if (line.state === "grace") {
      const until = formatDate(line.graceEnd)
      return { text: until ? m.graceLine(until) : m.graceLineNoDate, tone: "warn" }
    }
    const end = formatDate(line.periodEnd)
    if (!end) return null
    return { text: line.renews === true ? m.renewsOn(end) : line.renews === false ? m.endsNoRenew(end) : m.periodEnds(end) }
  }

  const periodEnd = formatDate(snap?.currentPeriodEnd)
  const periodEndInFuture = Boolean(snap?.currentPeriodEnd) && new Date(snap!.currentPeriodEnd!).getTime() > Date.now()
  const graceEnd = formatDate(snap?.gracePeriodEnd)

  // Where "Manage" can actually go. Unknown rows (a failed read, an older API) keep the old rule.
  const storeOnly = liveLines.length > 0 && liveLines.every((line) => line.store === "apple" || line.store === "google_play")
  const canManage = billing
    ? billing.hasStripeCustomer || lines.some((line) => line.store === "apple" || line.store === "google_play")
    : subscriber
  const showManage = subscriber && canManage && !ents.isAdminBypassAccount
  const manageLabel = paymentIssue ? m.updatePayment : t("settings.billing.manageBilling")
  const manageHint = !showManage
    ? hasAnySub && !ents.isAdminBypassAccount
      ? m.noBillingAccount
      : null
    : appleApp
      ? null
      : storeOnly
        ? liveLines.some((line) => line.store === "apple")
          ? m.storeHintApple
          : m.storeHintGooglePlay
        : m.portalHint

  return (
    <section className="nsx-screen" data-testid="settings-billing-section">
      <div>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>
          {t("settings.nav.billing")}
        </h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {m.subtitle}
        </p>
      </div>

      {portalError && (
        <p className="nsx-msg" data-tone="error" role="alert" data-testid="settings-billing-portal-error">
          {t("settings.billing.portalError")}
        </p>
      )}

      {noBillingAccount && (
        <p className="nsx-msg" data-tone="warn" role="status" data-testid="settings-billing-no-account">
          {hasAnySub ? m.noBillingAccount : m.noBillingAccountFree}
        </p>
      )}

      {ents.error && (
        <div className="nsx-panel nsx-stack" data-tone="warn" role="alert" data-testid="settings-billing-error">
          <p className="nsx-msg" data-tone="warn">
            {m.verifyFailed}
          </p>
          <div className="nsx-actions">
            <button type="button" className="ns-btn-ghost" onClick={() => void ents.refresh()} data-testid="settings-billing-retry">
              {m.retry}
            </button>
          </div>
        </div>
      )}

      <div className="nsx-panel nsx-stack" data-tone={paymentIssue ? "warn" : hasAnySub ? "accent" : undefined} data-testid="settings-billing-plan">
        <div className="nsx-plan-head">
          <div className="nsx-plan-copy">
            <p className="nsx-eyebrow">{t("settings.billing.currentPlan")}</p>
            {unverified ? (
              /*
               * ⚠ A FAILED LOOKUP IS NOT A FREE PLAN. The hook keeps its booleans at their last-known
               * value (false on a first-load failure), so this read "AF Free" to a paying subscriber
               * whenever entitlements failed to load — while Account and the hub said "Unable to
               * verify". Same words as those two.
               */
              <p className="nsx-plan-name" data-testid="settings-billing-unverified">
                {t("settings.billing.unableToVerify")}
              </p>
            ) : liveNames.length > 0 ? (
              <p className="nsx-plan-name" data-tone={ents.hasSupreme ? "plan" : undefined} data-testid="settings-billing-plan-name">
                {liveNames.join(" + ")}
              </p>
            ) : pastDueNames.length > 0 ? (
              <p className="nsx-plan-name" data-testid="settings-billing-plan-name">
                {pastDueNames.join(" + ")}
              </p>
            ) : (
              <p className="nsx-plan-name" data-testid="settings-billing-plan-name">
                {t("settings.billing.afFree")}
              </p>
            )}
            {liveFamilies.length === 1 ? (
              <p className="nsx-plan-tagline">{PLAN_FAMILY_SHORT_TAGLINE[liveFamilies[0]!]}</p>
            ) : !subscriber && !unverified ? (
              <p className="nsx-plan-tagline">
                {m.freeBlurb}
                {status === "expired" && periodEnd && !periodEndInFuture ? ` ${m.previousEnded(periodEnd)}` : ""}
              </p>
            ) : null}
          </div>
          <span className="nsx-pill" data-tone={pill.tone} data-testid="settings-billing-status">
            {pill.text}
          </span>
        </div>

        {(lines.length > 0 || grantedNames.length > 0) && (
          <ul className="nsx-rows" data-testid="settings-billing-lines">
            {lines.map((line, index) => {
              const state = lineStatus(line)
              const store = storeText(line)
              const Icon = line.store === "stripe" ? CreditCard : line.store === "reward" ? Gift : line.store === "other" ? BadgeCheck : Smartphone
              return (
                <li key={`${line.sku ?? line.planFamily ?? "line"}-${index}`} className="nsx-row" data-state={line.state}>
                  <span className="nsx-row-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <div className="nsx-row-copy">
                    <p className="nsx-row-title">
                      {lineName(line)}
                      {line.interval ? ` · ${line.interval === "year" ? m.intervalYearly : m.intervalMonthly}` : ""}
                    </p>
                    {store ? <p className="nsx-row-sub">{store}</p> : null}
                  </div>
                  {state ? (
                    <p className="nsx-row-note" data-tone={state.tone}>
                      {state.text}
                    </p>
                  ) : null}
                </li>
              )
            })}
            {grantedNames.map((name) => (
              <li key={`granted-${name}`} className="nsx-row" data-state="active">
                <span className="nsx-row-icon" aria-hidden="true">
                  <BadgeCheck />
                </span>
                <div className="nsx-row-copy">
                  <p className="nsx-row-title">{name}</p>
                  <p className="nsx-row-sub">{m.includedWithAccount}</p>
                </div>
                {liveLines.length === 0 && periodEnd && periodEndInFuture ? (
                  <p className="nsx-row-note">{m.accessThrough(periodEnd)}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {/* No rows to draw (an older answer, or the read failed): the one date the snapshot has. */}
        {!billing && hasAnySub && status !== "grace" && periodEnd && periodEndInFuture && (
          <p className="nsx-hint" data-testid="settings-billing-period">
            {m.periodEnds(periodEnd)}
          </p>
        )}

        {status === "grace" && (
          <p className="nsx-alert" data-tone="warn" role="status" data-testid="settings-billing-grace">
            <AlertTriangle aria-hidden="true" />
            <span>{graceEnd ? m.graceAlert(graceEnd) : m.graceAlertNoDate}</span>
          </p>
        )}

        {status !== "grace" && (pastDueLines.length > 0 || status === "past_due") && (
          <p className="nsx-alert" data-tone="danger" role="alert" data-testid="settings-billing-past-due">
            <AlertTriangle aria-hidden="true" />
            <span>{pastDueNames.length > 0 ? m.pastDueAlert(pastDueNames.join(" + ")) : m.pastDueAlertNoPlan}</span>
          </p>
        )}

        {ents.isAdminBypassAccount && (
          <p className="nsx-hint" data-testid="settings-billing-bypass-notice">
            {t("settings.billing.bypassNotice")}
          </p>
        )}

        {appleManageError && (
          <p className="nsx-msg" data-tone="error" role="alert" data-testid="settings-billing-apple-error">
            {appleManageError}
          </p>
        )}

        <div className="nsx-actions">
          {showManage && !ents.isAdminBypassAccount && appleApp ? (
            <button
              type="button"
              onClick={() => {
                setAppleManageError(null)
                void manageNativeSubscriptions().catch(() =>
                  setAppleManageError(isTrustedWebActivity() ? m.playManageFallback : t("settings.billing.appleManageError")),
                )
              }}
              className={paymentIssue ? "ns-btn-primary" : "ns-btn-ghost"}
              data-testid="settings-billing-manage-apple"
            >
              {paymentIssue ? m.updatePayment : t("settings.billing.manageInAppStore")}
            </button>
          ) : showManage && !ents.isAdminBypassAccount ? (
            <a
              href="/api/subscription/billing-portal"
              className={paymentIssue ? "ns-btn-primary" : "ns-btn-ghost"}
              data-testid="settings-billing-manage"
            >
              {manageLabel}
              <ArrowUpRight aria-hidden="true" />
            </a>
          ) : null}
          <Link href="/pricing" className={paymentIssue ? "ns-btn-ghost" : "ns-btn-primary"} data-testid="settings-billing-pricing">
            {hasAnySub ? t("settings.billing.changePlan") : t("settings.billing.viewPlans")}
          </Link>
        </div>
        {manageHint ? (
          <p className="nsx-hint" data-testid="settings-billing-manage-hint">
            {manageHint}
          </p>
        ) : null}
      </div>

      {liveFamilies.length > 0 ? (
        <div className="nsx-panel nsx-stack" data-testid="settings-billing-includes">
          <div className="nsx-panel-copy">
            <h3 className="nsx-panel-title">{m.includesTitle}</h3>
          </div>
          {liveFamilies.map((family) => (
            <div key={family} className="nsx-includes">
              {liveFamilies.length > 1 ? <p className="nsx-eyebrow">{planDisplayNameForSku(family)}</p> : null}
              <ul className="nsx-checklist">
                {PLAN_FAMILY_INCLUDES[family].map((item) => (
                  <li key={item}>
                    <Check aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : !subscriber && !unverified ? (
        /* Selling copy: hidden in an iOS build that sells nothing (3.1.1), like the links beside it. */
        <div className="nsx-panel nsx-stack" data-ios-purchase="" data-testid="settings-billing-adds">
          <div className="nsx-panel-copy">
            <h3 className="nsx-panel-title">{m.addsTitle}</h3>
          </div>
          <ul className="nsx-rows">
            {SOLD_FAMILIES.filter(isPlanFamily).map((family) => (
              <li key={family} className="nsx-row">
                <div className="nsx-row-copy">
                  <p className="nsx-row-title">{planDisplayNameForSku(family)}</p>
                  <p className="nsx-row-sub">{PLAN_FAMILY_SHORT_TAGLINE[family]}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="nsx-actions">
            <Link href="/pricing" className="nsx-link" data-testid="settings-billing-compare">
              {m.comparePlans}
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {/* Chimmy token balance. The /tokens links are hidden by href in an iOS build that sells nothing. */}
      <div data-testid="settings-billing-tokens">
        <TokenBalanceWidget
          variant="panel"
          footer={
            <>
              <Link href="/tokens" className="ns-btn-ghost" data-ios-purchase="" data-testid="settings-billing-token-center">
                {m.tokensBuy}
              </Link>
              <Link href="/tokens" className="nsx-link" data-testid="settings-billing-token-history-link">
                {t("settings.billing.viewHistory")}
              </Link>
            </>
          }
        />
      </div>
    </section>
  )
}
