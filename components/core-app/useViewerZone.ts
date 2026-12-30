'use client'

import { useEffect, useState } from 'react'

/**
 * The zone a time is written in before the viewer's own is known. The server cannot know it, and a kickoff
 * in UTC reads as the wrong hour: "Sun, 6:00 PM UTC" is 1:00 PM Eastern (2026-12-29). Eastern is how US games
 * are announced, and every caller prints the zone's name beside the time.
 */
export const FIRST_PAINT_ZONE = 'America/New_York'

/** Eastern on the server and the first client render, so the two match; the viewer's own zone right after. */
export function useViewerZone(): string {
  const [zone, setZone] = useState(FIRST_PAINT_ZONE)
  useEffect(() => {
    try {
      setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || FIRST_PAINT_ZONE)
    } catch { /* Keep the labelled Eastern time. */ }
  }, [])
  return zone
}
