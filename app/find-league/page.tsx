import type { Metadata } from "next"
import { FindLeagueHero } from "@/components/find-league/FindLeagueHero"
import { FindLeagueClient } from "./FindLeagueClient"
import { FinderViews, OpenTeamsFinder } from "@/components/find-league/OpenTeamsFinder"
import { findOpenTeams } from "@/lib/orphan-marketplace/openTeamListings"
import { OpenChoppedLeagues } from "@/components/public-quick-join/OpenChoppedLeagues"

export const dynamic = "force-dynamic"

const TITLE = "Find a League | AllFantasy – Discover Leagues to Join"
const DESCRIPTION =
  "Discover leagues you can join across NFL, NHL, NBA, MLB, NCAA Basketball, NCAA Football, and Soccer. Filter by sport, league type, draft type, team count, and more."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/find-league",
  },
}

export default async function FindLeaguePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const read = (key: string) => typeof query[key] === 'string' ? query[key] : undefined
  const openTeams = read('view') === 'open-teams'
  const filters = { sport: read('sport'), format: read('format'), q: read('q') }
  const result = openTeams ? await findOpenTeams({ ...filters, page: read('page') }) : null
  return (
    <div className="min-h-screen mode-surface mode-readable">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {/* The board's header: eyebrow, title and intro, translated (2026-11-05). */}
        <FindLeagueHero />
        <FinderViews openTeams={openTeams} />
        {result ? <OpenTeamsFinder {...result} filters={filters} /> : (
          <>
            <div className="mb-6"><OpenChoppedLeagues /></div>
            <FindLeagueClient />
          </>
        )}
      </div>
    </div>
  )
}
