'use client'

import { ZombieSetupPanel } from '@/app/zombie/components/commissioner/ZombieSetupPanel'
import { ZombieWhispererPanel } from '@/app/zombie/components/commissioner/ZombieWhispererPanel'
import { ZombieCombatPanel } from '@/app/zombie/components/commissioner/ZombieCombatPanel'
import { ZombieItemsPanel } from '@/app/zombie/components/commissioner/ZombieItemsPanel'
import { ZombieAnimationsPanel } from '@/app/zombie/components/commissioner/ZombieAnimationsPanel'
import { ZombieAdvancedPanel } from '@/app/zombie/components/commissioner/ZombieAdvancedPanel'
import { ZombieUpdatesPanel } from '@/app/zombie/components/commissioner/ZombieUpdatesPanel'
import { ZombieAutomationPanel } from '@/app/zombie/components/commissioner/ZombieAutomationPanel'
import { ZombieOverridePanel } from '@/app/zombie/components/commissioner/ZombieOverridePanel'
import { ZombieAuditLogPanel } from '@/app/zombie/components/commissioner/ZombieAuditLogPanel'
import { ZombiePaidPanel } from '@/app/zombie/components/commissioner/ZombiePaidPanel'
import { ZombieUniversePanel } from '@/app/zombie/components/commissioner/ZombieUniversePanel'
import { ZombieStatusBoardCard } from '@/app/zombie/components/commissioner/ZombieStatusBoardCard'
import { zombieToolView } from '@/lib/zombie/zombieToolViews'

/**
 * Zombie on the one Settings page every format shares (2026-12-02). Its rules and its game tools were spread over the
 * Zombie app's "Commissioner" pop-up (CommissionerSettingsModal), /zombie/[id]/settings and the owner-only
 * /league/[id]/zombie-commissioner page; the same panels are drawn here, in their cards:
 *
 *   ZombieRulesEditor  League Setup → Zombie Rules (`zombie-rules`): setup, the Whisperer, combat, items,
 *                      animations, advanced. The rules, edited once, in one place.
 *   ZombieToolsEditor  Commissioner Hub → Zombie card (`zombie-tools:<view>`): running the game week to week.
 *
 * The panels check the commissioner on the server; `canEdit` only decides whether they offer edits.
 */
export function ZombieRulesEditor({ leagueId, canEdit }: { leagueId: string; canEdit: boolean }) {
  return (
    <div className="space-y-6" data-testid="zombie-rules-editor">
      <ZombieSetupPanel leagueId={leagueId} canEdit={canEdit} />
      <ZombieWhispererPanel leagueId={leagueId} canEdit={canEdit} />
      <ZombieCombatPanel leagueId={leagueId} canEdit={canEdit} />
      <ZombieItemsPanel leagueId={leagueId} canEdit={canEdit} />
      <ZombieAnimationsPanel leagueId={leagueId} canEdit={canEdit} />
      <ZombieAdvancedPanel leagueId={leagueId} canEdit={canEdit} />
    </div>
  )
}


export function ZombieToolsEditor({ leagueId, canEdit, view }: { leagueId: string; canEdit: boolean; view: string | null }) {
  const v = zombieToolView(view)
  return (
    <div data-testid={`zombie-tools-${v}`}>
      {v === 'status' ? <ZombieStatusBoardCard leagueId={leagueId} /> : null}
      {v === 'updates' ? <ZombieUpdatesPanel leagueId={leagueId} canEdit={canEdit} /> : null}
      {v === 'automation' ? <ZombieAutomationPanel leagueId={leagueId} canEdit={canEdit} /> : null}
      {v === 'overrides' ? <ZombieOverridePanel leagueId={leagueId} canEdit={canEdit} /> : null}
      {v === 'audit' ? <ZombieAuditLogPanel leagueId={leagueId} canEdit={canEdit} /> : null}
      {v === 'paid' ? <ZombiePaidPanel leagueId={leagueId} canEdit={canEdit} /> : null}
      {v === 'universe' ? <ZombieUniversePanel leagueId={leagueId} canEdit={canEdit} /> : null}
    </div>
  )
}
