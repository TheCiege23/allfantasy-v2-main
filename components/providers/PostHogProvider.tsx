'use client'

import posthog from 'posthog-js'
import { PostHogProvider } from 'posthog-js/react'
import { useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { appPlatformProperties } from '@/lib/platform/appPlatform'
import { afterRoomPaint } from '@/lib/analytics/afterRoomPaint'
import { holdCallsUntilLoaded } from '@/lib/analytics/posthogDeferredStart'
import { needsWebKitReplayWorkaround, ADD_ONS_OFF_AT_START, onFirstInteraction, turnOnAddOns } from '@/lib/analytics/posthogAddOns'

/**
 * Reads the authenticated session and calls posthog.identify() so that page
 * refreshes and tab re-opens keep the current user identified.
 * Must be rendered inside next-auth's SessionProvider.
 */
export function PostHogUserIdentifier() {
  // useSession() can be undefined (outside SessionProvider, or a mocked module in
  // tests). Analytics must never crash the provider tree, so read it defensively.
  const session = useSession()?.data
  const userId = (session?.user as { id?: string } | undefined)?.id

  useEffect(() => {
    if (!userId) return
    posthog.identify(userId, {
      email: session?.user?.email ?? undefined,
      name: session?.user?.name ?? undefined,
    })
  }, [userId, session?.user?.email, session?.user?.name])

  return null
}

/**
 * Wraps the application with the PostHog JS SDK.
 * Initialisation is deferred to a useEffect so the browser-only SDK is never
 * evaluated during server-side rendering.
 *
 * ⚡ AND IT WAITS FOR THE PAGE TO FINISH LOADING (2026-12-11): init, the remote config and the
 * session recorder no longer compete with the page on a phone. Calls made before then are held and
 * replayed — posthog-js drops them otherwise. See lib/analytics/posthogDeferredStart.
 *
 * ⚡ AND THE HEAVY ADD-ONS WAIT FOR THE VISITOR (2026-12-12): session recording, surveys, chat and
 * dead-click capture start at the first tap, key press or scroll, or 10 s after PostHog starts. See
 * lib/analytics/posthogAddOns.
 *
 * PostHogUserIdentifier must be placed as a descendant of next-auth's
 * SessionProvider (see AppProviders.tsx).
 */
export function PHProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
    if (!token) {
      /*
       * ⚠ console.WARN, NOT console.ERROR — AND THE DIFFERENCE IS NOT COSMETIC.
       *
       * This is a developer nag about an optional analytics token, fired on every
       * page load in every non-production environment. As a console.error it was
       * indistinguishable from an application crash to anything reading the console,
       * and three e2e specs assert exactly that — `create-league-g30-simple-flow`,
       * `create-league-g31-video-tiles` (x3) and `league-story-creator-click-audit`
       * collect `msg.type() === 'error'` and require the list to be empty. All four
       * tests failed on this line and nothing else, on every CI run, for a config
       * value CI is not supposed to set.
       *
       * The cost of that is worse than the four red tests: a "no runtime errors"
       * check that is ALWAYS red cannot report the crash it exists to catch, so it
       * gets read as noise. Warning keeps the nag visible to a developer and lets
       * the assertion mean something again.
       */
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or ' +
            'un-configured, this causes events to be silently missed. This error stops ' +
            'appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured'
        )
      }
      return
    }
    if ((posthog as unknown as { __loaded?: boolean }).__loaded) return
    const hold = holdCallsUntilLoaded(posthog)
    return afterRoomPaint(() => {
      try {
        startPostHog(token, hold)
      } catch {
        // Analytics must never break the page; put the real methods back so calls do not pile up.
        hold.restore()
      }
    })
  }, [])

  return <PostHogProvider client={posthog}>{children}</PostHogProvider>
}

function startPostHog(token: string, hold: ReturnType<typeof holdCallsUntilLoaded>) {
  posthog.init(token, {
    api_host: '/ingest',
    ui_host: 'https://us.posthog.com',
    defaults: '2026-01-30',
    capture_exceptions: true,
    // Session replays must not carry the browser console. The PostHog project has
    // console-log recording ON, and a set client value wins over it
    // (_isConsoleLogCaptureEnabled: client ?? server), so this is the one switch.
    // Anything a component logs (ids, emails, API payloads) would otherwise ship to a
    // third party inside the replay. Inputs are masked by the project's replay settings
    // (maskAllInputs), and the Privacy Policy discloses recordings under 2.2.
    enable_recording_console_log: false,
    // WebKit can reject gzip Blob reads during navigation. Avoid per-event
    // compression there while retaining replay and HTTP request compression.
    ...(needsWebKitReplayWorkaround(navigator.userAgent)
      ? { session_recording: { compress_events: false } }
      : {}),
    debug: process.env.NODE_ENV === 'development',
    // Recording, surveys, chat and dead clicks start later: onFirstInteraction below.
    ...ADD_ONS_OFF_AT_START,
    // Label every event as iOS app / Android app / web, so app usage can be split
    // from browser usage (both apps are this website in a native shell).
    // Order matters: real methods back, the platform label on, THEN the held calls — so the
    // replayed events carry app_platform like every other event.
    loaded: (ph) => {
      hold.restore()
      ph.register(appPlatformProperties())
      hold.replay()
      onFirstInteraction(() => turnOnAddOns(ph))
    },
  })
}
