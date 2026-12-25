'use client'

import { useCallback, useEffect, useState } from 'react'
import { ConceptIntroVideoOverlay } from '@/components/league/ConceptIntroVideoOverlay'

const ZOMBIE_INTRO_VIDEO = '/league-type-zombie-intro.mp4'
const ZOMBIE_INTRO_POSTER = '/media/league-intros/zombie-poster.jpg'
const STORAGE_PREFIX = 'af_zombie_intro_seen_'

interface ZombieIntroModalProps {
  leagueId: string
  userId: string
  leagueName: string
  enabled: boolean
  onClose: () => void
}

/**
 * The film a manager sees on their first visit to a Zombie League, once per league.
 *
 * It plays in the app's shared intro player, which brings Skip, Close, Escape, "Tap for sound" and a still for
 * anyone who prefers reduced motion. This component only decides whether it has been seen.
 */
export function ZombieIntroModal({ leagueId, userId, leagueName, enabled, onClose }: ZombieIntroModalProps) {
  const [visible, setVisible] = useState(false)
  const storageKey = `${STORAGE_PREFIX}${leagueId}_${userId}`

  useEffect(() => {
    if (!enabled) {
      setVisible(false)
      return
    }
    try {
      setVisible(!window.localStorage.getItem(storageKey))
    } catch {
      setVisible(true)
    }
  }, [enabled, storageKey])

  const close = useCallback(() => {
    setVisible(false)
    onClose()
  }, [onClose])

  const dismiss = useCallback(() => {
    if (leagueId && userId) {
      try {
        window.localStorage.setItem(storageKey, '1')
      } catch {
        /* private mode: it plays again next visit */
      }
    }
    close()
  }, [close, leagueId, userId, storageKey])

  return (
    <ConceptIntroVideoOverlay
      open={visible}
      conceptLabel={leagueName}
      videoSrc={ZOMBIE_INTRO_VIDEO}
      posterSrc={ZOMBIE_INTRO_POSTER}
      onDismiss={dismiss}
      // A film that did not load was not seen, so it gets another try next visit.
      onError={close}
      footnote="This intro plays once. Skip it any time."
    />
  )
}
