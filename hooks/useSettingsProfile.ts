"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { useSession } from "next-auth/react"
import { dispatchStateRefreshEvent } from "@/lib/state-consistency/state-events"
import type { UserProfileForSettings, ProfileUpdatePayload } from "@/lib/user-settings/types"

const REQUEST_TIMEOUT_MS = 12_000

async function fetchJsonWithTimeout(
  input: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    const data = await response.json().catch(() => ({}))
    return { ok: response.ok, status: response.status, data }
  } catch {
    // status 0: no response at all (offline, timeout) — distinct from a server answer.
    return { ok: false, status: 0, data: {} }
  } finally {
    window.clearTimeout(timeoutId)
  }
}

/** What one round of /api/user/settings, then /api/user/profile, found. */
type ProfileLoad = {
  profile: UserProfileForSettings | null
  /** /api/user/settings answered 401: the reliable signed-out signal (see below). */
  signedOut: boolean
  /** The server's own error text, when nothing usable came back and it gave one. */
  serverError: string | null
}

async function loadProfileFromServer(): Promise<ProfileLoad> {
  const settingsResult = await fetchJsonWithTimeout("/api/user/settings", {
    cache: "no-store",
  })
  if (settingsResult.ok && settingsResult.data?.profile?.userId) {
    return { profile: settingsResult.data.profile as UserProfileForSettings, signedOut: false, serverError: null }
  }

  const profileResult = await fetchJsonWithTimeout("/api/user/profile", {
    cache: "no-store",
  })
  if (profileResult.ok && profileResult.data?.userId) {
    return { profile: profileResult.data as UserProfileForSettings, signedOut: false, serverError: null }
  }

  // Nothing usable came back. /api/user/settings answers a signed-out session with 401, while
  // /api/user/profile answers it with a 200 and no user — so the 401 is the reliable signal.
  const signedOut = settingsResult.status === 401
  const serverError =
    typeof profileResult.data?.error === "string"
      ? profileResult.data.error
      : typeof settingsResult.data?.error === "string" && !signedOut
        ? settingsResult.data.error
        : null
  return { profile: null, signedOut, serverError }
}

/*
 * 🛑 ONE LOAD FOR THE PAGE, NOT ONE PER COMPONENT (2026-12-22).
 *
 * Every instance of this hook used to fetch on mount, and `useUserTimezone` puts this hook in 38
 * components, several of them drawn once per row. Find a League renders a `FindLeagueCard` per
 * league and each card asked for the viewer's timezone, so a signed-out visitor's page fired two
 * requests per card (the 401 from /api/user/settings, then /api/user/profile) and fired them all
 * again on every filter change, because the cards remount.
 *
 * Measured from the nightly Playwright trace of that page (run 50920699299): 48 requests to
 * /api/user/settings inside 1.5 s of load, with the English dictionary chunk and nine other lazy
 * chunks queued behind them and never served. The browser sends a `fetch` ahead of a lazily
 * imported script, so the chunks starved for as long as cards kept mounting, and every string the
 * cards read from the dictionary stayed empty ("Join", "View", the seats line).
 *
 * So instances that mount close together share one load. An explicit `fetchProfile()` (after a
 * save, on window refocus) always asks the server again, and what it finds becomes the shared
 * answer for whoever mounts next.
 */
const SHARED_LOAD_MAX_AGE_MS = 10_000

type SharedLoad = {
  viewer: Viewer
  promise: Promise<ProfileLoad>
  startedAt: number
  /** Set once the load settles; undefined while it is in flight. */
  result?: ProfileLoad
}

/** What the client's own session says about the viewer; `signedIn` is null until it is known. */
type Viewer = { signedIn: boolean | null; userId: string | null }

let sharedLoad: SharedLoad | null = null

function startLoad(viewer: Viewer): SharedLoad {
  const entry: SharedLoad = { viewer, promise: loadProfileFromServer(), startedAt: Date.now() }
  sharedLoad = entry
  void entry.promise.then((result) => {
    entry.result = result
    // A load that reached nobody (offline, a timeout, a 5xx) is not an answer: the next mount asks
    // again. A 401 IS an answer, and the one a page full of signed-out cards must not re-ask.
    if (!result.profile && !result.signedOut && sharedLoad === entry) sharedLoad = null
  })
  return entry
}

function reusable(entry: SharedLoad | null, viewer: Viewer): entry is SharedLoad {
  if (!entry || viewer.signedIn === null) return false
  if (entry.viewer.signedIn !== viewer.signedIn || entry.viewer.userId !== viewer.userId) return false
  if (Date.now() - entry.startedAt >= SHARED_LOAD_MAX_AGE_MS) return false
  const found = entry.result
  if (found?.profile) {
    // Never hand a profile to a viewer the session says is signed out, or is somebody else.
    if (viewer.signedIn === false) return false
    if (viewer.userId && viewer.userId !== found.profile.userId) return false
  }
  return true
}

/** Tests only: forget the shared load, so each test starts from a cold page. */
export function __resetSharedProfileLoadForTests(): void {
  sharedLoad = null
}

export function useSettingsProfile() {
  const { data: session, status, update: updateSession } = useSession()
  const sessionId = (session?.user as { id?: unknown } | undefined)?.id
  const sessionUserId = typeof sessionId === "string" ? sessionId : null
  /*
   * ⚠ next-auth SAYS "loading" IN TWO DIFFERENT SITUATIONS, and only one of them means "viewer
   * unknown". Before the first session answer there is no session at all. But `update()` — which every
   * successful save calls — also flips the status to "loading" for the length of its two requests,
   * and the session it already had is still there. Reading the bare status made each save look like
   * a change of viewer: the profile was hidden, SettingsApp swapped the whole page for its full-screen
   * loader, and when the status came back the save found a "different" viewer and answered false. So
   * the data was stored, the page flashed, and nothing ever said "Saved".
   *
   * A session that is still held while "loading" is the same signed-in viewer.
   */
  const signedIn: boolean | null =
    status === "authenticated" ? true : status === "unauthenticated" ? false : sessionUserId ? true : null
  const userId = signedIn ? sessionUserId : null
  const viewer = useMemo<Viewer>(() => ({ signedIn, userId }), [signedIn, userId])
  /** Still waiting for the FIRST session answer — the only "loading" that has nobody to load for. */
  const awaitingSession = status === "loading" && signedIn === null
  // Hide the previous viewer's state during render, before effects run. A new visit to
  // the same account also gets a new token, so an older request cannot win an A/B/A race.
  const [owner, setOwner] = useState(viewer)
  const active = useRef<Viewer | null>(null)
  const request = useRef(0)
  const [profile, setProfile] = useState<UserProfileForSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /*
   * The last profile that loaded, readable from inside fetchProfile (which is stable for this viewer).
   * A REFETCH never replaces it with nothing: Connected Accounts refetches on window focus, and a
   * null here makes SettingsApp swap the whole page for its full-screen error. Two paths did that:
   * a failed request, and a 200 from /api/user/profile with no userId — which is what it answers a
   * signed-out session or an empty snapshot with. Now both keep the page and say why inline.
   */
  const profileRef = useRef<UserProfileForSettings | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)

  const applyLoad = useCallback(async (entry: SharedLoad) => {
    const id = ++request.current
    setLoading(true)
    setError(null)
    try {
      const found = await entry.promise
      if (id !== request.current || active.current !== viewer) return
      if (found.profile) {
        if (viewer.signedIn === false || (viewer.signedIn && found.profile.userId !== viewer.userId)) {
          profileRef.current = null
          setProfile(null)
          setSessionExpired(true)
          return
        }
        profileRef.current = found.profile
        setProfile(found.profile)
        setSessionExpired(false)
        return
      }

      if (found.signedOut) setSessionExpired(true)

      if (profileRef.current) {
        setError(
          found.signedOut
            ? "Your session has expired. Sign in again to keep changing your settings."
            : "Couldn't refresh your settings just now — what you see may be out of date.",
        )
        return
      }

      // First load with nothing to keep: SettingsApp shows its full error screen.
      setProfile(null)
      setError(
        found.serverError ??
          (found.signedOut
            ? "Your session has expired. Sign in again to see your settings."
            : "Failed to load profile"),
      )
    } finally {
      if (id === request.current && active.current === viewer) setLoading(false)
    }
  }, [viewer])

  /** Asks the server again, whatever was loaded before. */
  const fetchProfile = useCallback(async () => {
    if (active.current === viewer) await applyLoad(startLoad(viewer))
  }, [applyLoad, viewer])

  useEffect(() => {
    setOwner(viewer)
    profileRef.current = null
    setProfile(null)
    setError(null)
    setSessionExpired(false)
    setSaving(false)
    setLoading(true)
    // Not the bare status: this effect must not re-run (and wipe the page) when a session refresh
    // passes through "loading" and back for the same person.
    if (awaitingSession) return

    active.current = viewer
    void applyLoad(reusable(sharedLoad, viewer) ? sharedLoad : startLoad(viewer))
    return () => {
      active.current = null
      request.current++
    }
  }, [applyLoad, awaitingSession, viewer])

  const updateProfile = useCallback(
    async (payload: ProfileUpdatePayload) => {
      if (active.current !== viewer) return false
      setSaving(true)
      setError(null)
      try {
        const controller = new AbortController()
        const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        const res = await fetch("/api/user/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        }).finally(() => {
          window.clearTimeout(timeoutId)
        })
        const data = await res.json()
        if (active.current !== viewer) return false
        if (!res.ok) {
          setError(data?.error ?? "Failed to save")
          return false
        }
        await fetchProfile()
        if (active.current !== viewer) return false
        try {
          await updateSession?.()
        } catch {
          // Non-fatal: settings save succeeded even if session refresh fails.
        }
        if (active.current !== viewer) return false
        dispatchStateRefreshEvent({
          domain: "auth",
          reason: "profile_update",
          source: "useSettingsProfile",
        })
        return true
      } catch {
        if (active.current === viewer) setError("Failed to save")
        return false
      } finally {
        if (active.current === viewer) setSaving(false)
      }
    },
    [fetchProfile, viewer, updateSession]
  )

  if (owner !== viewer) {
    return { profile: null, loading: true, saving: false, error: null, sessionExpired: false, fetchProfile, updateProfile }
  }
  return { profile, loading, saving, error, sessionExpired, fetchProfile, updateProfile }
}
