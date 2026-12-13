'use client'

import { reloadOntoNewVersion } from '@/lib/core-app/deployGuard'
import { musicBus } from '@/components/app-music/musicBus'
import { hasUnsavedWork } from '@/lib/core-app/unsavedWork'
import { isChunkLoadError, recoverFromChunkError } from '@/lib/core-app/chunkLoadRecovery'

/** Uncontrolled inputs can remain dirty after a blur or app switch. Controlled editors register their own holds. */
function hasEditedField(): boolean {
  if (typeof document === 'undefined') return false
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select')
  return Array.from(fields).some(field => {
    if (field.disabled) return false
    if (field instanceof HTMLSelectElement) {
      const options = Array.from(field.options)
      if (!field.multiple && !options.some(o => o.defaultSelected)) return field.selectedIndex > 0
      return options.some(o => o.selected !== o.defaultSelected)
    }
    if (field instanceof HTMLInputElement) {
      if (['hidden', 'button', 'submit', 'reset', 'image'].includes(field.type)) return false
      if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked
    }
    return field.value !== field.defaultValue
  })
}

/** The focused field still holds text the reader typed: a reload would throw it away. */
function focusedFieldHoldsText(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement
  if (el instanceof HTMLTextAreaElement) return el.value.trim().length > 0
  if (el instanceof HTMLInputElement) {
    const skip = ['hidden', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image']
    return !skip.includes(el.type) && el.value.trim().length > 0
  }
  return el instanceof HTMLElement && el.isContentEditable && (el.textContent ?? '').trim().length > 0
}

/**
 * A screen just broke. If a newer build is out, load it, once (deployGuard's cooldown).
 *
 * 🛑 ONE ERROR SURFACE HAD THIS AND THREE DID NOT (2026-12-04). `CoreScreenErrorBoundary` reloaded
 * onto the new build; the /core segment `error.tsx`, `app/error.tsx` and `global-error.tsx` showed
 * a panel whose "Try again" cannot fix it. The owner opened Notifications in the installed PC app
 * one minute after a deploy (22:29:32 live, 22:30:36 click): the server built the page in 4 s with
 * no error, the tab's old JavaScript could not load the new screen, and it crashed. A plain reload
 * fixed it. Every error surface calls this now, so the reload does not depend on which boundary
 * happens to catch the failure.
 *
 * Not while music is playing or a form holds unsaved work: a reload would destroy either, and the
 * panel's own button is there for when the reader chooses.
 */
export function canInterruptForReload(): boolean {
  const { yt, appleNow } = musicBus.getSnapshot()
  return yt == null && appleNow == null && !hasUnsavedWork() && !focusedFieldHoldsText() && !hasEditedField()
}

export function reloadIfNewVersion(): void {
  void reloadOntoNewVersion({ canInterrupt: canInterruptForReload }).catch(() => {})
}

/**
 * What every error surface calls. A failed chunk reloads at once (lib/core-app/chunkLoadRecovery),
 * without waiting on the version marker; anything else reloads only if a newer build is out.
 */
export function recoverFromBoundaryError(error: unknown): void {
  if (isChunkLoadError(error)) {
    recoverFromChunkError({ canInterrupt: canInterruptForReload })
    return
  }
  reloadIfNewVersion()
}

/** The error panels' primary button: a full reload onto whatever build the server has now. */
export function hardReload(): void {
  window.location.reload()
}
