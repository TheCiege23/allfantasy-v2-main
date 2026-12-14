'use client'

import { createContext, useContext, type RefCallback } from 'react'

// A mounted decision section registers its actual element. React clears it on unmount.
export const LeagueJump = createContext<RefCallback<HTMLElement> | null>(null)
export function useLeagueJump() {
  return useContext(LeagueJump)
}
