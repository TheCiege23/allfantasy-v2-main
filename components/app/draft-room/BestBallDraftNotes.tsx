'use client'

import { AlertTriangle } from 'lucide-react'
import type { BestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'

/**
 * Best ball notes under the room's one pick (best ball audit item F, 2026-12-04). They never name a second pick:
 * the depth line says which positions are short of their best ball depth target, and the urgent line appears only
 * when the picks left cannot cover every position that still has nobody. Rendered by both draft help layouts.
 */
export function BestBallDraftNotesBlock({ notes }: { notes: BestBallDraftNotes | null | undefined }) {
  if (!notes || (!notes.short && !notes.urgent)) return null
  return (
    <div data-testid="best-ball-draft-notes" className="space-y-1 rounded-lg border border-cyan-400/25 bg-cyan-500/[0.06] px-2 py-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">Best ball depth</p>
      {notes.urgent && (
        <p role="alert" data-testid="best-ball-draft-urgent" className="flex items-start gap-1 text-[11px] text-amber-300">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          {notes.urgent}
        </p>
      )}
      <p data-testid="best-ball-draft-depth" className="text-[11px] text-white/80">
        {notes.short ? `Still short: ${notes.short}.` : 'Every position has the depth a best ball lineup needs.'}
      </p>
    </div>
  )
}
