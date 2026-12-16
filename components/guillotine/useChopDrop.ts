'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { GuillyRigState } from './GuillyStage'

/** From the press to the last bounce in the basket (guilly-stage.css). After it the rig is a still picture. */
export const CHOP_DROP_MS = 1900

/**
 * The blade's state, shared by the chop moment on the page and the full-screen reveal. `drop()` falls once however
 * many times it is pressed; with reduced motion it goes straight to the result.
 */
export function useChopDrop(initial: 'armed' | 'down', reduced: boolean) {
  const [rig, setRig] = useState<Extract<GuillyRigState, 'armed' | 'falling' | 'down'>>(initial)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])

  const drop = useCallback(() => {
    clear()
    if (reduced) {
      setRig('down')
      return
    }
    setRig('falling')
    timer.current = setTimeout(() => setRig('down'), CHOP_DROP_MS)
  }, [reduced])
  const arm = useCallback(() => {
    clear()
    setRig('armed')
  }, [])
  const settle = useCallback(() => {
    clear()
    setRig('down')
  }, [])
  return { rig, drop, arm, settle }
}
