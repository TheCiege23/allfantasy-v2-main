import { RELOAD_STAMP_KEY as CHUNK_RELOAD_STAMP_KEY, RELOAD_COOLDOWN_MS } from './reloadCooldown'

/**
 * A chunk of JavaScript or CSS failed to load: reload once, at once — or, if a reload would lose
 * something, show "AllFantasy updated. Tap to refresh." instead of an error panel.
 *
 * 🛑 THE FAILURE (2026-12-12). A reader closes the app and reopens it after a deploy. The page they
 * come back to still runs the previous build, and the first screen it lazy-loads asks for that
 * build's hashed chunk. When the server no longer has it, webpack rejects with `ChunkLoadError`
 * and the reader got the error panel. A plain reload fixes it every time, because the reload
 * loads the build whose chunks the server does have.
 *
 * Unlike `reloadOntoNewVersion` this does NOT ask `/api/af-debug/sha` first. A failed chunk is
 * itself the evidence: the tab's build and the server's files disagree, and only a reload can
 * reconcile them. Waiting on a marker read is how the old path ended on a panel when that read
 * failed mid-swap.
 *
 * ⚠ THE COOLDOWN STOPS A LOOP. If the reload lands on a build that also fails, a second automatic
 * reload inside RELOAD_COOLDOWN_MS is refused and the banner shows instead. The stamp lives in
 * sessionStorage so it survives the reload it guards; with no storage, nothing reloads
 * automatically — a banner is better than a loop nobody can stop.
 */

const CHUNK_ERROR_PATTERNS: RegExp[] = [
  /Loading chunk [\w./-]+ failed/i,
  /Loading CSS chunk [\w./-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
]

/** True for the errors a stale build produces when its lazy files are gone. */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false
  const e = error as { name?: unknown; message?: unknown }
  if (e.name === 'ChunkLoadError') return true
  const message = typeof e.message === 'string' ? e.message : typeof error === 'string' ? error : ''
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(message))
}

/** A `<script>` or stylesheet `<link>` from this site's build that failed to load. */
export function isBuildAssetElement(target: unknown): boolean {
  if (typeof window === 'undefined' || !target || typeof target !== 'object') return false
  const el = target as { tagName?: unknown; src?: unknown; href?: unknown; rel?: unknown }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  const url = tag === 'SCRIPT' ? el.src : tag === 'LINK' && el.rel === 'stylesheet' ? el.href : null
  if (typeof url !== 'string' || !url) return false
  try {
    const parsed = new URL(url, window.location.href)
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/_next/static/')
  } catch {
    return false
  }
}

export { CHUNK_RELOAD_STAMP_KEY, RELOAD_COOLDOWN_MS }

let bannerVisible = false
const listeners = new Set<() => void>()

export function isUpdateBannerVisible(): boolean {
  return bannerVisible
}

export function showUpdateBanner(): void {
  if (bannerVisible) return
  bannerVisible = true
  for (const l of listeners) l()
}

export function hideUpdateBanner(): void {
  if (!bannerVisible) return
  bannerVisible = false
  for (const l of listeners) l()
}

export function subscribeUpdateBanner(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export type ChunkRecovery = 'reloading' | 'banner'

/**
 * Recover from a failed chunk. `canInterrupt` says whether a reload would lose anything (music,
 * unsaved work, typed text). Returns what it did.
 */
export function recoverFromChunkError(opts: {
  canInterrupt: () => boolean
  reload?: () => void
  now?: () => number
}): ChunkRecovery {
  if (typeof window === 'undefined') return 'banner'
  const now = (opts.now ?? Date.now)()
  if (!opts.canInterrupt()) {
    showUpdateBanner()
    return 'banner'
  }
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_STAMP_KEY) ?? 0)
    if (Number.isFinite(last) && now - last < RELOAD_COOLDOWN_MS) {
      showUpdateBanner()
      return 'banner'
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STAMP_KEY, String(now))
  } catch {
    showUpdateBanner()
    return 'banner'
  }
  ;(opts.reload ?? (() => window.location.reload()))()
  return 'reloading'
}

/** Test seam. */
export function __resetChunkRecoveryForTests(): void {
  bannerVisible = false
  listeners.clear()
}
