'use client'

import { createContext } from 'react'

/**
 * What the Commissioner Hub's "This week" headline needs from the manager list (2026-12-04). The list reads the health
 * summary itself (hub/ManagersNeedYou); the view owns the headline above it, so the list reports back here once it
 * has loaded. `null` until then.
 */
/** `alerts`: format problems the score cannot carry (a Guilly league's stuck chop), shown above the managers. */
export type HubWeekReport = { managers: number; alerts: number; offseason: boolean }

export const HubWeekContext = createContext<((report: HubWeekReport) => void) | null>(null)
