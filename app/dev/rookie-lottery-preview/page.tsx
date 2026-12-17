/**
 * Dev-only preview of the rookie lottery room, with sample teams and no database.
 *
 * The room's states depend on a once-a-season draw, so on a real league a reviewer can see each one
 * only once. This answers the room's own API reads from sample data and runs the real draw engine.
 *
 *   ?teams=6&format=nba_2027|weighted&phase=early|ready|projected|scheduled|done|none&role=commish|member&ranking=record|max_pf
 *
 * ⚠ PRODUCTION-SAFE: 404s outside development, and nothing links to it. Same guard as /dev/devy-preview.
 */

import { notFound } from 'next/navigation'
import { RookieLotteryPreviewClient } from './RookieLotteryPreviewClient'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Rookie lottery preview', robots: { index: false, follow: false } }

export default async function RookieLotteryPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  return <RookieLotteryPreviewClient options={await searchParams} />
}
