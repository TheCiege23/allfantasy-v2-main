'use client'

import '@/components/core-app/af-core.css'
import './league-settings-home.css'

import { useMemo, useState } from 'react'
import { SettingsSaveScope, confirmDiscardIfDirty, useSaveScopeHandleRef } from './SettingsSaveScope'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { buildSetupDecisions } from '@/lib/league-settings-home/setupDecisions'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { InlineSettingsEditor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { SetupDecisionsCard } from './SetupDecisionsCard'
import { useLeagueSettingsHomeSections } from './useLeagueSettingsHomeSections'

/**
 * "Set up your league in 5 decisions", for the Settings hub's Commissioner tab (2026-12-01). It lived only
 * in the full settings list behind "Advanced settings"; that list is gone from the league page, so the hub
 * shows it before the draft. Same rows, same editors, same per-browser progress as before.
 *
 * "Change it" opens that decision's editor right under the card, in the hub's editor frame — never a separate page.
 * Mount it only for a commissioner before the draft: it reads the settings it asks about.
 */
export function HubSetupDecisions({ ctx }: { ctx: SubPanelContext }) {
  const { sections, reload } = useLeagueSettingsHomeSections(ctx)
  const decisions = useMemo(() => buildSetupDecisions(sections), [sections])
  const [editing, setEditing] = useState<SettingsSubPageId | null>(null)
  // The editor's save scope: Done, or "Change it" on another decision, asks before unsaved edits are dropped.
  const scope = useSaveScopeHandleRef()
  const leave = () => !editing || confirmDiscardIfDirty(scope.ref.current)
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  return (
    <div className="af-lsh-setup-stack" data-testid="hub-setup-decisions">
      <div className="af-core af-lsh-setup-host">
        <SetupDecisionsCard leagueId={ctx.league.id} decisions={decisions} onOpen={(target) => {
            if (!leave()) return
            setEditing((cur) => (cur === target ? null : target))
          }} />
      </div>
      {editing ? (
        <div className="af-lsh-editor" data-testid="hub-setup-editor" data-panel={editing}>
          <div className="af-lsh-editor-head">
            <span>{t('Editing')}</span>
            <button
              type="button"
              className="af-lsh-btn"
              data-size="sm"
              data-variant="primary"
              onClick={() => {
                if (!leave()) return
                setEditing(null)
                reload()
              }}
              data-testid="hub-setup-editor-done"
            >
              {t('Done')}
            </button>
          </div>
          <div className="af-lsh-editor-body">
            <div className="af-core af-lsh-core-host">
              <SettingsSaveScope key={editing} onReady={scope.onReady}>
                <InlineSettingsEditor ctx={ctx} panel={editing} />
              </SettingsSaveScope>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
