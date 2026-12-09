'use client'

import { Suspense } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { ZombieUniverseStandingsClient } from '@/components/zombie/ZombieUniverseStandingsClient'
import { ZombieTrackerNotes } from '@/components/zombie/ZombieTrackerNotes'

export default function ZombieUniverseStandingsPage() {
  return <Suspense fallback={<p role="status">Loading Universe tracker…</p>}><UniverseTracker /></Suspense>
}

function UniverseTracker() {
  const params = useParams<{ universeId: string }>() ?? ({} as { universeId: string })
  const universeId = params?.universeId ?? ''
  const seasonParam = useSearchParams()?.get('season')
  const season = seasonParam && /^\d{4}$/.test(seasonParam) ? Number(seasonParam) : undefined

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <Link
          href={universeId ? `/app/zombie-universe/${encodeURIComponent(universeId)}` : '/app/zombie-universe'}
          className="inline-flex items-center gap-2 text-sm text-white/70 hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" /> Universe
        </Link>
      </div>
      <h1 className="mb-6 text-xl font-bold text-white">Universe Tracker</h1>
      {universeId && <div className="space-y-4">
        <ZombieTrackerNotes key={universeId + (season ?? '')} universeId={universeId} season={season} />
        <ZombieUniverseStandingsClient universeId={universeId} season={season} />
      </div>}
    </main>
  )
}
