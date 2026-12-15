'use client'

import { createContext, useContext, type RefCallback } from 'react'

// A mounted decision section registers its actual element. React clears it on unmount.
export const LeagueJump = createContext<RefCallback<HTMLElement> | null>(null)
export function useLeagueJump() {
  return useContext(LeagueJump)
}

export function openTarget(target: HTMLElement) {
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true
  }
  const focus = target instanceof HTMLDetailsElement ? target.querySelector('summary') ?? target : target
  if (focus === target) focus.tabIndex = -1
  focus.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
}
