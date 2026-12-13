'use client'

import { useEffect, useState, type ComponentType } from 'react'
import { musicBus } from '@/components/app-music/musicBus'
import { primeDeployBaseline } from '@/lib/core-app/deployGuard'

/**
 * Harness for e2e/chunk-skew.spec.ts: the 2026-12-12 reopen crash, reproduced in a real browser.
 *
 * The page boots (and records its deployment, as the /core shell does), then the spec makes every
 * `/_next/static` request 404 — what a tab running the previous build meets after a deploy — and
 * taps "Open the next screen", whose code is a lazy chunk that has not been loaded yet. The
 * `import()` is deliberately NOT caught, exactly like a lazy screen that throws past its caller.
 *
 * `?music=1` stands in a loaded track, which must turn the reload into the update banner.
 */
export default function ChunkSkewHarness() {
  const [Screen, setScreen] = useState<ComponentType | null>(null)
  const [bootedAt] = useState(() => (typeof window === 'undefined' ? '' : String(Date.now())))

  useEffect(() => {
    void primeDeployBaseline()
    if (new URLSearchParams(window.location.search).get('music') === '1') {
      musicBus.publish({ ...musicBus.getSnapshot(), yt: { key: 'x', label: 'Game day hype' } as never })
    }
  }, [])

  return (
    <main style={{ padding: 24 }}>
      <p data-testid="booted-at">{bootedAt}</p>
      <button
        type="button"
        onClick={() => {
          void import('./LazyScreen').then((m) => setScreen(() => m.default))
        }}
      >
        Open the next screen
      </button>
      {Screen ? <Screen /> : null}
    </main>
  )
}
