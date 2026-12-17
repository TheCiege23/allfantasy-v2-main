import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** A league's own pages: signed-in members only, so never a search result. */
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function PrivateLeagueLayout({ children }: { children: ReactNode }) {
  return children
}
