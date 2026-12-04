import { notFound } from 'next/navigation'
import { DraftSettingsCommissionerPanel } from '@/components/league-settings/DraftSettingsCommissionerPanel'

/**
 * The league settings Draft tab panel on its own: the REAL `DraftSettingsCommissionerPanel`, reading the same
 * API with the viewer's own session. Used to show the round count after a save (best ball audit item I).
 * Production is refused by app/e2e/layout.tsx; the check below is the redundant second guard.
 *
 *   /e2e/draft-settings-rounds/<leagueId>
 */
export default async function DraftSettingsRoundsHarnessPage({ params }: { params: Promise<{ leagueId: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { leagueId } = await params
  return (
    <main style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
      <DraftSettingsCommissionerPanel leagueId={leagueId} />
    </main>
  )
}
