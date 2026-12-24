import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The import sport gate: `supportedSports` in provider-ui-config.ts is enforced for Yahoo.
 *
 * 🛑 IT WAS DISPLAY-ONLY. The import page printed each provider's sports and the pipeline imported
 * any sport the provider returned. This file pins, in the real pipeline:
 *   - every provider's listed sports still pass;
 *   - for Yahoo, a sport it is not listed for, or no sport at all, is refused with UNSUPPORTED_SPORT;
 *   - for the live providers, a sport they are not listed for but AllFantasy runs is NOT refused, while
 *     a sport AllFantasy does not run, or no sport at all, is (owner, 2026-10-25).
 *
 * The provider fetch services and the adapter normalization are stubbed so the test isolates the
 * gate itself; each stub returns `league.sport` exactly as that provider's adapter spells it
 * (uppercase LeagueSport — ESPN hardcodes 'NFL'/'MLB', MFL 'NFL', Fantrax and Fleaflicker run
 * `normalizeToSupportedSport`, Sleeper and Yahoo uppercase the provider's code). No network.
 */

const sportBox = vi.hoisted(() => ({ sport: 'NFL' as string | null, sleeperRaw: undefined as string | null | undefined }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: { findMany: vi.fn(async () => []) },
    deletedLeagueTombstone: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}))

vi.mock('@/lib/league-import/ImportNormalizationPipeline', () => ({
  runImportNormalizationPipeline: vi.fn(async () => ({ league: { sport: sportBox.sport } })),
}))

vi.mock('@/lib/league-import/sleeper/SleeperLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchSleeperLeagueForImport: vi.fn(async () => {
    const raw = sportBox.sleeperRaw === undefined ? sportBox.sport?.toLowerCase() : sportBox.sleeperRaw
    return { league: { league_id: 'sl-1', ...(raw ? { sport: raw } : {}) } }
  }),
}))
vi.mock('@/lib/league-import/espn/EspnLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchEspnLeagueForImport: vi.fn(async () => ({})),
}))
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchYahooLeagueForImport: vi.fn(async () => ({})),
}))
vi.mock('@/lib/league-import/mfl/MflLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchMflLeagueForImport: vi.fn(async () => ({})),
}))
vi.mock('@/lib/league-import/fantrax/FantraxLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchFantraxLeagueForImport: vi.fn(async () => ({})),
}))
vi.mock('@/lib/league-import/fleaflicker/FleaflickerLeagueFetchService', async (orig) => ({
  ...(await orig<object>()),
  fetchFleaflickerLeagueForImport: vi.fn(async () => ({})),
}))

import {
  IMPORT_PROVIDER_UI_OPTIONS,
  checkImportSportSupported,
  type ImportSupportedSport,
} from '@/lib/league-import/provider-ui-config'
import { runImportedLeagueNormalizationPipeline } from '@/lib/league-import/ImportedLeagueNormalizationPipeline'
import type { ImportProvider } from '@/lib/league-import/types'

const ALL: ImportSupportedSport[] = ['NFL', 'NCAAF', 'MLB', 'NBA', 'NHL']

/* Pinned here, so a change to any provider's list is a conscious edit in two places. */
const EXPECTED: Record<ImportProvider, ImportSupportedSport[]> = {
  sleeper: ['NFL'],
  espn: ['NFL', 'MLB'],
  yahoo: ['NFL', 'NBA'],
  fantrax: ['NFL', 'NCAAF', 'MLB', 'NBA', 'NHL', 'NCAAB', 'SOCCER'],
  mfl: ['NFL'],
  fleaflicker: ['NFL'],
}

async function runFor(provider: ImportProvider, sport: string | null, extra: { refreshOfImportedLeague?: boolean } = {}) {
  sportBox.sport = sport
  return runImportedLeagueNormalizationPipeline({ provider, sourceId: 'src-1', userId: 'u1', ...extra })
}

beforeEach(() => {
  sportBox.sport = 'NFL'
  sportBox.sleeperRaw = undefined
})

describe('Yahoo baseball and hockey: the preview list only', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('imports basketball with no preview list at all', async () => {
    vi.stubEnv('YAHOO_PREVIEW_USER_IDS', '')
    expect((await runFor('yahoo', 'NBA')).success).toBe(true)
  })

  it.each(['MLB', 'NHL'])('imports %s for an account on the list, and for nobody else', async (sport) => {
    vi.stubEnv('YAHOO_PREVIEW_USER_IDS', 'someone-else, u1')
    expect((await runFor('yahoo', sport)).success).toBe(true)
    vi.stubEnv('YAHOO_PREVIEW_USER_IDS', 'someone-else')
    expect(await runFor('yahoo', sport)).toMatchObject({ success: false, code: 'UNSUPPORTED_SPORT' })
  })

  it('opens no other sport, and says which ones are open', async () => {
    vi.stubEnv('YAHOO_PREVIEW_USER_IDS', 'u1')
    const out = await runFor('yahoo', 'NCAAF')
    expect(out).toMatchObject({ success: false, code: 'UNSUPPORTED_SPORT' })
    expect(JSON.stringify(out)).toContain('NFL, NBA, MLB, NHL')
  })
})

describe('import sport gate — every provider', () => {
  it('the config lists the sports this test expects (update both deliberately)', () => {
    for (const option of IMPORT_PROVIDER_UI_OPTIONS) {
      expect([...option.supportedSports]).toEqual(EXPECTED[option.provider])
    }
    expect(IMPORT_PROVIDER_UI_OPTIONS.map((o) => o.provider).sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  for (const [provider, listed] of Object.entries(EXPECTED) as Array<[ImportProvider, ImportSupportedSport[]]>) {
    describe(provider, () => {
      for (const sport of listed) {
        it(`imports a listed sport: ${sport}`, async () => {
          const out = await runFor(provider, sport)
          expect(out.success).toBe(true)
        })
      }

      const unlisted = ALL.filter((s) => !listed.includes(s))
      if (provider === 'yahoo') {
        for (const sport of unlisted) {
          it(`refuses an unlisted sport: ${sport}`, async () => {
            const out = await runFor(provider, sport)
            expect(out.success).toBe(false)
            if (out.success) return
            expect(out.code).toBe('UNSUPPORTED_SPORT')
            expect(out.error).toContain(`this league is ${sport}`)
          })
        }

        it('refuses a league with no sport rather than defaulting it', async () => {
          const out = await runFor(provider, null)
          expect(out.success).toBe(false)
          if (out.success) return
          expect(out.code).toBe('UNSUPPORTED_SPORT')
          expect(out.error).toMatch(/did not say which sport/)
        })
      } else {
        for (const sport of unlisted) {
          it(`live importer: an unlisted sport AllFantasy runs (${sport}) is not refused`, async () => {
            const out = await runFor(provider, sport)
            expect(out.success).toBe(true)
          })
        }

        it('refuses a sport AllFantasy does not run', async () => {
          const out = await runFor(provider, 'LOL')
          expect(out.success).toBe(false)
          if (out.success) return
          expect(out.code).toBe('UNSUPPORTED_SPORT')
          expect(out.error).toContain('is LOL')
        })

        it('refuses a league with no sport rather than defaulting it', async () => {
          const out = await runFor(provider, null)
          expect(out.success).toBe(false)
          if (out.success) return
          expect(out.error).toMatch(/did not say which sport/)
        })
      }
    })
  }

  it.each(['sleeper', 'espn', 'yahoo', 'mfl', 'fleaflicker'] as const)('%s still requires a Soccer mapping', async (provider) => {
    expect(await runFor(provider, 'SOCCER')).toMatchObject({ success: false, code: 'UNSUPPORTED_SPORT' })
  })

  it('Sleeper: a league Sleeper sent without a sport is refused even though the mapper says NFL', async () => {
    sportBox.sleeperRaw = null
    const out = await runFor('sleeper', 'NFL')
    expect(out.success).toBe(false)
    if (out.success) return
    expect(out.code).toBe('UNSUPPORTED_SPORT')
    expect(out.error).toMatch(/Sleeper did not say which sport/)
  })

  it('a refresh of an already-imported league is not gated (it must keep syncing)', async () => {
    const lol = await runFor('sleeper', 'LOL', { refreshOfImportedLeague: true })
    expect(lol.success).toBe(true)

    const out = await runFor('sleeper', 'NBA', { refreshOfImportedLeague: true })
    expect(out.success).toBe(true)
  })
})

describe('checkImportSportSupported', () => {
  it('normalises case and whitespace', () => {
    expect(checkImportSportSupported('espn', ' mlb ')).toEqual({ ok: true, sport: 'MLB' })
  })

  it('names the provider and its sports in the refusal', () => {
    const out = checkImportSportSupported('yahoo', 'NHL')
    expect(out).toEqual({
      ok: false,
      reason: 'unsupported',
      message: 'Yahoo imports support NFL, NBA leagues right now — this league is NHL, so it was not imported. Nothing was saved.',
    })
  })

  it('treats empty and missing as missing, never as NFL', () => {
    expect(checkImportSportSupported('yahoo', '').ok).toBe(false)
    expect(checkImportSportSupported('yahoo', undefined)).toMatchObject({ ok: false, reason: 'missing' })
  })
})
