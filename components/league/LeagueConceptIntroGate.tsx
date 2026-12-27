'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConceptIntroVideoOverlay } from '@/components/league/ConceptIntroVideoOverlay'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { getConceptIntroVideoUrl } from '@/lib/league-creation/concept-intro-videos'
import { getLeagueTypeMedia, resolveLeagueConceptIntroKey } from '@/lib/league-media/leagueTypeMedia'
import { resolveSportLeagueIntro } from '@/lib/league-media/sportLeagueIntros'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { isSurvivorGuillyLeague } from '@/lib/survivor-guillotine/isSurvivorGuillyLeague'

type LeagueConceptIntroGateProps = {
  leagueId: string
  shouldPlayIntro: boolean
  blockedByModal?: boolean
  leagueType?: string | null
  /** Drives the sport-native intro for generic formats; themed concepts ignore it. */
  sport?: string | null
  /** Modifier ids should not override a true redraft intro. */
  leagueVariant?: string | null
  isDynasty?: boolean | null
  guillotineMode?: boolean | null
  bestBallMode?: boolean | null
  settings?: unknown
  /** The line under the film. A page with no replay button must not promise one. */
  footnote?: string
  /**
   * Called once the requested intro is over — dismissed, finished, failed to load, already seen,
   * or nothing to play. The post-create welcome flow waits on it before showing the welcome sheet.
   */
  onSettled?: () => void
}

const REDRAFT_INTRO_VIDEO_URL = '/media/create-league/concept/videos/Redraft.mp4'

const CONCEPT_SEED = new Map(
  LEAGUE_CREATE_OPTIONS_CATALOG_V1.concepts.map((concept) => [
    concept.id,
    {
      title: concept.title,
      introVideoUrl: concept.introVideoUrl,
      introPosterUrl: concept.introPosterUrl,
    },
  ]),
)

function readIntroSettingEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return true
  const root = settings as Record<string, unknown>

  const intro = root.intro_video ?? root.introVideo
  if (intro && typeof intro === 'object' && !Array.isArray(intro)) {
    const introObj = intro as Record<string, unknown>
    if (typeof introObj.enabled === 'boolean') return introObj.enabled
    if (typeof introObj.isEnabled === 'boolean') return introObj.isEnabled
    if (typeof introObj.disabled === 'boolean') return !introObj.disabled
  }

  if (typeof root.introVideoEnabled === 'boolean') return root.introVideoEnabled
  if (typeof root.disableIntroVideo === 'boolean') return !root.disableIntroVideo
  return true
}

function readStoredIntro(settings: unknown): { videoUrl: string | null; posterUrl: string | null } {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return { videoUrl: null, posterUrl: null }
  }

  const root = settings as Record<string, unknown>
  const intro = root.intro_video ?? root.introVideo
  if (!intro || typeof intro !== 'object' || Array.isArray(intro)) {
    return { videoUrl: null, posterUrl: null }
  }

  const introObj = intro as Record<string, unknown>
  const url = typeof introObj.url === 'string' && introObj.url.trim().length > 0 ? introObj.url.trim() : null
  const poster =
    typeof introObj.posterUrl === 'string' && introObj.posterUrl.trim().length > 0
      ? introObj.posterUrl.trim()
      : null

  return { videoUrl: url, posterUrl: poster }
}

function isRedraftLeagueType(leagueType?: string | null, settings?: unknown): boolean {
  const raw = String(leagueType ?? '').trim().toLowerCase()
  if (raw === 'redraft') return true

  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false
  const root = settings as Record<string, unknown>
  const settingsLeagueType = String(root.league_type ?? root.leagueType ?? '').trim().toLowerCase()
  return settingsLeagueType === 'redraft'
}

export function LeagueConceptIntroGate({
  leagueId,
  shouldPlayIntro,
  blockedByModal = false,
  leagueType,
  sport,
  leagueVariant,
  isDynasty,
  guillotineMode,
  bestBallMode,
  settings,
  footnote,
  onSettled,
}: LeagueConceptIntroGateProps) {
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled
  const settle = useCallback(() => onSettledRef.current?.(), [])
  // The type column of a King of the Hill or a Survivor Guilly league holds its base format, so these are asked about first.
  const themedKey = useMemo(() => {
    if (isKingOfTheHillLeague({ leagueType, leagueVariant, settings })) return 'king_of_the_hill'
    return isSurvivorGuillyLeague({ leagueType, leagueVariant, settings }) ? 'survivor_guillotine' : null
  }, [leagueType, leagueVariant, settings])
  const forceRedraftIntro = useMemo(
    () => !themedKey && isRedraftLeagueType(leagueType, settings) && !guillotineMode && !bestBallMode && !isDynasty,
    [themedKey, leagueType, settings, guillotineMode, bestBallMode, isDynasty],
  )

  const conceptKey = useMemo(() => {
    if (themedKey) return themedKey
    if (forceRedraftIntro) return 'redraft'

    return resolveLeagueConceptIntroKey({
      leagueType,
      leagueVariant,
      settings,
      isDynasty,
      guillotineMode,
      bestBallMode,
    })
  }, [themedKey, forceRedraftIntro, leagueType, leagueVariant, settings, isDynasty, guillotineMode, bestBallMode])

  const seed = useMemo(() => CONCEPT_SEED.get(conceptKey) ?? null, [conceptKey])
  const mediaBundle = useMemo(() => getLeagueTypeMedia(conceptKey), [conceptKey])
  const storedIntro = useMemo(() => readStoredIntro(settings), [settings])
  const introEnabled = useMemo(() => readIntroSettingEnabled(settings), [settings])

  /**
   * Sport-native intro, or null. Null for a themed concept, an unknown sport, or a sport with
   * no shipped clip — each of which leaves the concept intro exactly as it was.
   */
  const sportIntro = useMemo(
    () => resolveSportLeagueIntro({ sport, conceptKey }),
    [sport, conceptKey],
  )

  /**
   * One decision, so video / poster / label can never disagree about which clip is playing.
   * Precedence, highest first:
   *   1. a commissioner-set custom intro (never for the forced-redraft path, as before)
   *   2. the sport-native clip, which is null unless this is a generic format on a sport we ship
   *   3. the concept intro — exactly what played before this tier existed
   */
  const resolved = useMemo(() => {
    const redraftPath = forceRedraftIntro || conceptKey === 'redraft'

    const base = (() => {
      if (!redraftPath && storedIntro.videoUrl) {
        return {
          video: storedIntro.videoUrl,
          poster: seed?.introPosterUrl ?? mediaBundle.thumbnail,
          label: seed?.title ?? mediaBundle.label,
        }
      }

      if (sportIntro) {
        return { video: sportIntro.video, poster: sportIntro.poster, label: sportIntro.label }
      }

      if (redraftPath) {
        return {
          video:
            mediaBundle.introVideo || getConceptIntroVideoUrl('redraft') || REDRAFT_INTRO_VIDEO_URL,
          poster: mediaBundle.thumbnail,
          label: forceRedraftIntro ? 'Redraft' : seed?.title ?? mediaBundle.label,
        }
      }

      return {
        video:
          seed?.introVideoUrl || mediaBundle.introVideo || getConceptIntroVideoUrl(conceptKey) || null,
        poster: seed?.introPosterUrl ?? mediaBundle.thumbnail,
        label: seed?.title ?? mediaBundle.label,
      }
    })()

    // A commissioner-set poster applies whichever video won — video and poster were resolved
    // independently before this tier existed, and a stored poster must not need a stored video.
    return !redraftPath && storedIntro.posterUrl ? { ...base, poster: storedIntro.posterUrl } : base
  }, [
    conceptKey,
    forceRedraftIntro,
    mediaBundle.introVideo,
    mediaBundle.label,
    mediaBundle.thumbnail,
    seed,
    sportIntro,
    storedIntro.posterUrl,
    storedIntro.videoUrl,
  ])

  const videoSrc = resolved.video
  const posterSrc = resolved.poster
  const conceptLabel = resolved.label

  const [open, setOpen] = useState(false)
  const seenMarkedRef = useRef(false)

  const shouldCheck = shouldPlayIntro && !blockedByModal && introEnabled && Boolean(videoSrc)

  // Asked to play, but there is nothing to play (intros switched off, or no clip for this format).
  useEffect(() => {
    if (shouldPlayIntro && !blockedByModal && (!introEnabled || !videoSrc)) settle()
  }, [shouldPlayIntro, blockedByModal, introEnabled, videoSrc, settle])

  useEffect(() => {
    seenMarkedRef.current = false
  }, [leagueId])

  useEffect(() => {
    const onReplay = (event: Event) => {
      if (!introEnabled || !videoSrc) return
      const detail = (event as CustomEvent<{ leagueId?: string }>).detail
      if (detail?.leagueId && detail.leagueId !== leagueId) return
      setOpen(true)
    }

    window.addEventListener('af:replay-league-intro', onReplay)
    return () => {
      window.removeEventListener('af:replay-league-intro', onReplay)
    }
  }, [introEnabled, leagueId, videoSrc])

  useEffect(() => {
    if (!shouldCheck) {
      setOpen(false)
      return
    }

    let cancelled = false
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/intro-status`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    })
      .then((response) => {
        if (!response.ok) return null
        return response.json().catch(() => null)
      })
      .then((payload: { seen?: boolean } | null) => {
        if (cancelled) return
        if (payload?.seen === false) setOpen(true)
        else settle()
      })
      .catch(() => {
        // Fail closed: if status call fails, do not block the dashboard.
        if (!cancelled) settle()
      })

    return () => {
      cancelled = true
    }
  }, [leagueId, shouldCheck, settle])

  const markSeen = useCallback(() => {
    if (seenMarkedRef.current) return
    seenMarkedRef.current = true

    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/intro-seen`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    }).catch(() => {
      // Best-effort write; UI dismiss remains immediate.
    })
  }, [leagueId])

  const dismiss = useCallback(() => {
    setOpen(false)
    markSeen()
    settle()
  }, [markSeen, settle])

  /*
   * A clip that fails to load is NOT a watched intro. This used to route through `dismiss`, so one
   * network blip marked the intro seen on the server forever. Close it and move on, unmarked.
   */
  const failed = useCallback(() => {
    setOpen(false)
    settle()
  }, [settle])

  if (!videoSrc) return null

  return (
    <ConceptIntroVideoOverlay
      open={open}
      conceptLabel={conceptLabel}
      videoSrc={videoSrc}
      posterSrc={posterSrc}
      footnote={footnote}
      onDismiss={dismiss}
      onError={failed}
    />
  )
}
