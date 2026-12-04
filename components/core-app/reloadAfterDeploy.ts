'use client'

import { reloadOntoNewVersion } from '@/lib/core-app/deployGuard'
import { musicBus } from '@/components/app-music/musicBus'
import { hasUnsavedWork } from '@/lib/core-app/unsavedWork'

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
  return yt == null && appleNow == null && !hasUnsavedWork()
}

export function reloadIfNewVersion(): void {
  void reloadOntoNewVersion({ canInterrupt: canInterruptForReload }).catch(() => {})
}
