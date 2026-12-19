/**
 * PostHog's heavy add-ons wait for the visitor (2026-12-12, the owner's call): session recording, surveys,
 * chat ("conversations") and dead-click capture start at the first tap, key press, scroll or wheel, or
 * 10 seconds after PostHog itself starts, whichever is first. Page views and events are unchanged.
 *
 * 🛑 WHY. Measured on the live site (throttled phone, ad tags blocked): with the add-ons, the home page was
 * blocked for ~3.0–3.4 s and sign-in for ~2.6–3.5 s; without them, ~0.7 s and ~1.3 s. They are ~380 KB
 * (recorder, surveys, chat, dead clicks) plus the recorder's first full snapshot of the page, and
 * posthogDeferredStart's after-load start alone still left all of that inside the window PageSpeed
 * measures. The cost accepted: a visitor who never touches the page and leaves within 10 seconds has
 * no replay.
 *
 * ⚠ HOW EACH ONE IS TURNED ON AGAIN, read from posthog-js 1.422.5 — they differ:
 *  - Recording: off via `disable_session_recording`. The project's setting is still stored while it is
 *    off, and `set_config` restarts it.
 *  - Dead clicks: a boolean `capture_dead_clicks` overrides the project setting, so it is DELETED (not
 *    set to undefined: `set_config` skips undefined values) and the project setting decides again.
 *  - Surveys and chat: each reads the project settings once, when they arrive, and skips them while
 *    switched off — re-enabling alone never loads them. So the settings are replayed to them, read from
 *    `window._POSTHOG_REMOTE_CONFIG[token]`, where PostHog's `/array/<token>/config.js` puts them (the
 *    path the live site takes). NOT from PostHog's own cache (`_lastRemoteConfig` in its source): the
 *    shipped build renames private fields, so that name does not exist in production. If the settings
 *    have not arrived yet, nothing needs replaying: they load normally when they do. If PostHog fell
 *    back to its JSON config instead, the global is absent and surveys and chat stay off for the page.
 * __tests__/analytics/posthog-add-ons.test.ts runs this against the real posthog-js, so an upgrade
 * that changes any of it fails there.
 */
/** Spread into `posthog.init`: the add-ons start switched off. */
export const ADD_ONS_OFF_AT_START = {
  disable_session_recording: true,
  disable_surveys: true,
  disable_conversations: true,
  capture_dead_clicks: false,
} as const

/** What counts as the visitor doing something. */
export const ADD_ON_START_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const

/** Start them anyway after this long, for a visitor who reads without touching anything. */
export const ADD_ON_FALLBACK_MS = 10_000

type RemoteConfigListener = { onRemoteConfig?: (result: unknown) => void }
type AddOnClient = {
  config: Record<string, unknown> & { token?: string }
  set_config: (config: Record<string, unknown>) => void
  surveys?: RemoteConfigListener
  conversations?: RemoteConfigListener
}

/** The project settings PostHog's config.js left on the page, in the shape its add-ons take. */
function projectSettings(token: string | undefined, win: Window): { ok: true; config: unknown } | null {
  if (!token) return null
  const all = (win as unknown as { _POSTHOG_REMOTE_CONFIG?: Record<string, { config?: unknown }> })._POSTHOG_REMOTE_CONFIG
  const config = all?.[token]?.config
  return config && typeof config === 'object' ? { ok: true, config } : null
}

/**
 * Turn the add-ons on, each as PostHog would have at load with the project's settings. Takes any PostHog
 * instance (the class, or the interface its `loaded` callback passes); it reads only the fields below.
 */
export function turnOnAddOns(client: object, win: Window = window): void {
  const c = client as unknown as AddOnClient
  delete c.config.capture_dead_clicks
  c.set_config({ disable_session_recording: false, disable_surveys: false, disable_conversations: false })
  const settings = projectSettings(c.config.token, win)
  if (!settings) return
  for (const addOn of [c.surveys, c.conversations]) {
    try {
      addOn?.onRemoteConfig?.(settings)
    } catch {
      // Analytics must never break the page.
    }
  }
}

/**
 * Run `start` once, at the visitor's first interaction or after `fallbackMs`. Listens on the window in the
 * capture phase, so a scroll inside any element counts. Returns a cancel function.
 */
export function onFirstInteraction(start: () => void, win: Window = window, fallbackMs = ADD_ON_FALLBACK_MS): () => void {
  let done = false
  const options: AddEventListenerOptions = { capture: true, passive: true }
  const stopListening = () => {
    clearTimeout(timer)
    for (const type of ADD_ON_START_EVENTS) win.removeEventListener(type, fire, options)
  }
  const fire = () => {
    if (done) return
    done = true
    stopListening()
    try {
      start()
    } catch {
      // Analytics must never break the page.
    }
  }
  const timer = setTimeout(fire, fallbackMs)
  for (const type of ADD_ON_START_EVENTS) win.addEventListener(type, fire, options)
  return () => {
    done = true
    stopListening()
  }
}

/** iOS browsers use WebKit too. Chromium reports AppleWebKit for compatibility. */
export function needsWebKitReplayWorkaround(ua: string): boolean {
  return /AppleWebKit\//i.test(ua) && !/(?:Chrome|Chromium|HeadlessChrome)\//i.test(ua)
}
