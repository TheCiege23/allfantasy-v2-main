import { getServerSession } from 'next-auth'
import { notFound, redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadTournamentLayoutPayload } from '@/lib/tournament/tournamentPageData'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'
import { loadTournamentHubSkin } from '@/lib/league/hubSkin'
import { HubSkin } from '@/components/league/HubSkin'
import { TournamentUiProvider } from '@/app/tournament/[tournamentId]/TournamentUiContext'
import { TournamentChrome } from '@/app/tournament/[tournamentId]/TournamentChrome'

export default async function TournamentLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ tournamentId: string }>
}) {
  const { tournamentId } = await params
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; email?: string | null; username?: string | null }
  } | null
  const viewerUserId = session?.user?.id ?? null
  const [data, skins] = await Promise.all([
    loadTournamentLayoutPayload(tournamentId, viewerUserId),
    loadTournamentHubSkin(tournamentId, viewerUserId),
  ])
  if (!data) {
    const leagueOnly = await prisma.league
      .findFirst({
        where: { id: tournamentId },
        select: { id: true },
      })
      .catch(() => null)
    if (leagueOnly) {
      redirect(`/league/${leagueOnly.id}`)
    }
    notFound()
  }

  // Only the creator of a wizard-made tournament can save a skin (settings/update), so only they cost the plan read.
  const skinPicker =
    data.isCommissioner && data.hubKind === 'legacy'
      ? { current: skins.leagueSkin, hasPlan: await hasAfCommissionerPlan(session?.user) }
      : null

  return (
    <TournamentUiProvider value={{ ...data, viewerUserId, skinPicker }}>
      <HubSkin hub="tournament" leagueSkin={skins.leagueSkin} personalSkin={skins.personalSkin}>
        {/* `af-draft-dark`: the tournament screens are dark in every mode — the app's opt-out from the light clamp. */}
        <div className="af-draft-dark tournament-theme af-tournament-immersive relative min-h-dvh">
          <TournamentChrome>{children}</TournamentChrome>
        </div>
      </HubSkin>
    </TournamentUiProvider>
  )
}
