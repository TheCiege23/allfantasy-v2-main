import { expect, it } from 'vitest'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

const input = { concept: 'salary_cap', sport: 'NFL', teamCount: 8, leagueName: 'Auction', scoringPreset: 'fb_half_ppr' }

it('defaults only missing salary-cap draft types to auction', () => {
  expect(validateCreatePayload(input)).toMatchObject({ ok: true, data: { draftType: 'auction' } })
  expect(validateCreatePayload({ ...input, draftType: 'snake' })).toMatchObject({ ok: true, data: { draftType: 'snake' } })
  expect(validateCreatePayload({ ...input, draftType: null }).ok).toBe(false)
  expect(validateCreatePayload({ ...input, concept: 'redraft' }).ok).toBe(false)
})
