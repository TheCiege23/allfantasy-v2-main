/**
 * The public league template passes the REAL create validation in every offered sport, uses the
 * standard Guilly defaults (no conceptSetup, so each sport's own defaults apply), and carries no money.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { getAllowedSportsFromCatalog, getFallbackLeagueCreateOptionsCatalog, isAllowedDraftTypeFromCatalog } from '@/lib/league-creation/options-catalog'
import { buildPublicLeagueCreateBody } from '@/lib/public-quick-join/publicQuickJoinService'
import { PUBLIC_QUICK_JOIN_SPORTS } from '@/lib/public-quick-join/publicQuickJoinRules'

const catalog = getFallbackLeagueCreateOptionsCatalog()

describe('public chopped league template', () => {
  it.each(PUBLIC_QUICK_JOIN_SPORTS)('%s: validates as a 12-team Guilly league with sport defaults', (sport) => {
    const body = buildPublicLeagueCreateBody(sport, 1)
    expect(getAllowedSportsFromCatalog(catalog, 'guillotine')).toContain(sport)
    expect(isAllowedDraftTypeFromCatalog(catalog, 'guillotine', body.draftType)).toBe(true)
    const v = validateCreatePayload(body)
    expect(v.ok, v.ok ? '' : v.error).toBe(true)
    expect(body).toMatchObject({ concept: 'guillotine', sport, teamCount: 12 })
    expect(body).not.toHaveProperty('conceptSetup')
  })

  it('has no fee, dues or prize field', () => {
    const text = JSON.stringify(PUBLIC_QUICK_JOIN_SPORTS.map((s) => buildPublicLeagueCreateBody(s, 1))).toLowerCase()
    for (const word of ['fee', 'dues', 'prize', 'paid', 'payout', 'entry']) expect(text).not.toContain(word)
  })
})
