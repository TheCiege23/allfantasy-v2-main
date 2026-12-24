"use client"

import { useCallback, useState, useEffect, useRef } from "react"
import Link from "next/link"
import { BadgeCheck, Copy, Check, Users, UserPlus, Gift, Loader2 } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { claimErrorText, referralSectionMessages } from "./referralSectionMessages"
import { ReferralShareBar } from "@/components/referral/ReferralShareBar"
import { ProWeekOfferCard } from "@/components/referral/ProWeekOfferCard"
import { copyText, selectField } from "@/lib/clipboard/copyText"

/*
 * `claimableRewards` is optional only for an older API response that lacked it. The "pending" tile is
 * pending + claimable: a reward waiting on the user to claim it is exactly what that tile should
 * count, and before 2026-10-02 it counted only `pending` — two claimable rewards read as 0, and a
 * redeem then decremented a number that had never included the reward.
 */
type Stats = { clicks: number; signups: number; pendingRewards: number; claimableRewards?: number; redeemedRewards: number }

const unclaimedCount = (s: Stats) => s.pendingRewards + (s.claimableRewards ?? 0)
type Reward = {
  id: string
  type: string
  label: string
  status: string
  grantedAt: string
  redeemedAt: string | null
  claimLabel?: string
  helperText?: string | null
}

export function ReferralSection() {
  const { t } = useLanguage()
  const m = useMessages(referralSectionMessages)
  const [code, setCode] = useState<string | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [rewards, setRewards] = useState<Reward[]>([])
  const [loading, setLoading] = useState(true)
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [redeemingId, setRedeemingId] = useState<string | null>(null)
  const [redeemError, setRedeemError] = useState<string | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  const codeInputRef = useRef<HTMLInputElement>(null)
  const linkInputRef = useRef<HTMLInputElement>(null)

  // Set true on mount (not only at init) so a StrictMode remount does not leave it false.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /*
   * Each read stands on its own: a dropped connection on one used to reject all three, unhandled, and
   * the only way back was to reload the page.
   */
  const load = useCallback(async () => {
    setLoading(true)
    const read = (url: string) =>
      fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
    const [linkData, statsData, rewardsData] = await Promise.all([
      read("/api/referral/link"),
      read("/api/referral/stats"),
      read("/api/referral/rewards"),
    ])
    if (!mounted.current) return
    if (linkData?.code) setCode(linkData.code)
    if (linkData?.link) setLink(linkData.link)
    if (statsData?.stats) setStats(statsData.stats)
    if (Array.isArray(rewardsData?.rewards)) setRewards(rewardsData.rewards)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /*
   * lib/clipboard/copyText tries the async clipboard API, then the legacy copy command, which still
   * works in the in-app browsers and older iOS Safari that refuse the first. Only when BOTH fail is
   * the text selected in its field (iOS needs the explicit range selectField sets) with a message —
   * the old `.then()` had no rejection path and the button simply did nothing.
   */
  const copyFromField = async (text: string, input: HTMLInputElement | null): Promise<boolean> => {
    setCopyError(null)
    if (await copyText(text)) return true
    selectField(input)
    setCopyError(m.copyFailed)
    return false
  }

  const copyLink = async () => {
    if (!link) return
    if (await copyFromField(link, linkInputRef.current)) {
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2000)
    }
  }

  const copyCode = async () => {
    if (!code) return
    if (await copyFromField(code, codeInputRef.current)) {
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 2000)
    }
  }

  const redeem = async (rewardId: string) => {
    setRedeemingId(rewardId)
    setRedeemError(null)
    try {
      const res = await fetch("/api/referral/rewards/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rewardId }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      // A refused redeem used to vanish: the route's 400 message was read and dropped.
      if (!res.ok || !data.ok) {
        setRedeemError(claimErrorText(m, data.error))
      }
      if (res.ok && data.ok) {
        setRewards((prev) =>
          prev.map((r) => (r.id === rewardId ? { ...r, status: "redeemed" as const, redeemedAt: new Date().toISOString() } : r))
        )
        setStats((prev) =>
          prev
            ? {
                ...prev,
                // The redeemed reward was CLAIMABLE (only those have a claim button).
                claimableRewards: Math.max(0, (prev.claimableRewards ?? 0) - 1),
                redeemedRewards: prev.redeemedRewards + 1,
              }
            : null
        )
      }
    } catch {
      setRedeemError(m.claimOffline)
    } finally {
      setRedeemingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin" style={{ color: "var(--muted)" }} />
      </div>
    )
  }

  const statusOf = (status: string): { label: string; tone?: "ok" | "accent" | "warn" } => {
    // expired and blocked are real statuses (ReferralRewardStatus); both read "Pending" before 2026-10-02.
    if (status === "redeemed") return { label: t("settings.referral.statusClaimed"), tone: "ok" }
    if (status === "claimable") return { label: t("settings.referral.statusReady"), tone: "accent" }
    if (status === "expired") return { label: t("settings.referral.statusExpired") }
    if (status === "blocked") return { label: t("settings.referral.statusBlocked"), tone: "warn" }
    return { label: t("settings.referral.statusPending") }
  }

  const statTiles = stats
    ? [
        { id: "clicks", icon: Users, label: t("settings.referral.statClicks"), value: stats.clicks },
        { id: "signups", icon: UserPlus, label: t("settings.referral.statSignups"), value: stats.signups },
        { id: "pending-rewards", icon: Gift, label: t("settings.referral.statPendingRewards"), value: unclaimedCount(stats) },
        { id: "redeemed-rewards", icon: BadgeCheck, label: t("settings.referral.statRedeemed"), value: stats.redeemedRewards },
      ]
    : []

  return (
    <div className="nsx-screen">
      <header>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>
          {t("settings.referral.title")}
        </h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {t("settings.referral.subtitle")}
        </p>
      </header>

      {(code || link) && (
        <section className="nsx-panel nsx-stack" data-tone="accent">
          {link ? (
            <div>
              <label htmlFor="referral-link-input" className="nsx-eyebrow">{t("settings.referral.yourLink")}</label>
              <div className="nsx-copy-row">
                <input id="referral-link-input" ref={linkInputRef} type="text" readOnly value={link} className="nsx-field" />
                <button type="button" onClick={copyLink} data-testid="referral-copy-link" className="ns-btn-primary">
                  {copiedLink ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedLink ? t("settings.referral.copied") : t("settings.referral.copyLink")}
                </button>
              </div>
            </div>
          ) : null}
          {link ? <ReferralShareBar referralLink={link} testIdPrefix="referral-share" omit={["copy_link"]} /> : null}
          {code ? (
            <div>
              <label htmlFor="referral-code-input" className="nsx-eyebrow">{t("settings.referral.yourCode")}</label>
              <div className="nsx-copy-row">
                <input
                  id="referral-code-input"
                  ref={codeInputRef}
                  type="text"
                  readOnly
                  value={code}
                  className="nsx-field font-mono"
                />
                <button type="button" onClick={copyCode} data-testid="referral-copy-code" className="ns-btn-ghost">
                  {copiedCode ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedCode ? t("settings.referral.copied") : t("settings.referral.copyCode")}
                </button>
              </div>
            </div>
          ) : null}
          {copyError ? <p className="nsx-msg" role="status">{copyError}</p> : null}
          {link ? <ProWeekOfferCard testId="settings-referral-pro-week-offer" /> : null}
        </section>
      )}

      {!link && !code && (
        <div role="alert" className="nsx-panel nsx-stack">
          <p className="nsx-msg">{t("settings.referral.loadFailed")}</p>
          <div className="nsx-actions">
            <button type="button" onClick={() => void load()} data-testid="referral-load-retry" className="ns-btn-primary">
              {t("settings.tryAgain")}
            </button>
            <Link href="/referral" className="nsx-link">{t("settings.referral.openDashboard")}</Link>
          </div>
        </div>
      )}

      {/* Two across on a phone (2026-11-25, the simplify pass): four full-width tiles were ~400px. */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="referral-stats-grid">
          {statTiles.map(({ id, icon: Icon, label, value }) => (
            <div key={id} data-testid={`referral-stat-${id}`} className="nsx-stat">
              <span className="nsx-stat-label"><Icon aria-hidden="true" />{label}</span>
              <p className="nsx-stat-value">{value}</p>
            </div>
          ))}
        </div>
      )}

      {rewards.length > 0 && (
        <section className="nsx-panel nsx-stack" aria-labelledby="referral-rewards">
          <h3 id="referral-rewards" className="nsx-panel-title">{t("settings.referral.rewardsHeading")}</h3>
          {redeemError ? (
            <p className="nsx-msg" data-tone="error" role="alert" data-testid="referral-redeem-error">{redeemError}</p>
          ) : null}
          <ul className="nsx-rows">
            {rewards.map((r) => {
              const status = statusOf(r.status)
              return (
                <li key={r.id} className="nsx-row" data-inline="true">
                  <div className="nsx-row-copy">
                    <p className="nsx-row-title">
                      {r.label}
                      <span className="nsx-pill" data-tone={status.tone}>{status.label}</span>
                    </p>
                    {r.helperText ? <p className="nsx-row-sub">{r.helperText}</p> : null}
                  </div>
                  {r.status === "claimable" && (
                    <button
                      type="button"
                      disabled={redeemingId === r.id}
                      onClick={() => redeem(r.id)}
                      data-testid={`referral-redeem-${r.id}`}
                      className="ns-btn-primary nsx-btn-sm"
                    >
                      {redeemingId === r.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                      {r.claimLabel ?? t("settings.referral.claim")}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
