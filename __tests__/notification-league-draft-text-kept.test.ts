import { describe, expect, it } from 'vitest'
import { followGlobal, muteLeague, toggleCategory } from '@/lib/notification-settings/leagueOverrideEdits'
import { buildResetNotificationPreferences } from '@/lib/notification-settings/resetNotificationPreferences'
import { mergeNotificationPreferences } from '@/lib/notification-settings/mergeNotificationPreferences'
import type { NotificationPreferences } from '@/lib/notification-settings/types'

/*
 * `leagues[id].draftReminderText` is a manager's "text me a reminder for the draft" opt-in, set from
 * the league's Draft tab (app/api/leagues/[leagueId]/draft-reminder-text). It shares the per-league
 * entry with the notification mutes — and the three edits Settings › Notifications makes to that
 * entry wrote `{}` for "no opinion", which the one-level server merge stores as the whole entry.
 * The opt-in went with it: no error, and no text on draft day.
 *
 * Every case below runs the REAL edit through the REAL merge, then reads the stored value.
 */

const stored = (leagues: NotificationPreferences['leagues']): Record<string, unknown> => ({
  globalEnabled: true,
  aiSettings: { keep: true },
  leagues,
})

const save = (before: Record<string, unknown>, draft: NotificationPreferences) =>
  mergeNotificationPreferences(before, draft as unknown as Record<string, unknown>) as NotificationPreferences

describe('a league draft-text opt-in survives Settings › Notifications', () => {
  it('"Follow my settings" clears the mutes and keeps the opt-in', () => {
    const before = stored({ L1: { enabled: false, mutedCategories: ['trade_proposals'], draftReminderText: true } })
    const after = save(before, followGlobal(before as NotificationPreferences, 'L1'))
    expect(after.leagues?.L1).toEqual({ draftReminderText: true })
  })

  it('unmuting the last muted category keeps the opt-in', () => {
    const before = stored({ L1: { mutedCategories: ['trade_proposals'], draftReminderText: true } })
    const after = save(before, toggleCategory(before as NotificationPreferences, 'L1', 'trade_proposals', false))
    expect(after.leagues?.L1?.draftReminderText).toBe(true)
    expect(after.leagues?.L1?.mutedCategories ?? []).toEqual([])
  })

  it('"Reset to defaults" resets the mutes and keeps the opt-in', () => {
    const before = stored({
      L1: { enabled: false, draftReminderText: true },
      L2: { mutedCategories: ['trade_proposals'] },
    })
    const after = save(before, buildResetNotificationPreferences(before as NotificationPreferences))
    expect(after.leagues?.L1).toEqual({ draftReminderText: true })
    expect(after.leagues?.L2).toEqual({})
  })

  it('keeps an explicit "no" as well — it is the manager’s answer, not an absence', () => {
    const before = stored({ L1: { enabled: false, draftReminderText: false } })
    const after = save(before, followGlobal(before as NotificationPreferences, 'L1'))
    expect(after.leagues?.L1).toEqual({ draftReminderText: false })
  })

  it('still writes a bare {} when there is no opt-in to keep (control)', () => {
    const before = stored({ L1: { enabled: false, mutedCategories: ['trade_proposals'] } })
    expect(save(before, followGlobal(before as NotificationPreferences, 'L1')).leagues?.L1).toEqual({})
    expect(save(before, buildResetNotificationPreferences(before as NotificationPreferences)).leagues?.L1).toEqual({})
  })

  it('muting a league never touched the opt-in (control)', () => {
    const before = stored({ L1: { draftReminderText: true } })
    expect(save(before, muteLeague(before as NotificationPreferences, 'L1')).leagues?.L1).toEqual({
      draftReminderText: true,
      enabled: false,
    })
  })
})
