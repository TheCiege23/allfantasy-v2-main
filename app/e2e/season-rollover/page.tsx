import { notFound } from 'next/navigation'
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-commish-hub.css'
import { RolloverWizard } from '@/components/core-app/commissioner/RolloverWizard'
import { KeeperSelectionTab } from '@/app/league/[leagueId]/tabs/KeeperSelectionTab'

export default function SeasonRolloverPreview() {
  if (process.env.NODE_ENV === 'production') notFound()
  return (
    <main style={{ maxWidth: 860, margin: 'auto' }}>
      {/* Match /core and /league, where the theme switch lives in the shell. */}
      <style>{'[data-af-mode-toggle] { display: none; }'}</style>
      <KeeperSelectionTab leagueId="preview-keeper" />
      <div className="af-core af-ch" id="ch-rollover">
        <RolloverWizard leagueId="preview-dynasty" />
      </div>
    </main>
  )
}
