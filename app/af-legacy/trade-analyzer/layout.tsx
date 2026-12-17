import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { buildSeoMeta } from '@/lib/seo/meta'

// Its own address: without this it would inherit the parent's canonical and read as a copy of /af-legacy.
export const metadata: Metadata = buildSeoMeta({
  title: 'AF Legacy Trade Analyzer: Grade a Trade for Your League | AllFantasy',
  description: 'Build both sides of a trade with players, picks and budget, and see who comes out ahead under your league’s settings.',
  canonicalPath: '/af-legacy/trade-analyzer',
})

export default function LegacyTradeAnalyzerLayout({ children }: { children: ReactNode }) {
  return children
}
