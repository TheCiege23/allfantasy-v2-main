/**
 * The League Settings formatters (lib/league-settings-home). The Sleeper-style list page these once fed was
 * removed on 2026-12-02 (every setting lives in the Settings hub); its tests went with it.
 */
import { describe, expect, it } from 'vitest'
import { formatDraftDateTime, formatRosterSummary } from '@/lib/league-settings-home/buildLeagueSettingsHome'

describe('formatters', () => {
  it('summarises roster slots the Sleeper way', () => {
    expect(formatRosterSummary({ UTIL: 4, SUPER_UTIL: 1, BN: 4, IL: 1 })).toBe('UTIL ×4, SUPER_UTIL, 4 BN, 1 IL')
    expect(formatRosterSummary(null)).toBe('…')
  })
  it('shows the draft in the viewer’s zone', () => {
    expect(formatDraftDateTime('2026-10-20T00:00:00.000Z', 'America/New_York')).toBe('Mon Oct 19, 8:00 PM ET')
    expect(formatDraftDateTime(null)).toBe('Not scheduled')
  })
})
