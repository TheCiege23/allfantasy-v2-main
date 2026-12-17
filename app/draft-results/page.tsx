import '@/components/core-app/af-core.css'
import '@/components/app/draft-results/draft-outlook.css'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/**
 * Draft results landing: show leagues with completed drafts or redirect.
 * Full results at /league/[leagueId]/draft-results.
 */
export default async function DraftResultsPage({
  searchParams,
}: {
  searchParams: Promise<{ leagueId?: string }>,
}) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) redirect('/login?callbackUrl=/draft-results')

  const { leagueId } = await searchParams
  if (leagueId) {
    redirect(`/league/${leagueId}/draft-results`)
  }

  const leaguesWithCompletedDraft = await prisma.league.findMany({
    where: {
      userId,
      // Any completed draft counts: a league with a finished startup and a live rookie draft
      // still has results to show.
      draftSessions: {
        some: { status: 'completed' },
      },
    },
    select: {
      id: true,
      name: true,
      sport: true,
    },
    take: 20,
  })

  return (
    <div className="af-core d3-page px-4 py-8">
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-bold">Draft results</h1>
        <p className="mt-1 text-sm d3-muted">
          Select a completed draft to review the picks, manager grades and available title estimates.
        </p>
        {leaguesWithCompletedDraft.length === 0 ? (
          <div className="mt-8 rounded-xl border d3-border d3-card p-6 text-center">
            <p className="d3-text">No completed drafts yet.</p>
            <p className="mt-2 text-sm d3-muted">
              Complete a league draft to see rankings and grades here.
            </p>
            <Link
              href="/app"
              className="mt-4 inline-block rounded-lg d3-go px-4 py-2 text-sm font-bold hover:opacity-90"
            >
              Go to App
            </Link>
          </div>
        ) : (
          <ul className="mt-6 space-y-2">
            {leaguesWithCompletedDraft.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/league/${l.id}/draft-results`}
                  className="flex items-center justify-between rounded-xl border d3-border d3-card px-4 py-3 text-left hover:opacity-90 min-h-[44px]"
                >
                  <span className="font-medium d3-text">{l.name ?? 'League'}</span>
                  <span className="text-xs d3-muted">{l.sport}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-6">
          <Link href="/app" className="text-sm d3-accent hover:underline">
            ← Back to App
          </Link>
        </p>
      </div>
    </div>
  )
}
