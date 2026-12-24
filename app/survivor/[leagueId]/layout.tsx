import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { loadSurvivorHubSkin } from '@/lib/league/hubSkin'
import { HubSkin } from '@/components/league/HubSkin'
import { SurvivorAppShell } from './SurvivorAppShell'

/** A league's own pages: signed-in members only, so never a search result. */
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function SurvivorLeagueLayout(
  props: {
    children: ReactNode
    params: Promise<{ leagueId: string }>
  }
) {
  const params = await props.params

  const {
    children
  } = props;

  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const skins = await loadSurvivorHubSkin(params.leagueId, session?.user?.id ?? null)

  return (
    <HubSkin hub="survivor" leagueSkin={skins.leagueSkin} personalSkin={skins.personalSkin}>
      <SurvivorAppShell leagueId={params.leagueId}>{children}</SurvivorAppShell>
    </HubSkin>
  )
}
