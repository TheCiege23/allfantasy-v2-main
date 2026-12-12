'use client'

/** The "next screen" the stale tab tries to open: its own lazy chunk. */
export default function LazyScreen() {
  return <p data-testid="lazy-screen">The lazy screen loaded.</p>
}
