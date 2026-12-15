'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { PirateMirror } from '@/lib/pirate/sleeperMirror'
import { PirateSeason } from './PirateSeason'

export function ConnectedPirateSeason({ leagueId, data }: { leagueId: string; data: PirateMirror }) {
  const [pending, start] = useTransition()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return <>
    <PirateSeason key={leagueId} leagueId={leagueId} data={data} pending={pending}
    onRefresh={() => start(() => router.refresh())}
    onWeek={week => {
      const query = new URLSearchParams(params?.toString() ?? '')
      query.set('week', String(week))
      start(() => router.push(pathname + '?' + query, { scroll: false }))
    }} />
    <nav className="ps-links" aria-label="Full league screens">
      <Link href={`/core/my-team?league=${encodeURIComponent(leagueId)}`}>My roster</Link>
      <Link href={`/core/matchup?league=${encodeURIComponent(leagueId)}`}>Current matchup</Link>
      <Link href={`/core/standings?league=${encodeURIComponent(leagueId)}`}>Full standings</Link>
    </nav>
  </>
}
