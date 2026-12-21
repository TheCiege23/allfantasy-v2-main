import { expect, it } from 'vitest'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

import { sportRookieDraftCalendar } from '@/lib/dynasty-core/rookieDraftCalendar'
import { resolveCreatedSeasonWeeks } from '@/lib/redraft/createdSeasonLength'

it('keeps the salary-cap final after a late playoff start despite the dynasty default', () => {
  expect(resolveCreatedSeasonWeeks({
    leagueType: 'salary_cap', dynastyConfig: { regularSeasonWeeks: 14 },
    playoffStartWeek: 16, playoffTeams: 4, playoffWeeksPerRound: 1,
  }, 17)).toBe(17)
})

it('uses the college football calendar for stored season sport keys', () => {
  expect(sportRookieDraftCalendar('NCAAFB')).toBeTruthy()
  expect(sportRookieDraftCalendar('NCAAFB')).toEqual(sportRookieDraftCalendar('NCAAF'))
})

const input = { concept: 'salary_cap', sport: 'NFL', teamCount: 8, leagueName: 'Auction', scoringPreset: 'fb_half_ppr' }

it('defaults only missing salary-cap draft types to auction', () => {
  expect(validateCreatePayload(input)).toMatchObject({ ok: true, data: { draftType: 'auction' } })
  expect(validateCreatePayload({ ...input, draftType: 'snake' })).toMatchObject({ ok: true, data: { draftType: 'snake' } })
  expect(validateCreatePayload({ ...input, draftType: null }).ok).toBe(false)
  expect(validateCreatePayload({ ...input, concept: 'redraft' }).ok).toBe(false)
})
