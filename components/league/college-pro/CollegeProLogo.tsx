'use client'

import { useState } from 'react'
import { leagueInitials } from '@/lib/dashboard/league-logo-src'

export function CollegeProLogo({ name, src }: { name: string; src?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span aria-hidden="true" className="inline-grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-subtle bg-surface text-xs font-bold text-secondary">
      {src && failed !== src ? (
        // A source can supply an image from its own CDN.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={src} width={36} height={36} decoding="async" className="h-full w-full object-contain" onError={() => setFailed(src)} />
      ) : leagueInitials(name)}
    </span>
  )
}
