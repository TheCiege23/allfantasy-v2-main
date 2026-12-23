"use client"

import { useState, useEffect } from "react"
import { Check, ChevronDown } from "lucide-react"
import ChimmyVoiceSettingsCard from "@/components/settings/ChimmyVoiceSettingsCard"
import ChimmyPreferencesCard from "@/components/settings/ChimmyPreferencesCard"
import AutoCoachSettingsCard from "@/components/settings/AutoCoachSettingsCard"
import LeagueListPreferencesCard from "@/components/settings/LeagueListPreferencesCard"
import PersonalSkinCard from "@/components/settings/PersonalSkinCard"
import { useThemeMode } from "@/components/theme/ThemeProvider"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { DEFAULT_THEME, normalizeStoredTheme, type ThemeId } from "@/lib/theme"
import { setStoredTheme } from "@/lib/preferences/ThemePreferenceService"
import { SIGNUP_TIMEZONES } from "@/lib/signup/timezones"
import {
  SUPPORTED_SPORTS,
  isSupportedSport,
  normalizeToSupportedSport,
  type SupportedSport,
} from "@/lib/sport-scope"
import { formatInTimezone } from "@/lib/preferences/TimezoneFormattingResolver"
import { SELECTABLE_LANGUAGES, getLanguageOptionLabel, type LanguageCode } from "@/lib/i18n/constants"
import type { SettingsOnSave, SettingsProfile } from "./settings-types"
import { useSavedFlash } from "./useSavedFlash"
import { useUnsavedGuard } from "../unsavedGuard"
import { preferencesScreenMessages } from "./accountScreensMessages"

/** A set of choices where exactly one is on. */
function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  label,
  labelledBy,
  testId,
}: {
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
  label?: string
  labelledBy?: string
  testId?: string
}) {
  return (
    <div className="nsx-choices" role="radiogroup" aria-label={label} aria-labelledby={labelledBy} data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className="nsx-choice"
        >
          {value === option.value ? <Check className="ns-chip-check" aria-hidden="true" /> : null}
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function PreferencesSettingsSection({
  profile,
  saving,
  onSave,
}: {
  profile: SettingsProfile
  saving: boolean
  onSave: SettingsOnSave
}) {
  const { setMode } = useThemeMode()
  const { language, setLanguage, t, tInterpolate } = useLanguage()
  const m = useMessages(preferencesScreenMessages)

  /* What is saved now. The draft below starts from these and is compared with them. */
  const savedTimezone = profile?.timezone ?? ""
  const savedLang = (profile?.preferredLanguage ?? language) as LanguageCode
  const savedTheme = normalizeStoredTheme(profile?.themePreference ?? DEFAULT_THEME)
  /*
   * "" when no sport was ever chosen. It used to fall back to NFL, so the field claimed a choice nobody
   * made and saving the language wrote it to the profile.
   */
  const firstSport = profile?.preferredSports?.[0]
  const savedSport: SupportedSport | "" = isSupportedSport(firstSport) ? firstSport : ""

  const [timezone, setTimezone] = useState(savedTimezone)
  const [lang, setLang] = useState<LanguageCode>(savedLang)
  const [theme, setTheme] = useState<ThemeId>(savedTheme)
  const [defaultSport, setDefaultSport] = useState<SupportedSport | "">(savedSport)
  const [saveFailed, setSaveFailed] = useState(false)
  const savedFlash = useSavedFlash()

  const dirty =
    timezone !== savedTimezone || lang !== savedLang || theme !== savedTheme || defaultSport !== savedSport
  useUnsavedGuard(dirty)

  /*
   * The device's IANA zone, read after mount (Intl is client-only). Login already writes it to the
   * profile (SharedSessionBootstrapService), so it is often a zone the curated signup list does
   * not carry — see `timezoneOptions` below.
   */
  const [deviceTimezone, setDeviceTimezone] = useState<string | null>(null)
  useEffect(() => {
    try {
      setDeviceTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || null)
    } catch {
      setDeviceTimezone(null)
    }
  }, [])

  /*
   * Keyed on the saved VALUES, not on the profile object: every refetch hands back a new one, which
   * re-ran this effect and wiped unsaved edits to every field here.
   */
  useEffect(() => {
    setTimezone(savedTimezone)
    setLang(savedLang)
    setTheme(savedTheme)
    setDefaultSport(savedSport)
  }, [savedTimezone, savedLang, savedTheme, savedSport])

  /** Any edit makes the last save's result old news. */
  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    savedFlash.clear()
    setSaveFailed(false)
    set(value)
  }
  const editTimezone = edit(setTimezone)
  const editSport = edit(setDefaultSport)

  /*
   * ⚠ THE CURATED LIST IS 17 NORTH AMERICAN ZONES, BUT THE STORED VALUE CAN BE ANY ZONE. Login
   * saves the browser's zone, so a user in Europe/London had a value the <select> had no option
   * for: it rendered "Select timezone" while the local-time line under it showed London, and the
   * zone could never be picked again once changed. Any zone in play — the saved one, the one being
   * edited, the device's — gets an option of its own.
   */
  const timezoneOptions = (() => {
    const listed = new Set(SIGNUP_TIMEZONES.map((z) => z.value))
    const extra = [profile?.timezone, timezone, deviceTimezone].filter(
      (z, i, all): z is string => Boolean(z) && !listed.has(z as string) && all.indexOf(z) === i,
    )
    return [
      ...extra.map((value) => ({ value, label: `${value.split("/").pop()!.replace(/_/g, " ")} (${value})` })),
      ...SIGNUP_TIMEZONES.map(({ value, label }) => ({ value, label })),
    ]
  })()

  const resetDraft = () => {
    savedFlash.clear()
    setSaveFailed(false)
    setTimezone(savedTimezone)
    setLang(savedLang)
    setTheme(savedTheme)
    setDefaultSport(savedSport)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dirty || saving) return
    savedFlash.clear()
    setSaveFailed(false)
    /*
     * The default sport is the FIRST preferred sport, not the only one. This used to send
     * [defaultSport] alone, so saving Preferences quietly erased every other sport picked under
     * Profile. Keep the rest, in order, behind the new default.
     */
    const otherSports = (profile?.preferredSports ?? []).filter((s) => s !== defaultSport)
    const ok = await onSave({
      preferredLanguage: lang,
      timezone: timezone || null,
      themePreference: theme,
      ...(defaultSport ? { preferredSports: [defaultSport, ...otherSports] } : {}),
    })
    if (!ok) {
      setSaveFailed(true)
      return
    }
    savedFlash.flash()
    setMode(theme)
    setStoredTheme(theme)
    setLanguage(lang)
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("af_lang", lang)
      } catch {
        /* ignore */
      }
    }
  }

  const themeOptions: ThemeId[] = ["light", "dark", "legacy", "system"]

  return (
    <div className="nsx-screen">
      <h2 className="text-lg font-semibold">{t("settings.preferences.title")}</h2>

      {/* The four settings that wait for Save, and nothing else. */}
      <form onSubmit={handleSubmit} className="nsx-group">
        <section className="nsx-panel nsx-stack">
          <div>
            <h3 className="nsx-panel-title">{m.basicsTitle}</h3>
            <p className="nsx-panel-desc">{m.basicsDesc}</p>
          </div>

          <div className="nsx-field-grid">
            <div>
              <p className="ns-field-label">{t("settings.preferences.language")}</p>
              {/* SELECTABLE, not SUPPORTED: future-only languages (fr/ar) have zero bundled strings and
                  are not offered — see lib/i18n/constants. */}
              <ChoiceChips
                options={SELECTABLE_LANGUAGES.map((l) => ({ value: l, label: getLanguageOptionLabel(l) }))}
                value={lang}
                onChange={edit(setLang)}
                label={t("settings.preferences.languageToggleAria")}
                testId="settings-language-toggle"
              />
            </div>

            <div>
              <p id="settings-theme-label" className="ns-field-label">{t("settings.preferences.theme")}</p>
              <ChoiceChips
                options={themeOptions.map((id) => ({ value: id, label: t(`theme.${id}`) }))}
                value={theme}
                onChange={edit(setTheme)}
                labelledBy="settings-theme-label"
              />
              {theme === "system" ? (
                <p className="nsx-hint" style={{ marginTop: 8 }}>{t("settings.preferences.systemThemeHint")}</p>
              ) : null}
            </div>

            <div>
              <label htmlFor="settings-timezone" className="ns-field-label block">{t("settings.preferences.timezone")}</label>
              <select
                id="settings-timezone"
                value={timezone}
                onChange={(e) => editTimezone(e.target.value)}
                className="nsx-field"
              >
                <option value="">{t("settings.preferences.timezonePlaceholder")}</option>
                {timezoneOptions.map((z) => (
                  <option key={z.value} value={z.value}>{z.label}</option>
                ))}
              </select>
              {timezone ? (
                <p className="nsx-hint" style={{ marginTop: 8 }}>
                  {tInterpolate("settings.preferences.localTime", {
                    time: formatInTimezone(new Date(), timezone, undefined, lang),
                  })}
                </p>
              ) : null}
              {deviceTimezone && deviceTimezone !== timezone ? (
                <button
                  type="button"
                  onClick={() => editTimezone(deviceTimezone)}
                  className="ns-btn-ghost nsx-btn-sm"
                  style={{ marginTop: 10 }}
                  data-testid="settings-use-device-timezone"
                >
                  {tInterpolate("settings.preferences.useDeviceTimezone", { zone: deviceTimezone })}
                </button>
              ) : null}
            </div>

            <div>
              <label htmlFor="settings-default-sport" className="ns-field-label block">{t("settings.preferences.defaultSport")}</label>
              <select
                id="settings-default-sport"
                value={defaultSport}
                onChange={(e) => editSport(e.target.value ? normalizeToSupportedSport(e.target.value) : "")}
                className="nsx-field"
                aria-describedby="settings-default-sport-hint"
              >
                {savedSport ? null : <option value="">{m.noSport}</option>}
                {SUPPORTED_SPORTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <p id="settings-default-sport-hint" className="nsx-hint" style={{ marginTop: 8 }}>{m.sportHint}</p>
            </div>
          </div>
        </section>

        <div
          className="ns-savebar"
          data-pinned={dirty || savedFlash.saved || saveFailed ? "true" : undefined}
          data-testid="settings-preferences-savebar"
        >
          <p
            className="ns-savebar-msg"
            role="status"
            aria-live="polite"
            data-tone={saveFailed ? "error" : savedFlash.saved ? "saved" : undefined}
          >
            {saveFailed ? m.saveFailed : savedFlash.saved ? t("settings.preferences.saved") : dirty ? m.unsaved : ""}
          </p>
          {dirty ? (
            <button type="button" onClick={resetDraft} disabled={saving} className="ns-btn-ghost">
              {t("settings.actions.cancelChanges")}
            </button>
          ) : null}
          <button
            type="submit"
            disabled={saving || !dirty}
            className={dirty ? "ns-btn-primary" : "ns-btn-ghost"}
            data-testid="settings-preferences-save"
          >
            {saving ? t("settings.actions.saving") : t("settings.preferences.save")}
          </button>
        </div>
      </form>

      {/*
        Outside the form: each of these saves on its own, through its own endpoint. They used to sit
        inside it, above the Save button, which looked like it covered them and did not.
      */}
      <section className="nsx-group" aria-labelledby="preferences-group-auto">
        <h3 id="preferences-group-auto" className="nsx-eyebrow">{m.groupAuto}</h3>
        <details className="nsx-panel nsx-fold-panel" data-testid="settings-preferences-chimmy-fold">
          <summary>
            <span>{t("settings.preferences.chimmyFold")}</span>
            <ChevronDown className="nsx-fold-caret" aria-hidden="true" />
          </summary>
          <div className="nsx-fold-panel-body">
            <ChimmyVoiceSettingsCard />
            <ChimmyPreferencesCard />
            <AutoCoachSettingsCard />
          </div>
        </details>

        {/* Favorite / hide / order the universal My Team view's leagues. */}
        <LeagueListPreferencesCard />

        {/* A manager's own skin (AF Pro). */}
        <PersonalSkinCard />
      </section>
    </div>
  )
}
