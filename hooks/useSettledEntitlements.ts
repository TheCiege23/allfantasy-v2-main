"use client"

import { useRef } from "react"
import { useEntitlements } from "@/hooks/useEntitlements"

/**
 * `useEntitlements`, without the flicker.
 *
 * The hook re-asks the server whenever the window regains focus, and reports `loading: true` with
 * `error: null` for the length of every one of those requests. A screen that draws straight from it
 * therefore blanks each time the user comes back to the tab — Settings › Billing swapped itself for a
 * skeleton, and the sidebar's plan name became "..." — and a screen that had said "Unable to verify"
 * briefly said "Free".
 *
 * This hands back the last SETTLED answer while a refresh is in flight. The first load still reports
 * `loading: true`, because there is nothing settled to show yet.
 */
export function useSettledEntitlements(): ReturnType<typeof useEntitlements> {
  const live = useEntitlements()
  const settled = useRef<ReturnType<typeof useEntitlements> | null>(null)
  if (!live.loading) settled.current = live
  if (live.loading && settled.current) return { ...settled.current, refresh: live.refresh, canUse: live.canUse }
  return live
}
