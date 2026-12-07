import OrphanTeamsClient from '@/app/orphan-teams/OrphanTeamsClient'
import { OpenTeamManagerListings } from '@/components/find-league/OpenTeamManagerListings'

export const metadata = {
  title: 'Orphaned teams | AllFantasy',
  description: 'Commissioner tools and marketplace for open manager slots.',
}

export default async function LeagueOrphanTeamsPage({ params, searchParams }: { params: Promise<{ leagueId: string }>; searchParams: Promise<{ tools?: string }> }) {
  const [{ leagueId }, query] = await Promise.all([params, searchParams])
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      {query.tools === '1' ? <OrphanTeamsClient leagueId={leagueId} /> : <OpenTeamManagerListings leagueId={leagueId} />}
    </main>
  )
}
