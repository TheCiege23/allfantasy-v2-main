import { notFound } from 'next/navigation'
import { WaiverWireHarnessClient } from './WaiverWireHarnessClient'

/** `?contracts=1`: a Salary Cap league, whose bids also offer a contract length. */
export default async function E2EWaiverWirePage({ searchParams }: { searchParams: Promise<{ contracts?: string }> }) {
  if (process.env.NODE_ENV === 'production') {
    notFound()
  }
  return <WaiverWireHarnessClient contracts={(await searchParams).contracts === '1'} />
}
