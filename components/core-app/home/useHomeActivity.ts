'use client'

import { useEffect, useMemo, useState } from 'react'
import { withActivity, type ActivityFeed } from '@/lib/core-app/homeActivity'
import type { HomeGlance } from '@/lib/core-app/homeGlance'

// Promises stream separately. Do not carry a previous league scope across navigation.
export function useRead<T>(source?: Promise<T>) {
  const [result, setResult] = useState<{ source: Promise<T>; data: T }>()
  useEffect(() => {
    let active = true
    if (source) void source.then(data => {
      if (active) setResult({ source, data })
    }, () => {})
    return () => { active = false }
  }, [source])
  return result && source === result.source ? result.data : undefined
}

export function useHomeActivity(base: HomeGlance | undefined, feed: ActivityFeed | undefined, now: number) {
  const native = useRead(feed?.nativeActivity)
  const pending = useRead(feed?.pendingOffers)
  const windows = useRead(feed?.waiverWindows)
  return useMemo(() => base && feed ? withActivity(base, {
    offers: [...(native?.offers ?? []), ...(pending ?? [])],
    windows: [...(native?.windows ?? []), ...(windows ?? [])],
  }, now) : base, [base, feed, now, native, pending, windows])
}
