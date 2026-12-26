'use client'

import { useCallback, useEffect, useState } from 'react'
import { ConceptIntroVideoOverlay } from '@/components/league/ConceptIntroVideoOverlay'
import { getLeagueTypeMedia } from '@/lib/league-media/leagueTypeMedia'

type Props = {
  leagueId: string
  tournamentId: string
  tournamentName: string
  /**
   * Override the shared tournament film. Useful when a tournament has its own
   * branded intro stored elsewhere (e.g. a CDN).
   */
  videoSrc?: string
  /** Optional poster shown before the video starts. */
  posterSrc?: string
}

/**
 * The one tournament film the app ships. This used to name `/videos/tournament-intro.mp4`, which never
 * existed: every manager got a broken player that closed itself and was marked as seen.
 */
const TOURNAMENT_FILM = getLeagueTypeMedia('tournament')

/** Compute the storage key — scoped per (user-context, tournament, league). */
function storageKey(tournamentId: string, leagueId: string): string {
  return `af.tournamentIntroSeen.${tournamentId}.${leagueId}`
}

function hasSeenIntro(tournamentId: string, leagueId: string): boolean {
  if (typeof window === 'undefined') return true
  try {
    // localStorage so the gate survives across tabs and reloads — matches the
    // intent of "loads once when users go into the league but not again after".
    return Boolean(window.localStorage.getItem(storageKey(tournamentId, leagueId)))
  } catch {
    return true
  }
}

function markIntroSeen(tournamentId: string, leagueId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey(tournamentId, leagueId), String(Date.now()))
  } catch {
    /* private mode / quota — best-effort */
  }
}

/**
 * The tournament film, once per person per league. Watching it or skipping it marks it seen; a film that
 * could not load just closes, so it plays next time instead of being counted as watched.
 */
export function TournamentIntroVideoOverlay({
  leagueId,
  tournamentId,
  tournamentName,
  videoSrc = TOURNAMENT_FILM.introVideo,
  posterSrc = TOURNAMENT_FILM.thumbnail,
}: Props) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setOpen(!hasSeenIntro(tournamentId, leagueId))
  }, [tournamentId, leagueId])

  const dismiss = useCallback(() => {
    markIntroSeen(tournamentId, leagueId)
    setOpen(false)
  }, [tournamentId, leagueId])

  const close = useCallback(() => setOpen(false), [])

  return (
    <ConceptIntroVideoOverlay
      open={open}
      conceptLabel={tournamentName}
      videoSrc={videoSrc}
      posterSrc={posterSrc}
      onDismiss={dismiss}
      onError={close}
      footnote="This intro plays once. Skip it any time."
      testId="tournament-intro"
    />
  )
}
