"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { Clock, Loader2, Lock, LogOut, Mail, Phone } from "lucide-react"
import { isAllowedSessionIdleMinutes } from "@/lib/auth/session-idle-constants"
import {
  getSecurityStatus,
  getContactSummary,
  updateContactEmail,
  startPhoneVerification,
  checkPhoneCode,
  sendVerificationEmail,
  changePassword,
} from "@/lib/security-settings"
import type { SettingsProfile } from "./settings-types"
import { SmsConsentCheckbox } from "@/components/legal/SmsConsentCheckbox"
import { normalizePhoneE164 } from "@/lib/phone/e164"
import { signOutAndPurge } from "@/lib/pwa/signOutAndPurge"
import { useConfirm } from "./ConfirmDialog"
import PasskeysCard from "./PasskeysCard"
import { PasswordField } from "./PasswordField"
import { securityScreenMessages } from "./accountScreensMessages"

/** One line under a card saying how the last action went. */
type Note = { tone: "ok" | "warn" | "error"; text: string }

function NoteLine({ note, testId }: { note: Note | null; testId: string }) {
  if (!note) return null
  return (
    <p className="nsx-msg" data-tone={note.tone} role={note.tone === "ok" ? "status" : "alert"} data-testid={testId}>
      {note.text}
    </p>
  )
}

/**
 * A rejected fetch (offline, a dropped phone connection) becomes an ordinary failed result.
 * The services below only handle HTTP errors, and none of these handlers had a catch — so a
 * network failure left its button spinning on "Saving…" forever with no message.
 * `error` is the caller's translated `settings.networkFailure`.
 */
function networkFailure<F extends (...args: never[]) => Promise<{ ok: boolean; error?: string }>>(
  error: string,
): Awaited<ReturnType<F>> {
  return {
    ok: false,
    error,
  } as Awaited<ReturnType<F>>
}

export function SecuritySettingsSection({
  profile,
  onRefetch,
}: {
  profile: SettingsProfile
  onRefetch: () => void
}) {
  const { t } = useLanguage()
  const m = useMessages(securityScreenMessages)
  const status = getSecurityStatus(profile)
  const contact = getContactSummary(profile)

  const [emailSending, setEmailSending] = useState(false)
  const [emailResult, setEmailResult] = useState<"sent" | "already" | "error" | "rate_limited" | null>(null)
  const [emailEdit, setEmailEdit] = useState(false)
  const [emailInput, setEmailInput] = useState(profile?.email ?? "")
  const [emailCurrentPassword, setEmailCurrentPassword] = useState("")
  const [emailSaving, setEmailSaving] = useState(false)
  const [emailSaveResult, setEmailSaveResult] = useState<
    | "saved"
    | "saved_no_email"
    | "invalid"
    | "duplicate"
    | "wrong_password"
    | "password_required"
    | "locked"
    | "rate_limited"
    | "offline"
    | "error"
    | null
  >(null)

  const [phoneEdit, setPhoneEdit] = useState(false)
  const [phoneInput, setPhoneInput] = useState(profile?.phone ?? "")
  const [phoneSending, setPhoneSending] = useState(false)
  const [phoneCodeSent, setPhoneCodeSent] = useState(false)
  const [smsConsent, setSmsConsent] = useState(false)
  const [phoneCode, setPhoneCode] = useState("")
  const [phoneVerifying, setPhoneVerifying] = useState(false)
  const [phoneResult, setPhoneResult] = useState<"verified" | "invalid" | "error" | "rate_limited" | null>(null)
  const [phoneErrorMessage, setPhoneErrorMessage] = useState<string | null>(null)

  const [passwordFormOpen, setPasswordFormOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [passwordChanging, setPasswordChanging] = useState(false)
  const [passwordNote, setPasswordNote] = useState<Note | null>(null)
  const [idleSaving, setIdleSaving] = useState(false)
  const [idleSaved, setIdleSaved] = useState(false)
  const [idleError, setIdleError] = useState<string | null>(null)
  const [signOutAllBusy, setSignOutAllBusy] = useState(false)
  const [signOutAllError, setSignOutAllError] = useState<string | null>(null)
  const [phoneRemoving, setPhoneRemoving] = useState(false)
  const [phoneRemoveError, setPhoneRemoveError] = useState<string | null>(null)
  const [askConfirm, confirmDialog] = useConfirm()

  useEffect(() => {
    if (!emailEdit) {
      setEmailInput(profile?.email ?? "")
      setEmailCurrentPassword("")
    }
  }, [profile?.email, emailEdit])

  useEffect(() => {
    if (!phoneEdit) {
      setPhoneInput(profile?.phone ?? "")
    }
  }, [profile?.phone, phoneEdit])

  const handleStartEmailEdit = () => {
    setEmailEdit(true)
    setEmailResult(null)
    setEmailSaveResult(null)
    setEmailInput(profile?.email ?? "")
    setEmailCurrentPassword("")
  }

  const handleCancelEmailEdit = () => {
    setEmailEdit(false)
    setEmailInput(profile?.email ?? "")
    setEmailCurrentPassword("")
    setEmailSaveResult(null)
  }

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setEmailSaveResult(null)
    const nextEmail = emailInput.trim().toLowerCase()
    if (!nextEmail || !nextEmail.includes("@")) {
      setEmailSaveResult("invalid")
      return
    }
    setEmailSaving(true)
    const result = await updateContactEmail({
      email: nextEmail,
      currentPassword: status.hasPassword ? emailCurrentPassword : undefined,
      returnTo: "/settings?tab=security",
    }).catch(() => networkFailure<typeof updateContactEmail>(t("settings.networkFailure")))
    setEmailSaving(false)

    if (result.ok) {
      setEmailEdit(false)
      setEmailCurrentPassword("")
      setEmailSaveResult(result.verificationEmailSent ? "saved" : "saved_no_email")
      onRefetch()
      return
    }

    if (result.invalidEmail) setEmailSaveResult("invalid")
    else if (result.duplicateEmail) setEmailSaveResult("duplicate")
    else if (result.wrongPassword) setEmailSaveResult("wrong_password")
    else if (result.requiresPassword) setEmailSaveResult("password_required")
    // Locked for 15 minutes is not "try again": say how long.
    else if (result.error === "TOO_MANY_ATTEMPTS") setEmailSaveResult("locked")
    else if (result.error === "RATE_LIMITED") setEmailSaveResult("rate_limited")
    else if (result.error === t("settings.networkFailure")) setEmailSaveResult("offline")
    else setEmailSaveResult("error")
  }

  const handleSendVerificationEmail = async () => {
    setEmailSending(true)
    setEmailResult(null)
    setEmailSaveResult(null)
    const result = await sendVerificationEmail("/settings?tab=security").catch(() =>
      networkFailure<typeof sendVerificationEmail>(t("settings.networkFailure")),
    )
    setEmailSending(false)
    if (result.ok && result.alreadyVerified) setEmailResult("already")
    else if (result.ok) setEmailResult("sent")
    else if (result.rateLimited) setEmailResult("rate_limited")
    else setEmailResult("error")
  }

  const resolvePhoneErrorMessage = (error?: string) => {
    switch (error) {
      case "PHONE_VERIFY_NOT_CONFIGURED":
        return t("settings.security.phoneError.notConfigured")
      case "INVALID_PHONE":
        return t("settings.security.phoneError.invalidPhone")
      case "PHONE_REGION_NOT_SUPPORTED":
        return t("settings.security.phoneError.regionNotSupported")
      case "PHONE_INTERNATIONAL_NEEDS_SUBSCRIPTION":
        return t("settings.security.phoneError.internationalNeedsSubscription")
      case "UNAUTHENTICATED":
        return t("settings.security.phoneError.unauthenticated")
      case "SEND_FAILED":
        return t("settings.security.phoneError.sendFailed")
      case "VERIFY_FAILED":
        return t("settings.security.phoneError.verifyFailed")
      case "PHONE_ALREADY_IN_USE":
        return m.phoneTaken
      case "MISSING_PHONE":
        return t("settings.security.phoneError.invalidPhone")
      case t("settings.networkFailure"):
        return error ?? t("settings.security.phoneError.generic")
      default:
        // A code this screen has no words for. It used to be printed as it was ("PHONE_ALREADY_IN_USE").
        return t("settings.security.phoneError.generic")
    }
  }

  const handleSendPhoneCode = async () => {
    const trimmed = phoneInput.replace(/[\s()-]/g, "").trim()
    if (!trimmed || !smsConsent) return
    setPhoneSending(true)
    setPhoneResult(null)
    setPhoneErrorMessage(null)
    const result = await startPhoneVerification(normalizePhoneE164(trimmed), {
      smsConsent: true,
      consentSource: "settings-security",
    }).catch(() => networkFailure<typeof startPhoneVerification>(t("settings.networkFailure")))
    setPhoneSending(false)
    if (result.ok) setPhoneCodeSent(true)
    else if (result.rateLimited) setPhoneResult("rate_limited")
    else {
      setPhoneResult("error")
      setPhoneErrorMessage(resolvePhoneErrorMessage(result.error))
    }
  }

  const handleVerifyPhoneCode = async () => {
    if (!phoneCode.trim()) return
    const trimmed = phoneInput.replace(/[\s()-]/g, "").trim()
    const phone = normalizePhoneE164(trimmed)
    setPhoneVerifying(true)
    setPhoneResult(null)
    setPhoneErrorMessage(null)
    const result = await checkPhoneCode(phone, phoneCode).catch(() =>
      networkFailure<typeof checkPhoneCode>(t("settings.networkFailure")),
    )
    setPhoneVerifying(false)
    if (result.ok) {
      setPhoneResult("verified")
      setPhoneErrorMessage(null)
      setPhoneCodeSent(false)
      setPhoneCode("")
      setPhoneEdit(false)
      onRefetch()
    } else if (result.error === "INVALID_CODE") setPhoneResult("invalid")
    else if (result.error === "RATE_LIMITED") setPhoneResult("rate_limited")
    else {
      setPhoneResult("error")
      setPhoneErrorMessage(resolvePhoneErrorMessage(result.error))
    }
  }

  const closePasswordForm = () => {
    setPasswordFormOpen(false)
    setCurrentPassword("")
    setNewPassword("")
    setConfirmPassword("")
  }

  const passwordErrorText = (error?: string) => {
    switch (error) {
      case "WRONG_PASSWORD":
        return t("settings.security.wrongPassword")
      case "WEAK_PASSWORD":
        return t("settings.security.passwordRules")
      case "BREACHED_PASSWORD":
        return m.breached
      case "TOO_MANY_ATTEMPTS":
        return m.tooManyPasswords
      case "NO_PASSWORD":
        return t("settings.security.passwordlessHint")
      case t("settings.networkFailure"):
        return error ?? t("settings.security.passwordChangeFailed")
      default:
        return t("settings.security.passwordChangeFailed")
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPasswordNote(null)
    if (newPassword !== confirmPassword) {
      setPasswordNote({ tone: "error", text: t("settings.security.passwordMismatch") })
      return
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setPasswordNote({ tone: "error", text: t("settings.security.passwordRules") })
      return
    }
    setPasswordChanging(true)
    const result = await changePassword(currentPassword, newPassword).catch(() =>
      networkFailure<typeof changePassword>(t("settings.networkFailure")),
    )
    setPasswordChanging(false)
    if (!result.ok) {
      setPasswordNote({ tone: "error", text: passwordErrorText(result.error) })
      return
    }
    /*
     * The form closes and the result stays. It used to be the other way round: "updated" was shown
     * inside the form, which closed over it two seconds later. And the route's answer about the OTHER
     * devices was dropped — a member changing their password because someone got in was told only
     * "updated" while that someone was still signed in.
     */
    closePasswordForm()
    setPasswordNote(
      result.otherSessionsSignedOut === false
        ? { tone: "warn", text: m.passwordChangedOthersMaybe }
        : {
            tone: "ok",
            text: result.otherSessionsSignedOut ? m.passwordChangedOthersOut : t("settings.security.passwordUpdated"),
          },
    )
  }

  const cancelPhoneEdit = () => {
    setPhoneEdit(false)
    setPhoneInput(profile?.phone ?? "")
    setPhoneCodeSent(false)
    setPhoneCode("")
    setSmsConsent(false)
    setPhoneResult(null)
    setPhoneErrorMessage(null)
  }

  /*
   * Sign out everywhere (app/api/user/sessions/revoke-all). Revocation is user-wide, so it ends THIS
   * session too — the dialog says so, and on success this device signs out straight away rather than
   * waiting for its next request to be refused. On failure nothing is signed out, and the reason
   * (the other devices are still signed in) is shown.
   */
  const handleSignOutEverywhere = async () => {
    if (signOutAllBusy) return
    const ok = await askConfirm({
      title: t("settings.security.signOutEverywhereConfirmTitle"),
      body: t("settings.security.signOutEverywhereConfirmBody"),
      confirmLabel: t("settings.security.signOutEverywhere"),
      cancelLabel: t("settings.actions.cancel"),
    })
    if (!ok) return
    setSignOutAllBusy(true)
    setSignOutAllError(null)
    try {
      const res = await fetch("/api/user/sessions/revoke-all", { method: "POST" })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: unknown }
        setSignOutAllError(typeof data.message === "string" && data.message ? data.message : t("settings.security.signOutEverywhereFailed"))
        setSignOutAllBusy(false)
        return
      }
      await signOutAndPurge({ callbackUrl: "/login" })
    } catch {
      setSignOutAllError(t("settings.security.signOutEverywhereFailed"))
      setSignOutAllBusy(false)
    }
  }

  const handleRemovePhone = async () => {
    if (phoneRemoving) return
    const ok = await askConfirm({
      title: t("settings.security.removePhoneConfirmTitle"),
      body: t("settings.security.removePhoneConfirmBody"),
      confirmLabel: t("settings.security.removePhone"),
      cancelLabel: t("settings.actions.cancel"),
    })
    if (!ok) return
    setPhoneRemoving(true)
    setPhoneRemoveError(null)
    try {
      const res = await fetch("/api/user/phone", { method: "DELETE" })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: unknown }
        setPhoneRemoveError(typeof data.message === "string" && data.message ? data.message : t("settings.security.removePhoneFailed"))
        return
      }
      onRefetch()
    } catch {
      setPhoneRemoveError(t("settings.security.removePhoneFailed"))
    } finally {
      setPhoneRemoving(false)
    }
  }

  async function saveSessionIdle(value: string) {
    setIdleSaving(true)
    setIdleError(null)
    setIdleSaved(false)
    const minutes =
      value === "" || value === "off" ? null : Number.parseInt(value, 10)
    try {
      const res = await fetch("/api/user/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionIdleTimeoutMinutes: minutes,
        }),
      })
      if (!res.ok) {
        setIdleError(t("settings.security.idleSaveFailed"))
        return
      }
      setIdleSaved(true)
      if (typeof window !== "undefined") {
        /*
         * Its own try: the server has ALREADY saved. Storage can throw (Safari private mode, blocked
         * site data), and inside the outer try that reported "save failed" over a successful save and
         * skipped onRefetch. The local copy is a convenience the idle monitor re-syncs from the
         * profile anyway.
         */
        try {
          if (minutes == null || minutes === 0) {
            localStorage.removeItem("af_session_idle_minutes")
          } else {
            localStorage.setItem("af_session_idle_minutes", String(minutes))
          }
        } catch {
          /* storage unavailable — the profile value is the source of truth */
        }
        window.dispatchEvent(new Event("af-session-idle-updated"))
      }
      onRefetch()
    } catch {
      setIdleError(t("settings.security.idleSaveFailed"))
    } finally {
      setIdleSaving(false)
    }
  }

  const emailNote: Note | null = (() => {
    if (emailResult === "sent") return { tone: "ok", text: t("settings.security.checkEmailInbox") }
    if (emailResult === "already") return { tone: "ok", text: t("settings.security.emailAlreadyVerified") }
    if (emailResult === "rate_limited") return { tone: "warn", text: t("settings.security.rateLimitedShort") }
    if (emailResult === "error") return { tone: "error", text: t("settings.security.emailSendFailed") }
    switch (emailSaveResult) {
      case "saved":
        return { tone: "ok", text: t("settings.security.emailUpdatedVerify") }
      case "saved_no_email":
        return { tone: "warn", text: t("settings.security.emailUpdatedNoVerifyEmail") }
      case "invalid":
        return { tone: "error", text: t("settings.security.invalidEmail") }
      case "duplicate":
        return { tone: "error", text: t("settings.security.duplicateEmail") }
      case "wrong_password":
        return { tone: "error", text: t("settings.security.wrongPassword") }
      case "password_required":
        // With no password of their own there is no field to fill in: say what to do instead.
        return {
          tone: "error",
          text: status.hasPassword ? t("settings.security.passwordRequiredForEmail") : m.setPasswordFirst,
        }
      case "locked":
        return { tone: "warn", text: m.tooManyPasswords }
      case "rate_limited":
        return { tone: "warn", text: t("settings.security.rateLimitedMinutes") }
      case "offline":
        return { tone: "error", text: t("settings.networkFailure") }
      case "error":
        return { tone: "error", text: t("settings.security.emailUpdateFailed") }
      default:
        return null
    }
  })()

  const phoneNote: Note | null =
    phoneResult === "verified"
      ? { tone: "ok", text: t("settings.security.phoneVerifiedUpdating") }
      : phoneResult === "invalid"
        ? { tone: "error", text: t("settings.security.invalidCode") }
        : phoneResult === "rate_limited"
          ? { tone: "warn", text: t("settings.security.rateLimitedMinutes") }
          : phoneResult === "error"
            ? { tone: "error", text: phoneErrorMessage ?? t("settings.security.phoneError.generic") }
            : null

  const showLabel = t("settings.security.ariaShow")
  const hideLabel = t("settings.security.ariaHide")
  const canRecover = status.recoveryOptions.length > 0

  return (
    <div className="nsx-screen">
      <div>
        <h2 className="text-lg font-semibold">{t("settings.security.title")}</h2>
        <p style={{ color: "var(--ns-muted)" }}>{m.subtitle}</p>
      </div>

      {/*
        The "Account security status" card is gone (2026-12-23): it listed whether the email, phone and
        password below it were verified. Each card now carries its own state. No two-factor card either
        (2026-11-25): it said 2FA "is not enabled yet" and had no control.
      */}
      <section className="nsx-group" aria-labelledby="security-group-signin">
        <h3 id="security-group-signin" className="nsx-eyebrow">{m.groupSignIn}</h3>

        {/* Email */}
        <section className="nsx-panel nsx-stack" data-testid="settings-security-email">
          <div className="nsx-panel-head" data-wrap="true">
            <span className="nsx-row-icon" aria-hidden="true"><Mail /></span>
            <div className="nsx-panel-copy">
              <p className="nsx-row-title">
                {t("settings.security.emailHeading")}
                <span className="nsx-pill" data-tone={contact.emailVerified ? "ok" : "warn"}>
                  {contact.emailVerified ? t("settings.security.verified") : t("settings.security.notVerified")}
                </span>
              </p>
              <p className="nsx-row-sub">{contact.email ?? "—"}</p>
            </div>
            {!emailEdit ? (
              <div className="nsx-row-action">
                {!contact.emailVerified && contact.email ? (
                  <button type="button" disabled={emailSending} onClick={handleSendVerificationEmail} className="ns-btn-primary">
                    {emailSending ? t("settings.security.sendingEmail") : t("settings.security.sendVerification")}
                  </button>
                ) : null}
                <button type="button" onClick={handleStartEmailEdit} className="ns-btn-ghost">
                  {t("settings.security.editEmail")}
                </button>
              </div>
            ) : null}
          </div>
          {emailEdit ? (
            <form onSubmit={handleSaveEmail} className="nsx-form">
              <div>
                <label htmlFor="settings-new-email" className="ns-field-label block">{t("settings.security.newEmail")}</label>
                <input
                  id="settings-new-email"
                  type="email"
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder={t("settings.security.emailPlaceholder")}
                  className="nsx-field"
                />
              </div>
              {status.hasPassword ? (
                <PasswordField
                  label={t("settings.security.currentPassword")}
                  value={emailCurrentPassword}
                  onChange={setEmailCurrentPassword}
                  autoComplete="current-password"
                  hint={t("settings.security.emailPasswordHint")}
                  showLabel={showLabel}
                  hideLabel={hideLabel}
                />
              ) : null}
              <div className="nsx-actions">
                <button
                  type="submit"
                  disabled={emailSaving || !emailInput.trim() || (status.hasPassword && !emailCurrentPassword.trim())}
                  className="ns-btn-primary"
                >
                  {emailSaving ? t("settings.actions.saving") : t("settings.security.saveEmail")}
                </button>
                <button type="button" onClick={handleCancelEmailEdit} className="ns-btn-ghost">
                  {t("settings.actions.cancel")}
                </button>
              </div>
            </form>
          ) : null}
          <NoteLine note={emailNote} testId="settings-email-message" />
        </section>

        {/* Phone */}
        <section className="nsx-panel nsx-stack" data-testid="settings-security-phone">
          <div className="nsx-panel-head" data-wrap="true">
            <span className="nsx-row-icon" aria-hidden="true"><Phone /></span>
            <div className="nsx-panel-copy">
              <p className="nsx-row-title">
                {t("settings.security.phoneHeading")}
                <span className="nsx-pill" data-tone={!status.phoneSet ? undefined : status.phoneVerified ? "ok" : "warn"}>
                  {!status.phoneSet
                    ? t("settings.security.notSet")
                    : status.phoneVerified
                      ? t("settings.security.verified")
                      : t("settings.security.notVerified")}
                </span>
              </p>
              <p className="nsx-row-sub">{profile?.phone ? profile.phone : m.noPhone}</p>
            </div>
            {!phoneEdit ? (
              <div className="nsx-row-action">
                <button type="button" onClick={() => setPhoneEdit(true)} className="ns-btn-ghost">
                  {profile?.phone ? t("settings.security.updatePhone") : m.addPhone}
                </button>
                {profile?.phone ? (
                  <button
                    type="button"
                    onClick={() => void handleRemovePhone()}
                    disabled={phoneRemoving}
                    aria-busy={phoneRemoving}
                    className="nsx-btn-danger"
                    data-testid="settings-remove-phone"
                  >
                    {phoneRemoving ? t("settings.security.removingPhone") : t("settings.security.removePhone")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          {phoneRemoveError ? (
            <p role="alert" className="nsx-msg" data-tone="error" data-testid="settings-remove-phone-error">
              {phoneRemoveError}
            </p>
          ) : null}
          {phoneEdit ? (
            <form
              className="nsx-form"
              onSubmit={(e) => {
                e.preventDefault()
                void (phoneCodeSent ? handleVerifyPhoneCode() : handleSendPhoneCode())
              }}
            >
              <div>
                <label htmlFor="settings-phone" className="ns-field-label block">{t("settings.security.phoneNumber")}</label>
                <input
                  id="settings-phone"
                  type="tel"
                  autoComplete="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder={t("settings.security.phonePlaceholder")}
                  className="nsx-field"
                />
              </div>
              <SmsConsentCheckbox id="settings-sms-consent" checked={smsConsent} onChange={setSmsConsent} />
              {phoneCodeSent ? (
                <div>
                  <label htmlFor="settings-phone-code" className="ns-field-label block">{t("settings.security.code")}</label>
                  <input
                    id="settings-phone-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={phoneCode}
                    onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, ""))}
                    placeholder={t("settings.security.codePlaceholder")}
                    className="nsx-field"
                    data-code="true"
                  />
                </div>
              ) : null}
              <div className="nsx-actions">
                {phoneCodeSent ? (
                  <>
                    <button type="submit" disabled={phoneVerifying || !phoneCode.trim()} className="ns-btn-primary">
                      {phoneVerifying ? t("settings.security.verifying") : t("settings.security.verify")}
                    </button>
                    <button type="button" disabled={phoneSending || !smsConsent} onClick={handleSendPhoneCode} className="ns-btn-ghost">
                      {phoneSending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                      {t("settings.security.resendCode")}
                    </button>
                  </>
                ) : (
                  <button type="submit" disabled={phoneSending || !phoneInput.trim() || !smsConsent} className="ns-btn-primary">
                    {phoneSending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                    {t("settings.security.sendVerificationCode")}
                  </button>
                )}
                <button type="button" onClick={cancelPhoneEdit} className="ns-btn-ghost">
                  {t("settings.actions.cancel")}
                </button>
              </div>
            </form>
          ) : null}
          {/*
            Outside the edit form on purpose. Inside it, a failed FIRST send showed nothing, and a
            successful verify closed the form that held its own "verified" message.
          */}
          <NoteLine note={phoneNote} testId="settings-phone-message" />
        </section>

        {/* Password */}
        <section className="nsx-panel nsx-stack" data-testid="settings-security-password">
          <div className="nsx-panel-head" data-wrap="true">
            <span className="nsx-row-icon" aria-hidden="true"><Lock /></span>
            <div className="nsx-panel-copy">
              <p className="nsx-row-title">
                {t("settings.security.passwordHeading")}
                <span className="nsx-pill" data-tone={status.hasPassword ? "ok" : undefined}>
                  {status.hasPassword ? t("settings.security.passwordSet") : t("settings.security.passwordNotSet")}
                </span>
              </p>
              <p className="nsx-row-sub">
                {status.hasPassword ? m.passwordOn : t("settings.security.passwordlessHint")}
              </p>
            </div>
            {/*
              A Google / Apple / Discord sign-in has no password, and "Change password" asks for the
              current one — the route answers NO_PASSWORD, so the form could only ever fail. The reset
              flow sets a password on any account (api/auth/password/reset/confirm writes passwordHash),
              so that is the way in for them.
            */}
            {!status.hasPassword ? (
              <div className="nsx-row-action">
                <Link href="/forgot-password" className="ns-btn-ghost" data-testid="settings-set-password-link">
                  {t("settings.security.setPassword")}
                </Link>
              </div>
            ) : !passwordFormOpen ? (
              <div className="nsx-row-action">
                <button
                  type="button"
                  onClick={() => {
                    setPasswordNote(null)
                    setPasswordFormOpen(true)
                  }}
                  className="ns-btn-ghost"
                >
                  {t("settings.security.changePassword")}
                </button>
              </div>
            ) : null}
          </div>
          {passwordFormOpen && status.hasPassword ? (
            <form onSubmit={handleChangePassword} className="nsx-form">
              <PasswordField
                label={t("settings.security.currentPassword")}
                value={currentPassword}
                onChange={setCurrentPassword}
                autoComplete="current-password"
                showLabel={showLabel}
                hideLabel={hideLabel}
              />
              <PasswordField
                label={t("settings.security.newPassword")}
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
                hint={t("settings.security.passwordRules")}
                showLabel={showLabel}
                hideLabel={hideLabel}
              />
              <PasswordField
                label={t("settings.security.confirmNewPassword")}
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
                showLabel={showLabel}
                hideLabel={hideLabel}
              />
              <div className="nsx-actions">
                <button
                  type="submit"
                  disabled={passwordChanging || !currentPassword || !newPassword || !confirmPassword}
                  className="ns-btn-primary"
                >
                  {passwordChanging ? t("settings.actions.saving") : t("settings.security.saveNewPassword")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closePasswordForm()
                    setPasswordNote(null)
                  }}
                  className="ns-btn-ghost"
                >
                  {t("settings.actions.cancel")}
                </button>
              </div>
            </form>
          ) : null}
          <NoteLine note={passwordNote} testId="settings-password-message" />
          {status.hasPassword && canRecover ? (
            <p className="nsx-hint">
              {m.recovery(status.recoveryOptions.includes("email"), status.recoveryOptions.includes("phone"))}{" "}
              <Link href="/forgot-password" className="nsx-link" data-inline="true">
                {t("settings.security.forgotPassword")}
              </Link>
            </p>
          ) : null}
        </section>

        <PasskeysCard />
      </section>

      <section className="nsx-group" aria-labelledby="security-group-sessions">
        <h3 id="security-group-sessions" className="nsx-eyebrow">{m.groupSessions}</h3>

        <section className="nsx-panel nsx-stack">
          <div className="nsx-panel-head" data-wrap="true">
            <span className="nsx-row-icon" aria-hidden="true"><Clock /></span>
            <div className="nsx-panel-copy">
              <p className="nsx-row-title">{t("settings.security.idleTitle")}</p>
              <p className="nsx-row-sub">{t("settings.security.idleBody")}</p>
            </div>
            <div className="nsx-row-action">
              <label htmlFor="session-idle-select" className="sr-only">
                {t("settings.security.idleSelectAria")}
              </label>
              <select
                id="session-idle-select"
                data-testid="settings-session-idle-timeout"
                disabled={idleSaving}
                className="nsx-field"
                data-fit="true"
                value={
                  profile?.sessionIdleTimeoutMinutes != null &&
                  isAllowedSessionIdleMinutes(profile.sessionIdleTimeoutMinutes)
                    ? String(profile.sessionIdleTimeoutMinutes)
                    : "off"
                }
                onChange={(e) => void saveSessionIdle(e.target.value)}
              >
                <option value="off">{t("settings.security.idleOptionOff")}</option>
                <option value="30">{t("settings.security.idleOption30m")}</option>
                <option value="60">{t("settings.security.idleOption1h")}</option>
                <option value="240">{t("settings.security.idleOption4h")}</option>
                <option value="720">{t("settings.security.idleOption12h")}</option>
                <option value="1440">{t("settings.security.idleOption24h")}</option>
              </select>
            </div>
          </div>
          <NoteLine
            note={
              idleError
                ? { tone: "error", text: idleError }
                : idleSaving
                  ? { tone: "ok", text: t("settings.actions.saving") }
                  : idleSaved
                    ? { tone: "ok", text: m.idleSaved }
                    : null
            }
            testId="settings-idle-message"
          />
        </section>

        <section className="nsx-panel nsx-stack">
          <div className="nsx-panel-head" data-wrap="true">
            <span className="nsx-row-icon" aria-hidden="true"><LogOut /></span>
            <div className="nsx-panel-copy">
              <p className="nsx-row-title">{t("settings.security.sessionsTitle")}</p>
              <p className="nsx-row-sub">{t("settings.security.sessionsBody")}</p>
            </div>
            <div className="nsx-row-action">
              <button
                type="button"
                onClick={() => void handleSignOutEverywhere()}
                disabled={signOutAllBusy}
                aria-busy={signOutAllBusy}
                className="nsx-btn-danger"
                data-testid="settings-sign-out-everywhere"
              >
                {signOutAllBusy ? t("settings.security.signingOutEverywhere") : t("settings.security.signOutEverywhere")}
              </button>
            </div>
          </div>
          {signOutAllError ? (
            <p role="alert" className="nsx-msg" data-tone="error" data-testid="settings-sign-out-everywhere-error">
              {signOutAllError}
            </p>
          ) : null}
        </section>
      </section>

      {confirmDialog}
    </div>
  )
}
