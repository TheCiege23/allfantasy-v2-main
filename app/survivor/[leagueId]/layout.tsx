import type { Metadata } from 'next'
import type { ReactNode } from 'react'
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

  return <SurvivorAppShell leagueId={params.leagueId}>{children}</SurvivorAppShell>
}
