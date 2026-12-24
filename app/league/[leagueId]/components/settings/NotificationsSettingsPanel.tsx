'use client'

import { useEffect, useState } from 'react'
import { SettingsPanelHeading, SettingsSectionLabel, SettingsToggleRow } from './settings-ui'

type Prefs = {
  tradeAlerts?: boolean
  waiverResults?: boolean
  lineupLockReminders?: boolean
  playoffRace?: boolean
  commissionerBroadcasts?: boolean
}

function readPrefs(snapshot: Record<string, unknown>): Prefs {
  const raw = snapshot.leagueNotificationPrefs
  return raw && typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Prefs) : {}
}

export function NotificationsSettingsPanel({
  settingsSnapshot,
  canEdit,
  save,
}: {
  settingsSnapshot: Record<string, unknown>
  canEdit: boolean
  save: (partial: Record<string, unknown>) => Promise<void>
}) {
  const disabled = !canEdit
  const p = readPrefs(settingsSnapshot)
  const [commissionerBroadcasts, setCommissionerBroadcasts] = useState(p.commissionerBroadcasts !== false)

  useEffect(() => {
    setCommissionerBroadcasts(readPrefs(settingsSnapshot).commissionerBroadcasts !== false)
  }, [settingsSnapshot])

  const push = (next: Prefs) => {
    const prev = readPrefs(settingsSnapshot)
    void save({
      settingsMerge: {
        leagueNotificationPrefs: {
          ...prev,
          ...next,
        },
      },
    })
  }

  return (
    <div className="min-h-0 flex-1 space-y-6 px-6 py-6 text-[13px] text-white/85" data-testid="settings-notifications-panel">
      <SettingsPanelHeading
        title="Notifications"
        subtitle="League-level notification defaults. Delivery still respects each member’s account and device settings."
      />

      <label className="block space-y-2">
        <span>Playoff Push alerts</span>
        <select className="block w-full rounded-lg bg-slate-900 p-3" disabled={disabled}
          value={p.playoffRace == null ? 'default' : String(p.playoffRace)}
          onChange={e=>push({playoffRace:e.target.value==='true'})}>
          {p.playoffRace == null && <option value="default">Default · AllFantasy on, imports off</option>}
          <option value="true">On</option>
          <option value="false">Off</option>
        </select>
        <span className="block text-xs text-white/60">Send a clinch or elimination alert when the result is certain. Members can mute matchup results.</span>
      </label>
      <p className="mb-2 text-[11px] leading-relaxed text-white/40" data-testid="notifications-member-owned">
        Trade, waiver and lineup alerts belong to each manager, who can turn them on or off for this league in their own
        notification settings.
      </p>

      <div className="space-y-2">
        <SettingsSectionLabel>League announcements</SettingsSectionLabel>
        <SettingsToggleRow
          label="Commissioner broadcasts"
          checked={commissionerBroadcasts}
          disabled={disabled}
          onChange={(v) => {
            setCommissionerBroadcasts(v)
            push({ commissionerBroadcasts: v })
          }}
        />
      </div>
    </div>
  )
}
