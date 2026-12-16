'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { GuillyRig, GuillySceneBox } from './GuillyStage'
import './guilly-moment.css'

const STORAGE_KEY_PREFIX = 'guillotine_post_draft_intro_seen_'

interface GuillotinePostDraftIntroProps {
  leagueId: string
  /** Whose ball the head is (lib/guillotine/guillyArt.ts). */
  sport?: string | null
  /** Called when the viewer is done with it. */
  onContinue: () => void
}

/**
 * After the draft, on the results page: what happens now. It pointed at an intro video that was never in the repo,
 * so every manager got a black box with a play button; this is the league's own guillotine and the three rules.
 * Shown until dismissed, once per league on this device.
 */
export function GuillotinePostDraftIntro({ leagueId, sport, onContinue }: GuillotinePostDraftIntroProps) {
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (!leagueId) return
    try {
      setShow(!window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${leagueId}`))
    } catch {
      setShow(true)
    }
  }, [leagueId])

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${leagueId}`, '1')
    } catch {
      /* it shows again next visit */
    }
    setShow(false)
    onContinue()
  }, [leagueId, onContinue])

  if (!show) return null

  return (
    <section className="gcm mt-8" data-testid="guilly-post-draft" aria-labelledby="guilly-post-draft-title">
      <GuillySceneBox scene="square-dusk" className="gcm-scene">
        <div className="gcm-grid">
          <GuillyRig sport={sport} state="armed" mood="nervous" className="gcm-rig" />
          <div className="gcm-words">
            <p className="gcm-kicker">Your draft is done</p>
            <h2 id="guilly-post-draft-title" className="gcm-headline">Now keep your <em>head</em></h2>
            <ul className="gcm-rules">
              <li>Each chop, the lowest score is out.</li>
              <li>A chopped team&rsquo;s players go back to the pool for everyone else.</li>
              <li>The last team standing wins.</li>
            </ul>
            <div className="gcm-actions">
              <Link className="gcm-btn" data-primary href={`/league/${encodeURIComponent(leagueId)}?tab=guillotine`} onClick={dismiss}>
                See the Chop page
              </Link>
              <button type="button" className="gcm-btn" onClick={dismiss}>Got it</button>
            </div>
          </div>
        </div>
      </GuillySceneBox>
    </section>
  )
}
