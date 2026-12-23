"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { formatInTimezone } from "@/lib/preferences/TimezoneFormattingResolver"
import { legalScreenMessages } from "./moreScreensMessages"
import type { SettingsProfile } from "./settings-types"

/**
 * Handoff 17b's "in Settings → Legal" panel.
 *
 * ⚠ THE AGREEMENT BADGES READ THE REAL USER RECORD — 17b's build note asks for
 * exactly that, "not static". `legalAcceptanceState` comes off the settings
 * profile, so a document the user actually agreed to at sign-up shows the badge
 * and one they have merely not opened shows the chevron. Hardcoding "agreed" on
 * every row would turn a compliance record into decoration, and it is the kind of
 * thing that only ever gets discovered during a dispute.
 *
 * ⚠ A ROW WITHOUT A RECORDED AGREEMENT IS NOT MARKED "NOT AGREED". Only the
 * disclaimer and the Terms are gated at sign-up; the privacy policy and the
 * no-gambling policy are documents to read, not checkboxes. Showing them as
 * outstanding obligations would claim the user owes a consent nobody ever asked
 * them for.
 */

type LegalDoc = {
  key: string
  href: string
  label: string
  /** Undefined when this document is informational rather than gated. */
  agreed?: boolean
}

export function LegalSettingsSection({ profile }: { profile: SettingsProfile }) {
  const { t, language } = useLanguage()
  const m = useMessages(legalScreenMessages)
  const legalState = profile?.settings?.legalAcceptanceState

  const acceptedOn = legalState?.acceptedAt
    ? formatInTimezone(legalState.acceptedAt, profile?.timezone, { dateStyle: "long" }, language)
    : null

  const agreements: LegalDoc[] = [
    { key: "terms", href: "/terms", label: t("settings.legal.linkTerms"), agreed: legalState?.termsAccepted },
    { key: "disclaimer", href: "/disclaimer", label: t("settings.legal.linkDisclaimer"), agreed: legalState?.disclaimerAccepted },
  ]
  const policies: LegalDoc[] = [
    { key: "privacy", href: "/privacy", label: t("settings.legal.linkPrivacy") },
    // Privacy Policy Section 5 — cookies, pixels, analytics and advertising measurement.
    { key: "cookies", href: "/privacy#section-5", label: t("settings.legal.linkCookies") },
    { key: "sms-terms", href: "/sms-terms", label: t("settings.legal.linkSmsTerms") },
    { key: "no-gambling", href: "/no-gambling-policy", label: t("settings.legal.linkNoGambling") },
    { key: "copyright", href: "/copyright", label: t("settings.legal.linkCopyright") },
  ]
  const data: LegalDoc[] = [
    { key: "privacy-choices", href: "/privacy/choices", label: t("settings.legal.linkPrivacyChoices") },
    { key: "deletion", href: "/data-deletion", label: t("settings.legal.linkDataDeletion") },
  ]

  const rows = (docs: LegalDoc[], last?: ReactNode) => (
    <ul className="nsx-rows">
      {docs.map((doc) => (
        <li key={doc.key}>
          <Link href={doc.href} className="nsx-row nsx-row-link" data-testid={`legal-${doc.key}`}>
            <span className="nsx-row-copy">
              <span className="nsx-row-title">
                {doc.label}
                {doc.agreed ? (
                  <span className="nsx-pill" data-tone="ok">{t("settings.legal.agreedAtSignup")}</span>
                ) : null}
              </span>
            </span>
            <ChevronRight className="nsx-row-chevron" aria-hidden="true" />
          </Link>
        </li>
      ))}
      {last}
    </ul>
  )

  return (
    <div className="nsx-screen">
      <header>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>{t("settings.legal.title")}</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>{m.subtitle}</p>
      </header>

      <section className="nsx-panel nsx-stack" aria-labelledby="legal-agreements">
        <div>
          <h3 id="legal-agreements" className="nsx-panel-title">{m.agreements}</h3>
          <p className="nsx-panel-desc">{acceptedOn ? m.agreedOn(acceptedOn) : m.noDate}</p>
        </div>
        {rows(
          agreements,
          /* "Not recorded" rather than "No": a missing date is a gap in our records, not a refusal. */
          <li className="nsx-row" data-inline="true" data-testid="legal-age">
            <span className="nsx-row-copy nsx-row-title">{m.age}</span>
            <span className="nsx-pill" data-tone={legalState?.ageVerified ? "ok" : undefined}>
              {legalState?.ageVerified ? m.ageConfirmed : t("settings.legal.notRecorded")}
            </span>
          </li>,
        )}
        <p className="nsx-hint">{m.signupNote}</p>
      </section>

      <section className="nsx-panel nsx-stack" aria-labelledby="legal-policies">
        <h3 id="legal-policies" className="nsx-panel-title">{m.policies}</h3>
        {rows(policies)}
      </section>

      <section className="nsx-panel nsx-stack" aria-labelledby="legal-data">
        <h3 id="legal-data" className="nsx-panel-title">{m.data}</h3>
        {rows(data)}
      </section>
    </div>
  )
}
