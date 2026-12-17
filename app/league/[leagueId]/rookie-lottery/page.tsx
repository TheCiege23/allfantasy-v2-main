import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { RookieLotteryBoard } from '@/components/draft/RookieLotteryBoard'

export default async function RookieLotteryPage({ params, searchParams }: {
  params: Promise<{ leagueId: string }>
  searchParams: Promise<{ season?: string }>
}) {
  const { leagueId } = await params
  const { season } = await searchParams
  const session = await getServerSession(authOptions as never)
  if (!session) {
    const room = `/league/${encodeURIComponent(leagueId)}/rookie-lottery${season ? `?season=${encodeURIComponent(season)}` : ''}`
    redirect(`/login?callbackUrl=${encodeURIComponent(room)}`)
  }
  const requestedSeason = season && /^\d{4}$/.test(season) ? Number(season) : undefined

  return (
    <main className="mx-auto min-w-0 max-w-6xl px-2 py-4 sm:px-4 sm:py-10">
      <RookieLotteryBoard leagueId={leagueId} requestedSeason={requestedSeason} />
    </main>
  )
}
