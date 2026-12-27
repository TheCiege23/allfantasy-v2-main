"use client"

import { getIntlLocale } from "@/lib/i18n/constants"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CreditCard, Download, LogOut, Trash2 } from "lucide-react"
import { signOutAndPurge } from "@/lib/pwa/signOutAndPurge"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { useEntitlements } from "@/hooks/useEntitlements"
import { summarizePlans } from "../planSummary"
import { accountScreenMessages } from "./accountScreensMessages"

export function AccountSettingsSection({
  accountCreatedAt,
  planLabel,
}: {
  accountCreatedAt: string | null
  planLabel: string | null
}) {
  const { t, tInterpolate, language } = useLanguage()
  const m = useMessages(accountScreenMessages)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState("")
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [dataBusy, setDataBusy] = useState(false)
  const [dataStatus, setDataStatus] = useState<{ kind: "ready" | "partial" | "error"; message?: string } | null>(null)
  // No caller currently passes a real planLabel prop (it's always null) — this page never queried
  // a real plan before. Fall back to a live client-side entitlement check rather than always
  // showing "Free" regardless of the user's actual subscription.
  const ents = useEntitlements()
  /*
   * /api/user/delete cancels Stripe billing before it erases anything (lib/account/
   * cancelSubscriptionsOnDelete) — immediately, with no refund for the rest of the period — so the
   * dialog says so. An App Store subscription is the one we cannot cancel: Apple only lets the
   * user do that. Same paid gate as BillingSettingsSection.
   */
  const hasLiveSubscription = ents.hasAnyPaid && !ents.isAdminBypassAccount

  /*
   * The delete dialog is modal, so it behaves like one: Escape closes it (never mid-deletion),
   * Tab / Shift+Tab cycle INSIDE it rather than walking out into the page behind, the page does
   * not scroll under it on a phone, and closing hands focus back to "Start deletion" instead of
   * dropping it on <body>. Focus enters on the confirm input (autoFocus below).
   */
  const openerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    if (!deleteOpen) {
      if (wasOpen.current) {
        wasOpen.current = false
        openerRef.current?.focus()
      }
      return
    }
    wasOpen.current = true

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!deleteBusy) {
          e.preventDefault()
          setDeleteOpen(false)
        }
        return
      }
      if (e.key !== "Tab") return
      const panel = dialogRef.current
      if (!panel) return
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), a[href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (items.length === 0) return
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKey)

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [deleteOpen, deleteBusy])

  const createdLabel = accountCreatedAt
    ? new Date(accountCreatedAt).toLocaleDateString(getIntlLocale(language), {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null

  // A fetch error must never be conflated with a verified free plan — the hook's own catch path
  // leaves hasSupreme/etc. at their last-known (false, on a first-load failure) value rather than
  // proving "free," so this checks ents.error explicitly instead of trusting those booleans alone.
  // The same ladder the sidebar, hub and Billing tab read (planSummary.ts), so the four cannot disagree.
  const planTopName = summarizePlans(ents).topName
  const derivedPlanDisplay =
    ents.error && !planTopName ? t("settings.billing.unableToVerify") : (planTopName ?? t("settings.account.planFree"))
  const planDisplay = planLabel?.trim() || (ents.loading ? m.checkingPlan : derivedPlanDisplay)

  // Real erasure flow (app/api/user/delete): revokes OAuth links + reset tokens,
  // nulls the password hash, and anonymizes PII in one transaction. This button
  // used to be a mailto to support while that tested endpoint already existed.
  const handleDeleteAccount = async () => {
    if (deleteConfirm !== "DELETE" || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      const res = await fetch("/api/user/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      })
      if (!res.ok) {
        // The route explains a refused deletion (e.g. billing could not be cancelled, so nothing
        // was deleted); show that rather than a generic failure.
        const data = (await res.json().catch(() => ({}))) as { error?: unknown }
        setDeleteError(
          typeof data.error === "string" && data.error ? data.error : t("settings.account.deleteFailed"),
        )
        return
      }
      // PII is erased and auth is revoked — sign the user out and leave.
      await signOutAndPurge({ callbackUrl: "/" })
    } catch {
      setDeleteError(t("settings.account.deleteFailed"))
    } finally {
      setDeleteBusy(false)
    }
  }

  /*
   * "Download my data" (app/api/user/export). Fetched rather than linked, so a refusal — signed out,
   * rate-limited, a failed read — shows its reason here instead of downloading an error page as
   * the file. The export names any section it could not gather; when it does, say so, because a
   * partial copy must never read as a complete one.
   */
  const handleDownloadData = async () => {
    if (dataBusy) return
    setDataBusy(true)
    setDataStatus(null)
    try {
      const res = await fetch("/api/user/export", { cache: "no-store" })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: unknown; message?: unknown }
        const reason = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : ""
        setDataStatus({ kind: "error", message: res.status === 429 && reason ? reason : undefined })
        return
      }
      const text = await res.text()
      let partial = false
      try {
        const parsed = JSON.parse(text) as { unavailableSections?: unknown }
        partial = Array.isArray(parsed.unavailableSections) && parsed.unavailableSections.length > 0
      } catch {
        // Unparseable is still the file the server sent; hand it over as-is.
      }
      const filename =
        /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "allfantasy-data.json"
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }))
      const a = document.createElement("a")
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setDataStatus({ kind: partial ? "partial" : "ready" })
    } catch {
      setDataStatus({ kind: "error" })
    } finally {
      setDataBusy(false)
    }
  }

  return (
    <div className="nsx-screen">
      <div>
        <h2 className="text-lg font-semibold">{t("settings.account.title")}</h2>
        <p style={{ color: "var(--ns-muted)" }}>{t("settings.account.subtitle")}</p>
      </div>

      <section className="nsx-panel nsx-stack">
        <div className="nsx-panel-head" data-wrap="true">
          <span className="nsx-row-icon" aria-hidden="true"><CreditCard /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-row-title">
              {t("settings.account.plan")}
              <span className="nsx-pill" data-tone="accent">{planDisplay}</span>
            </p>
            {createdLabel ? (
              <p className="nsx-row-sub">{tInterpolate("settings.account.memberSince", { date: createdLabel })}</p>
            ) : null}
          </div>
          <div className="nsx-row-action">
            <Link href="/settings?tab=billing" className="ns-btn-ghost" data-testid="settings-account-billing-link">
              {m.openBilling}
            </Link>
          </div>
        </div>
        {ents.isAdminBypassAccount ? (
          <p className="nsx-hint" data-testid="settings-account-bypass-notice">{t("settings.account.bypassNotice")}</p>
        ) : null}
      </section>

      <section className="nsx-panel">
        <div className="nsx-panel-head" data-wrap="true">
          <span className="nsx-row-icon" aria-hidden="true"><LogOut /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-row-title">{m.signOutTitle}</p>
            <p className="nsx-row-sub">{m.signOutDesc}</p>
          </div>
          <div className="nsx-row-action">
            <button
              type="button"
              onClick={() => void signOutAndPurge({ callbackUrl: "/" })}
              className="ns-btn-ghost"
              data-testid="settings-account-sign-out"
            >
              {t("settings.account.signOut")}
            </button>
          </div>
        </div>
      </section>

      <section className="nsx-panel nsx-stack" data-testid="settings-account-data">
        <div className="nsx-panel-head" data-wrap="true">
          <span className="nsx-row-icon" aria-hidden="true"><Download /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-row-title">{t("settings.account.dataHeading")}</p>
            <p className="nsx-row-sub">{t("settings.account.dataIntro")}</p>
          </div>
          <div className="nsx-row-action">
            <button
              type="button"
              onClick={() => void handleDownloadData()}
              disabled={dataBusy}
              aria-busy={dataBusy}
              className="ns-btn-ghost"
              data-testid="settings-account-data-download"
            >
              {dataBusy ? t("settings.account.dataPreparing") : t("settings.account.dataDownload")}
            </button>
          </div>
        </div>
        {dataStatus ? (
          <p
            role={dataStatus.kind === "ready" ? "status" : "alert"}
            className="nsx-msg"
            data-tone={dataStatus.kind === "error" ? "error" : dataStatus.kind === "partial" ? "warn" : "ok"}
            data-testid="settings-account-data-status"
          >
            {dataStatus.kind === "ready"
              ? t("settings.account.dataReady")
              : dataStatus.kind === "partial"
                ? t("settings.account.dataPartial")
                : dataStatus.message || t("settings.account.dataError")}
          </p>
        ) : null}
      </section>

      <section className="nsx-panel nsx-stack" data-tone="danger">
        <div className="nsx-panel-head" data-wrap="true">
          <span className="nsx-row-icon" aria-hidden="true"><Trash2 /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-row-title">{t("settings.account.deleteHeading")}</p>
            <p className="nsx-row-sub">{t("settings.account.deleteIntro")}</p>
          </div>
          <div className="nsx-row-action">
            <button
              ref={openerRef}
              type="button"
              onClick={() => {
                setDeleteOpen(true)
                setDeleteConfirm("")
                setDeleteError(null)
              }}
              className="nsx-btn-danger"
              data-testid="settings-account-delete-open"
            >
              {t("settings.account.startDeletion")}
            </button>
          </div>
        </div>
        <p className="nsx-hint">{t("settings.account.deletionFooter")}</p>
      </section>

      {deleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
          aria-describedby="delete-account-desc"
        >
          <div
            ref={dialogRef}
            className="w-full max-w-md rounded-2xl border p-5 shadow-xl"
            style={{ borderColor: "var(--border)", background: "var(--panel)" }}
          >
            <h3 id="delete-account-title" className="text-lg font-semibold" style={{ color: "var(--text)" }}>
              {t("settings.account.confirmDeletionTitle")}
            </h3>
            <p id="delete-account-desc" className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
              {t("settings.account.confirmDeletionBeforeWord")}{" "}
              <span className="font-mono font-semibold text-white">DELETE</span>{" "}
              {t("settings.account.confirmDeletionAfterWord")}
            </p>
            {hasLiveSubscription ? (
              <p
                className="mt-3 rounded-lg border px-3 py-2 text-xs"
                style={{ borderColor: "color-mix(in srgb, #fbbf24 45%, transparent)", color: "#fbbf24" }}
                data-testid="settings-account-delete-subscription-warning"
              >
                {t("settings.account.deleteSubscriptionWarning")}
              </p>
            ) : null}
            <input
              type="text"
              id="delete-account-confirm"
              /* The name matches the visible sentence's opening words ("Type DELETE to confirm"), so
                 voice control can target it by what is on screen; the full sentence, including that
                 data is erased immediately, is read as its description when focus lands here. */
              aria-label={t("settings.account.deleteConfirmAria")}
              aria-describedby="delete-account-desc"
              autoFocus
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              className="mt-3 w-full rounded-lg border px-3 py-2 text-sm outline-none"
              style={{ borderColor: "var(--border)", background: "var(--panel2)", color: "var(--text)" }}
              placeholder={t("settings.account.deletePlaceholder")}
              autoComplete="off"
              /* The word is checked exactly; a phone keyboard would otherwise offer "Delete". */
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              data-testid="settings-account-delete-confirm-input"
            />
            {deleteError && (
              <p role="alert" className="mt-2 text-xs" style={{ color: "var(--accent-red-strong)" }}>
                {deleteError}
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleDeleteAccount()}
                disabled={deleteConfirm !== "DELETE" || deleteBusy}
                className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                style={{
                  borderColor: "color-mix(in srgb, var(--accent-red) 55%, var(--border))",
                  color: "var(--accent-red-strong)",
                }}
                data-testid="settings-account-delete-submit"
              >
                {deleteBusy ? t("settings.account.deleting") : t("settings.account.confirmDeleteCta")}
              </button>
              <button
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={deleteBusy}
                data-testid="settings-account-delete-cancel"
                className="rounded-xl border px-4 py-2 text-sm font-semibold"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}
              >
                {t("settings.actions.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
