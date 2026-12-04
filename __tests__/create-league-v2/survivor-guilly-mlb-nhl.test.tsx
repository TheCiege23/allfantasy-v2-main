/**
 * Survivor Guilly in the create wizard for MLB and NHL (owner, 2026-12-02: "do 1"): the tile is offered, picking it
 * sets the format, and the body the wizard sends is one the server's create gate accepts with fitted rules.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (k: string) => k, tInterpolate: (k: string) => k }) }))

import { LeagueBasicsStep } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { resolveSGCreateConfig } from '@/lib/survivor-guillotine/createFit'

afterEach(cleanup)

const base = (sport: string): CreateLeagueV2State =>
  ({ ...DEFAULT_V2_STATE, sport, leagueType: 'redraft', teamCount: 12, name: 'SG', nameTouched: true, draftScheduleLater: true }) as CreateLeagueV2State

const PRESET: Record<string, string> = { MLB: 'mlb_points', NHL: 'nhl_points', NCAAB: 'ncaab_points', SOCCER: 'soc_points', NCAAF: 'ncaaf_half_ppr' }

describe.each(['MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF'])('%s Survivor Guilly from the wizard', (sport) => {
  it('🛑 the tile is offered and picking it sets the format with a points preset', () => {
    const onChange = vi.fn()
    const { container } = render(<LeagueBasicsStep state={base(sport)} onChange={onChange} fieldErrors={{}} />)
    const tile = container.querySelector('[data-testid="g30-league-type-survivor_guillotine"]') as HTMLElement | null
    expect(tile).not.toBeNull()
    fireEvent.click(tile!)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ leagueType: 'survivor_guillotine', scoringPresetId: PRESET[sport] }))
  })

  it('🛑 the body it sends passes the server gate and gets fitted Survivor Guilly rules', async () => {
    const onChange = vi.fn()
    const { container } = render(<LeagueBasicsStep state={base(sport)} onChange={onChange} fieldErrors={{}} />)
    fireEvent.click(container.querySelector('[data-testid="g30-league-type-survivor_guillotine"]')!)
    const picked = { ...base(sport), ...onChange.mock.calls[0]![0] } as CreateLeagueV2State
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')))
      return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
    }))
    try {
      await submitCreateLeagueV2(picked)
    } finally {
      vi.unstubAllGlobals()
    }
    expect(bodies).toHaveLength(1)
    const body = bodies[0] as { concept: string; sport: string; teamCount: number; conceptSetup?: Record<string, unknown> }
    expect(validateCreatePayload(body)).toMatchObject({ ok: true })
    const sg = resolveSGCreateConfig(body)
    expect(sg.kind).toBe('ok')
    if (sg.kind === 'ok') expect(sg.config).toMatchObject({ sport, teamCount: body.teamCount })
  })
})
