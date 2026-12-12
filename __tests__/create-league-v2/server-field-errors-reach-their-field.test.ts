import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  fieldErrorKeysForPath,
  parseServerFieldErrors,
  stepForServerFieldErrors,
} from '@/lib/create-league-v2/serverFieldErrors'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { DEFAULT_V2_STATE } from '@/lib/create-league-v2/state'

/*
 * 2026-12-11: the parser kept only the text before the first dot of the server's error path, so
 * `conceptSetup.totalCap` was filed under `conceptSetup` — a key no field reads — and none of the
 * server's draft, cap or schedule refusals ever showed beside its field.
 */
describe('a server refusal is filed under the key the wizard renders', () => {
  it.each([
    ['conceptSetup.totalCap', 'conceptSetup.totalCap'],
    ['conceptSetup.auctionHoldback', 'conceptSetup.auctionHoldback'],
    ['conceptSetup.draftDate', 'draftDate'],
    ['conceptSetup.draftTime', 'draftTime'],
    ['conceptSetup.draftTimezone', 'timezone'],
    ['conceptSetup.tePremiumPoints', 'tePremium'],
    ['concept', 'leagueType'],
    ['teamCount', 'teamCount'],
    ['draftType', 'draftType'],
    ['scoringPreset', 'scoringPreset'],
  ])('%s -> %s', (path, wizardKey) => {
    const errors = parseServerFieldErrors([{ path, message: 'refused' }])
    expect(errors[wizardKey]).toBe('refused')
  })

  it('keeps the first segment too, so nothing that read the old key loses it', () => {
    expect(fieldErrorKeysForPath('conceptSetup.totalCap')).toEqual(['conceptSetup.totalCap', 'conceptSetup'])
  })

  it('[control] the request-level paths are general, and the first message for a key wins', () => {
    const errors = parseServerFieldErrors([
      { path: 'body', message: 'bad json' },
      { path: 'teamCount', message: 'first' },
      { path: 'teamCount', message: 'second' },
      { message: 'no path' },
      { path: 'teamCount' },
    ])
    expect(errors.general).toBe('bad json')
    expect(errors.teamCount).toBe('first')
  })

  it('every key the wizard reads for a server path is one the wizard actually renders', () => {
    const wizard = readFileSync(join(process.cwd(), 'components/create-league-v2/CreateLeagueWizard.tsx'), 'utf8')
    for (const key of ['conceptSetup.totalCap', 'conceptSetup.auctionHoldback', 'draftDate', 'draftTime', 'timezone', 'tePremium', 'leagueType', 'teamCount', 'draftType', 'scoringPreset', 'leagueName']) {
      const read = new RegExp(`fieldErrors\\??\\.?(\\[['"]${key.replace('.', '\\.')}['"]\\]|\\.${key}\\b)`)
      expect(read.test(wizard), key).toBe(true)
    }
  })
})

describe('the step that shows a refused field', () => {
  it.each([
    [{ leagueType: 'x' }, 'basics'],
    [{ teamCount: 'x' }, 'basics'],
    [{ 'conceptSetup.totalCap': 'x', conceptSetup: 'x' }, 'draft'],
    [{ draftDate: 'x' }, 'draft'],
    [{ scoringPreset: 'x' }, 'draft'],
  ] as const)('%j opens %s', (errors, step) => {
    expect(stepForServerFieldErrors(errors)?.step).toBe(step)
  })

  it('[control] an error no step draws stays on Review', () => {
    expect(stepForServerFieldErrors({ general: 'x', sport: 'x' })).toBeNull()
    expect(stepForServerFieldErrors(null)).toBeNull()
  })
})

describe('submit hands the wizard keys it can draw', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a refused cap and draft date come back under the wizard keys', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        success: false,
        error: 'Invalid league settings',
        errors: [
          { path: 'conceptSetup.totalCap', message: 'Cap too low' },
          { path: 'conceptSetup.draftDate', message: 'Choose a valid draft date' },
        ],
      }),
    }))
    const result = await submitCreateLeagueV2({ ...DEFAULT_V2_STATE, leagueType: 'redraft', scoringPresetId: 'fb_half_ppr', name: 'Refused league' })
    expect(result.ok).toBe(false)
    expect(result.fieldErrors?.['conceptSetup.totalCap']).toBe('Cap too low')
    expect(result.fieldErrors?.draftDate).toBe('Choose a valid draft date')
  })
})
