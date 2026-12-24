"use client"

import { useEffect } from "react"
import { defineMessages } from "@/lib/i18n/messages"

/**
 * Unsaved edits on a Settings tab, and the one question asked before they are thrown away.
 *
 * Profile, Preferences and Notifications each hold a DRAFT until Save. Opening another tab (or the
 * hub) unmounts the section, and the draft went with it without a word — on a phone the Save bar is
 * pinned to the bottom of the screen and the tab strip is at the top, so it was easy to do.
 *
 * A section calls `useUnsavedGuard(dirty)`. The chrome asks `hasUnsavedSettings()` before it switches
 * (SettingsChrome), and the browser asks on a reload or a closed tab (`beforeunload`).
 *
 * Module state rather than context on purpose: the sections are rendered as `children` of the chrome
 * by two different hosts (SettingsApp and the /e2e harness), and a registry both sides import needs no
 * provider in either.
 */
const dirtySources = new Set<symbol>()

export function hasUnsavedSettings(): boolean {
  return dirtySources.size > 0
}

export function useUnsavedGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return
    const key = Symbol("settings-draft")
    dirtySources.add(key)
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Chrome still needs returnValue set to show its own "Leave site?" prompt.
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => {
      dirtySources.delete(key)
      window.removeEventListener("beforeunload", onBeforeUnload)
    }
  }, [dirty])
}

export const unsavedGuardMessages = defineMessages({
  en: {
    title: "Leave without saving?",
    body: "You have changes on this tab that haven’t been saved. Leaving now discards them.",
    discard: "Discard changes",
    stay: "Keep editing",
  },
  es: {
    title: "¿Salir sin guardar?",
    body: "Tienes cambios en esta pestaña que no se han guardado. Si sales ahora, se descartan.",
    discard: "Descartar cambios",
    stay: "Seguir editando",
  },
})
