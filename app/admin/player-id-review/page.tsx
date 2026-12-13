import { redirect } from 'next/navigation'
import { getAdminAccessState } from '@/lib/adminAuth'
import PlayerIdReviewClient from './PlayerIdReviewClient'

export const dynamic = 'force-dynamic'

export default async function PlayerIdReviewPage() {
  const state = await getAdminAccessState()
  if (state.status !== 'admin') redirect('/admin')

  return (
    <main className="min-h-dvh bg-[#020817] px-4 py-8 text-white">
      <div className="relative mx-auto max-w-4xl">
        <a href="/admin" className="inline-flex min-h-11 items-center text-sm font-bold text-cyan-200 hover:text-white">
          ← Admin
        </a>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-white">Unmatched player IDs</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">
          Players on imported rosters that we could not tie to a player record. Link each one to the right
          player and every screen and Chimmy will name him. Ignore anything that is not a real player.
        </p>
        <PlayerIdReviewClient />
      </div>
    </main>
  )
}
