"use client"

import React, { useCallback, useEffect, useState } from "react"
import { useOptionalSession } from "@/components/auth/useOptionalSession"
import { useOptionalThemeMode } from "./ThemeProvider"
import { getNextTheme, THEME_IDS, type ThemeId } from "@/lib/theme"
import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"
import "./mode-toggle.css"

/**
 * The display-mode control.
 *
 * `variant="picker"` shows all four settings at once (Light / Dark / AF Legacy / System) as a radio
 * group, with the chosen one marked — the account menu on /core uses it. The default stays the
 * compact one-button cycle for tight spots (the floating pill, the World Cup bracket headers).
 *
 * ⚠ BOTH NAME THE SETTING, NOT THE PAINT. The cycle button used to read <html data-mode>, so on System
 * it said "DARK" (or "LIGHT") — the mode System happened to resolve to — and nobody could tell System
 * was chosen. The label is the stored setting now; what System resolves to is the theme's business.
 *
 * 🛑 NOTHING SETTING-DEPENDENT RENDERS BEFORE MOUNT (2026-12-04). The server cannot read the stored
 * setting, so it rendered the default ("Dark"); the browser's first render read the real one ("Light"),
 * and `suppressHydrationWarning` told React to keep the server's text and attributes rather than fix
 * them. React then believed the DOM said "Light", so nothing ever corrected it: with Light or AF Legacy
 * chosen the pill read "Dark" (and data-mode-setting="dark") until the setting changed. System only
 * looked right because its restore changes the state after mount. Both variants now render a neutral,
 * identical first pass on server and client, and the real setting once mounted.
 *
 * `icon` puts a sign before the cycle button's words, so a page with a tight bar can hide the words
 * (`[data-mode-words]`) on a phone. The accessible name does not change.
 *
 * The cycle button names what a tap does ("Switch to Dark"); its accessible name still leads with the
 * current setting, so the setting is never lost — it is only no longer the visible word.
 */
function withIcon(words: string) {
  return (
    <>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
      </svg>
      <span data-mode-words="">{words}</span>
    </>
  )
}

export function ModeToggle(props: { className?: string; variant?: "cycle" | "picker"; icon?: boolean }) {
  const { data: session } = useOptionalSession()
  // Optional, like the session and language hooks beside it: rendered without a ThemeProvider
  // (tests, isolated renders) it shows the document's mode instead of throwing.
  const { mode, setMode } = useOptionalThemeMode()
  const { t, tInterpolate } = useOptionalLanguage()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const choose = useCallback(
    (next: ThemeId) => {
      setMode(next)
      if (session?.user) {
        fetch("/api/user/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ themePreference: next }),
        }).catch(() => {})
      }
    },
    [setMode, session?.user],
  )

  if (props.variant === "picker") {
    return (
      <div
        role="radiogroup"
        aria-label={t("theme.selectorTitle")}
        className={`af-mode-picker${props.className ? ` ${props.className}` : ""}`}
        data-testid="mode-picker"
      >
        {THEME_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mounted && mode === id}
            onClick={() => choose(id)}
            className="af-mode-picker-option"
            data-mode-option={id}
          >
            {t(`theme.${id}`)}
          </button>
        ))}
      </div>
    )
  }

  if (!mounted) {
    // Server and first client render agree on this exactly; the real setting follows on mount.
    return (
      <button
        type="button"
        className={props.className ?? "rounded-xl border px-3 py-2 text-sm font-semibold active:scale-[0.98] transition"}
        style={{ color: "var(--text)", borderColor: "var(--border)", background: "var(--panel)" }}
        aria-label={t("theme.selectorTitle")}
        disabled
      >
        {props.icon ? withIcon(t("theme.selectorTitle")) : t("theme.selectorTitle")}
      </button>
    )
  }

  const label = t(`theme.${mode}`)
  const nextLabel = t(`theme.${getNextTheme(mode)}`)
  const words = tInterpolate("theme.switchShort", { label: nextLabel })
  const title = `${tInterpolate("theme.current", { label })} · ${tInterpolate("theme.ariaSwitch", { label: nextLabel })}`

  return (
    <button
      type="button"
      onClick={() => choose(getNextTheme(mode))}
      className={
        props.className ??
        "rounded-xl border px-3 py-2 text-sm font-semibold active:scale-[0.98] transition"
      }
      style={{
        color: "var(--text)",
        borderColor: "var(--border)",
        background: "var(--panel)",
      }}
      title={title}
      aria-label={title}
      data-mode-setting={mode}
    >
      {props.icon ? withIcon(words) : words}
    </button>
  )
}
