'use client'

import { createContext } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import type { PlayoffPosition } from '@/lib/core-app/playoffPosition'

export const PlayoffPositions = createContext<Readonly<Record<string, PlayoffPosition | null>>>({})

export function PlayoffPositionLabel({ position }: { position: PlayoffPosition }) {
  const msg = useMessages(railRowMessages)
  const { rank, spots } = position
  const inside = rank <= spots
  return (
    <span className="af-playoff-position" data-position={inside ? 'inside' : 'outside'}>
      {inside ? msg.playoffInside : msg.playoffOutside} · {msg.playoffLine(spots)}
    </span>
  )
}
