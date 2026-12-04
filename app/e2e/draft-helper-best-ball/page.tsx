import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { DraftHelperBestBallHarnessClient } from './DraftHelperBestBallHarnessClient'

/**
 * Best ball audit item F: the draft help panel with best ball notes, for screenshots and e2e. Local only.
 *   ?variant=redraft_snake|default   which help layout (the snake room's, or the default one)
 *   ?state=early|late|met|before     early draft, a position that must be taken now, every target met, or what a
 *                                    best ball league showed before (the redraft bye line, no notes)
 */
export default function E2EDraftHelperBestBallPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return (
    <Suspense fallback={null}>
      <DraftHelperBestBallHarnessClient />
    </Suspense>
  )
}
