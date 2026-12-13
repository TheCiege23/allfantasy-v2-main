"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { canInterruptForReload, hardReload } from "@/components/core-app/reloadAfterDeploy"
import {
  hideUpdateBanner,
  isBuildAssetElement,
  isChunkLoadError,
  isUpdateBannerVisible,
  recoverFromChunkError,
  subscribeUpdateBanner,
} from "@/lib/core-app/chunkLoadRecovery"

/**
 * App-wide: a lazy file from a previous build failed to load → reload once, at once; or, when a
 * reload would lose music, unsaved work or typed text, a quiet "AllFantasy updated. Tap to
 * refresh." banner instead of an error panel. Rules in lib/core-app/chunkLoadRecovery.ts.
 *
 * ⚡ STATICALLY IMPORTED IN THE ROOT LAYOUT, NOT `dynamic()`. A recovery handler that is itself a
 * lazy chunk would be the first file to 404 on the stale tab it exists to rescue. It is a few
 * hundred bytes and renders nothing until it is needed.
 *
 * Catches the three ways a chunk failure surfaces outside a React error boundary:
 *   - `unhandledrejection` — a rejected `import()` (webpack's ChunkLoadError) nobody awaited
 *   - `error` on window — an uncaught ChunkLoadError thrown from a callback
 *   - `error` in the CAPTURE phase — a <script>/<link rel=stylesheet> from /_next/static that
 *     404'd (resource errors do not bubble, so only a capturing listener sees them)
 * Failures inside a boundary are handled there (recoverFromBoundaryError in each error panel).
 */
const DEFAULT_BOTTOM = "calc(16px + env(safe-area-inset-bottom, 0px))"

function bannerBottomOffset(): string {
  const bar = document.querySelector<HTMLElement>(".af-tabbar")
  if (!bar) return DEFAULT_BOTTOM
  const rect = bar.getBoundingClientRect()
  const style = window.getComputedStyle(bar)
  const shown = rect.height > 0 && style.display !== "none" && style.visibility !== "hidden"
  // Only a bar pinned to the bottom of the viewport is in the way.
  if (!shown || rect.bottom < window.innerHeight - 4) return DEFAULT_BOTTOM
  return `${Math.round(window.innerHeight - rect.top + 12)}px`
}

export function ChunkErrorRecovery() {
  const visible = useSyncExternalStore(subscribeUpdateBanner, isUpdateBannerVisible, () => false)

  useEffect(() => {
    let handled = false
    const recover = () => {
      if (handled) return
      handled = true
      if (recoverFromChunkError({ canInterrupt: canInterruptForReload }) === "banner") handled = false
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      if (isChunkLoadError(event.reason)) recover()
    }
    const onError = (event: Event) => {
      if (event instanceof ErrorEvent) {
        if (isChunkLoadError(event.error) || isChunkLoadError(event.message)) recover()
        return
      }
      if (isBuildAssetElement(event.target)) recover()
    }
    window.addEventListener("unhandledrejection", onRejection)
    window.addEventListener("error", onError, true)
    return () => {
      window.removeEventListener("unhandledrejection", onRejection)
      window.removeEventListener("error", onError, true)
    }
  }, [])

  // On a phone inside /core the tab bar owns the bottom edge; sit 12px above it rather than on it.
  // Measured when the banner appears: the shared --af-tabbar-height token is set on :root on every
  // page, including the ones with no tab bar.
  const [bottom, setBottom] = useState(DEFAULT_BOTTOM)
  useEffect(() => {
    if (!visible) return
    setBottom(bannerBottomOffset())
  }, [visible])

  if (!visible) return null
  return (
    <div
      role="status"
      data-testid="af-update-banner"
      style={{
        position: "fixed",
        left: "50%",
        bottom,
        transform: "translateX(-50%)",
        zIndex: 2147483000,
        display: "flex",
        alignItems: "center",
        gap: 10,
        maxWidth: "calc(100vw - 24px)",
        padding: "8px 8px 8px 14px",
        borderRadius: 12,
        border: "1px solid var(--border, rgba(255,255,255,0.14))",
        background: "var(--panel, #0f172a)",
        color: "var(--text, #e2e8f0)",
        boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
        fontSize: 14,
        lineHeight: 1.3,
      }}
    >
      <span>AllFantasy updated.</span>
      <button
        type="button"
        onClick={hardReload}
        style={{
          minHeight: 44,
          padding: "0 14px",
          borderRadius: 10,
          border: "none",
          // Fixed, not --accent: one theme's accent is a pink white text cannot read on (3.3:1).
          background: "#2563EB",
          color: "#fff",
          fontWeight: 700,
          fontSize: 14,
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        Tap to refresh
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={hideUpdateBanner}
        style={{
          minWidth: 44,
          minHeight: 44,
          border: "none",
          background: "transparent",
          color: "var(--muted, #94a3b8)",
          fontSize: 20,
          cursor: "pointer",
        }}
      >
        ×
      </button>
    </div>
  )
}

export default ChunkErrorRecovery
