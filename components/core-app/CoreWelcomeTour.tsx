'use client'

import Link from 'next/link'
import { availableImportPlatformsPhrase } from '@/lib/league-import/provider-ui-config'
import { useEffect, useRef, useState } from 'react'
import { useSignInPushVisible } from '@/lib/push-notifications/signInPushVisibility'
import { useHomePromptTurn } from '@/components/core-app/HomePromptSlot'
import { useMessages } from '@/components/i18n/useMessages'
import { coreWelcomeTourMessages } from '@/lib/core-app/messages/coreWelcomeTour'
import '@/components/core-app/core-welcome-tour.css'

const STORAGE_KEY = 'af-core-welcome-v1'
/** On screen this long is seen. The phone-alerts sheet can cover the guide an instant after it opens. */
const SEEN_MS = 2000

function rememberSeen() {
  try { window.localStorage.setItem(STORAGE_KEY, 'done') } catch {}
}

/*
 * ⚠ THE LAST STEP USED TO SEND EVERY NEW USER TO /core/hubs — the multi-format commissioner hubs
 * (Zombie, Guillotine, C2C…), a screen most managers never need. It now goes where the step's own
 * copy points: the lineup check when there are leagues, the import when there are none. Step 1 told
 * people to "Open Leagues", a label nothing on screen carries; it names the league switcher instead,
 * and the finish button no longer says "Core", which is our name for the app, not theirs.
 *
 * Shown on the home screen only (AfCoreShell) — opening it over a lineup or a trade interrupted the
 * very task it was introducing.
 *
 * ⚠ ONCE, AND ONLY WITH NO LEAGUE YET (2026-12-29). It came back on every visit until a box was ticked, so an
 * account with 101 leagues was still told to "Connect" — and because one prompt shows at a time
 * (HomePromptSlot), it held the turn the lineup-alerts question was waiting for.
 */

type Step = {
  kicker: string
  title: string
  body: string
  action?: { label: string; href: string }
}

export function CoreWelcomeTour({ leagueCount }: { leagueCount: number }) {
  const m = useMessages(coreWelcomeTourMessages)
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  const pushVisible = useSignInPushVisible()
  const guide = useRef<HTMLElement | null>(null)
  const deferred = useRef(false)
  const turn = useHomePromptTurn('welcome-tour', open)
  useEffect(() => {
    if (pushVisible) { deferred.current = true; return }
    if (open && turn && deferred.current) {
      guide.current?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      guide.current?.focus({ preventScroll: true })
      deferred.current = false
    }
  }, [open, pushVisible, turn])

  const hasLeague = leagueCount > 0
  useEffect(() => {
    if (hasLeague) { setOpen(false); return }
    try {
      setOpen(window.localStorage.getItem(STORAGE_KEY) !== 'done')
    } catch {
      // Private browsing can deny storage. Showing the guide once in this mount
      // is still more useful than withholding it completely.
      setOpen(true)
    }
  }, [hasLeague])

  // Seen counts, not only closed: someone who wanders off to another page is not shown it again.
  const shown = turn && !pushVisible
  useEffect(() => {
    if (!shown) return
    const timer = window.setTimeout(rememberSeen, SEEN_MS)
    return () => window.clearTimeout(timer)
  }, [shown])

  const steps: Step[] = [
    {
      kicker: m.connectKicker,
      title: m.connectTitleEmpty,
      body: m.connectBodyEmpty(availableImportPlatformsPhrase()),
      action: { label: m.connectAction, href: '/import' },
    },
    {
      kicker: m.chooseKicker,
      title: m.chooseTitle,
      body: m.chooseBody,
    },
    {
      kicker: m.askKicker,
      title: m.askTitle,
      body: m.askBody,
    },
    {
      kicker: m.playKicker,
      title: m.playTitle,
      body: m.playBody,
      action: { label: m.connectAction, href: '/import' },
    },
  ]

  // One optional prompt at a time on the /core home (HomePromptSlot).
  if (!shown) return null
  const current = steps[step]

  function close() {
    rememberSeen()
    setOpen(false)
  }

  return (
    <section ref={guide} tabIndex={-1} className="af-welcome" aria-labelledby="af-welcome-title">
      <div
        className="af-welcome-progress"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={step + 1}
        aria-label={m.progress(step + 1, steps.length)}
      >
        {steps.map((_, index) => <i key={index} data-active={index <= step} />)}
      </div>
      <button type="button" className="af-welcome-close" aria-label={m.dismiss} onClick={close}>×</button>
      <span className="af-welcome-kicker">{current.kicker}</span>
      <h2 id="af-welcome-title">{current.title}</h2>
      <p>{current.body}</p>
      <div className="af-welcome-actions">
        <button type="button" onClick={close}>{m.closeGuide}</button>
        {current.action ? <Link href={current.action.href} onClick={close}>{current.action.label}</Link> : null}
        {step > 0 ? <button type="button" onClick={() => setStep((value) => value - 1)}>{m.back}</button> : null}
        {step < steps.length - 1 ? (
          <button type="button" className="af-welcome-next" onClick={() => setStep((value) => value + 1)}>{m.next}</button>
        ) : (
          <button type="button" className="af-welcome-next" onClick={close}>{m.start}</button>
        )}
      </div>
    </section>
  )
}
