'use client'

import { CreateLeagueV2Client } from '@/app/create-league/v2/CreateLeagueV2Client'
import type { CreateLeagueV2State } from '@/lib/create-league-v2/state'
import type { RequestableFormat } from '@/lib/create-league-v2/requestedFormat'
import type { ImportedLeagueSummary } from '@/components/create-league-v2/CreateLeagueWizard'

/**
 * Primary Create League route. The v2 client owns the simplified G30 flow,
 * including import entry points and dashboard cancellation.
 */
export function CreateLeaguePageClient({
  userId,
  importTemplate,
  importedLeagues,
  fromDemo,
  requestedFormat,
  startInWizard,
  allowSurvivorCreation,
}: {
  userId: string
  importTemplate?: CreateLeagueV2State
  importedLeagues?: ImportedLeagueSummary[]
  fromDemo?: boolean
  requestedFormat?: RequestableFormat
  startInWizard?: boolean
  allowSurvivorCreation?: boolean
}) {
  return <CreateLeagueV2Client userId={userId} importTemplate={importTemplate} importedLeagues={importedLeagues} fromDemo={fromDemo} requestedFormat={requestedFormat} startInWizard={startInWizard} allowSurvivorCreation={allowSurvivorCreation} />
}
