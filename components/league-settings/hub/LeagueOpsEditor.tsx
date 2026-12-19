'use client'

import '@/components/core-app/af-core.css'
import '@/components/core-app/af-commish-hub.css'

import { AutomationOverview } from '@/components/core-app/commissioner/AutomationOverview'
import { OffseasonCalendar } from '@/components/core-app/commissioner/OffseasonCalendar'
import { NativeAutoSubsCommissioner } from '@/components/core-app/NativeAutoSubsControls'
import { InactiveManagerCommissioner } from '@/components/core-app/InactiveManagerCommissioner'
import { FillEmptyStarters } from '@/components/core-app/commissioner/FillEmptyStarters'
import { EliminatedLineups } from '@/components/core-app/commissioner/EliminatedLineups'
import { IrAutoMove } from '@/components/core-app/commissioner/IrAutoMove'
import { OrphanAuction } from '@/components/core-app/commissioner/OrphanAuction'
import { DeadlineAutopilot } from '@/components/core-app/commissioner/DeadlineAutopilot'
import { LineupIntegrity } from '@/components/core-app/commissioner/LineupIntegrity'
import { WeeklyRecapReview } from '@/components/core-app/commissioner/WeeklyRecapReview'
import { FindLeagueListingCard } from '@/components/core-app/commissioner/FindLeagueListingCard'
import { ExternalListingCard } from '@/components/core-app/commissioner/ExternalListingCard'
import { RolloverWizard } from '@/components/core-app/commissioner/RolloverWizard'
import { DisputeDesk } from '@/components/disputes/DisputeDesk'
import { AutomationRecipes } from '@/components/core-app/commissioner/AutomationRecipes'
import { FormatTemplateControl } from '@/components/core-app/commissioner/FormatTemplateControl'
import { WaiverBudgetControl } from '@/components/core-app/commissioner/WaiverBudgetControl'
import { PublishStandingsToggle } from '@/components/core-app/PublishStandingsToggle'
import { CoreDepthLock } from '@/components/core-app/CoreDepthLock'
import { lockSubjectText } from '@/lib/core-app/coreDepthLockCopy'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { leagueOpsView, type LeagueOpsData } from '@/lib/league-settings-home/leagueOpsViews'

/**
 * The tools that lived only on the old /core/commissioner?league=X screen, drawn in place on the Commissioner Hub
 * (`league-ops:<view>`, 2026-12-02): the same components, one per view, inside the hub's token bridge
 * (`af-core af-lsh-core-host`) so their colours follow the hub. Which views a league gets is
 * lib/league-settings-home/leagueOpsViews; each component also checks the commissioner on the server.
 */
export function LeagueOpsEditor({
  leagueId,
  view,
  native,
  data = null,
  plain = false,
  onOnCount,
}: {
  leagueId: string
  view: string | null
  native: boolean
  data?: LeagueOpsData | null
  /** Automations as bare switches, a name and one line each (the Hub's Automations section). */
  plain?: boolean
  onOnCount?: (on: number) => void
}) {
  const v = leagueOpsView(view)
  const { language } = useOptionalLanguage()
  // Automations sit behind the commissioner plan, as on the old screen (HubDepthGate there).
  const locked = data?.depth && !data.depth.unlocked ? data.depth : null
  return (
    <div className="af-core af-lsh-core-host min-w-0" data-testid={`league-ops-${v}`} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {v === 'autopilot' ? (
        <>
          <AutomationOverview leagueId={leagueId} />
          <OffseasonCalendar leagueId={leagueId} />
          <NativeAutoSubsCommissioner leagueId={leagueId} />
          <InactiveManagerCommissioner leagueId={leagueId} />
          <FillEmptyStarters leagueId={leagueId} />
          <EliminatedLineups leagueId={leagueId} />
          <IrAutoMove leagueId={leagueId} />
          <OrphanAuction leagueId={leagueId} />
        </>
      ) : null}
      {v === 'deadlines' ? <DeadlineAutopilot leagueId={leagueId} /> : null}
      {v === 'integrity' ? <LineupIntegrity leagueId={leagueId} /> : null}
      {v === 'recap' ? <WeeklyRecapReview leagueId={leagueId} /> : null}
      {v === 'listing' ? (native ? <FindLeagueListingCard leagueId={leagueId} /> : <ExternalListingCard leagueId={leagueId} />) : null}
      {v === 'disputes' ? <DisputeDesk leagueId={leagueId} /> : null}
      {v === 'rollover' ? <RolloverWizard leagueId={leagueId} /> : null}
      {v === 'automations' && data?.recipes ? (
        locked ? (
          <CoreDepthLock
            access={locked}
            showExample
            what={lockSubjectText('Automations', language)}
            benefit={language?.startsWith('es')
              ? 'Elige qué tareas recurrentes automatizar en tu liga.'
              : 'Choose which recurring tasks to automate for your league.'}
            lang={language}
          />
        ) : <AutomationRecipes leagueId={leagueId} recipes={data.recipes} plain={plain} onOnCount={onOnCount} />
      ) : null}
      {v === 'public' && data?.publicStandings ? <PublishStandingsToggle leagueId={leagueId} enabled={data.publicStandings.enabled} url={data.publicStandings.url} /> : null}
      {v === 'template' && data?.formatTemplate ? <FormatTemplateControl leagueId={leagueId} template={data.formatTemplate} /> : null}
      {v === 'budget' && data?.waiverBudget?.settableHere ? <WaiverBudgetControl leagueId={leagueId} initial={data.waiverBudget.value} /> : null}
    </div>
  )
}
