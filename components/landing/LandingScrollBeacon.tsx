"use client"

import { useEffect } from "react"

import { ACQUISITION } from "@/lib/analytics/eventNames"
import { SCROLL_DEPTHS } from "@/lib/analytics/frontDoor"
import { sendFrontDoorEvent } from "@/lib/analytics/sendFrontDoorEvent"

/** Long enough that one flick down the page sends where it stopped, not every step on the way. */
const SETTLE_MS = 800

/**
 * How far down a front page a visitor got: `acquisition.landing_scrolled`, one step at a time and only ever
 * deeper. Renders nothing. Leaving mid-scroll still sends the last step.
 */
export function LandingScrollBeacon({ page }: { page: string }) {
  useEffect(() => {
    let reached = 0
    let sent = 0
    let timer: number | undefined

    const send = () => {
      window.clearTimeout(timer)
      timer = undefined
      if (reached <= sent) return
      sent = reached
      sendFrontDoorEvent({ event: ACQUISITION.LANDING_SCROLLED, meta: { page, depth: reached } })
    }
    const onScroll = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight
      if (room <= 0) return
      // A phone's address bar can leave the very bottom a pixel or two short.
      const percent = ((window.scrollY + 2) / room) * 100
      for (const depth of SCROLL_DEPTHS) if (percent >= depth) reached = Math.max(reached, depth)
      if (reached > sent && timer === undefined) timer = window.setTimeout(send, SETTLE_MS)
    }
    const onHide = () => {
      if (document.visibilityState === "hidden") send()
    }

    window.addEventListener("scroll", onScroll, { passive: true })
    document.addEventListener("visibilitychange", onHide)
    window.addEventListener("pagehide", send)
    return () => {
      window.removeEventListener("scroll", onScroll)
      document.removeEventListener("visibilitychange", onHide)
      window.removeEventListener("pagehide", send)
      send()
    }
  }, [page])

  return null
}
