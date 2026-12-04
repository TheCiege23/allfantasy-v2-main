import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { PostDraftBestBallHarnessClient } from './PostDraftBestBallHarnessClient'

/**
 * Best ball audit item H: the draft room's post-draft view of a finished 10-team best ball draft, for screenshots and
 * e2e. Local only. Its recap request is answered in the page from the real builder.
 *   ?state=after|before   with the best ball notes, or the recap a best ball league got before them
 */
export default function E2EPostDraftBestBallPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return (
    <Suspense fallback={null}>
      <PostDraftBestBallHarnessClient />
    </Suspense>
  )
}
