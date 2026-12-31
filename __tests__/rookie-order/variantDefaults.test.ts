import { describe, expect, it, vi } from 'vitest'
import { getDevyConfig, upsertDevyConfig } from '@/lib/devy/DevyLeagueConfig'
import { getC2CConfig, upsertC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { DYNASTY_SPORT_CONFIGS } from '@/lib/dynasty-core/dynastySportConfig'

import { DEVY_DYNASTY_VARIANT } from '@/lib/devy/types'
import { MERGED_DEVY_C2C_VARIANT } from '@/lib/merged-devy-c2c/types'

const db = vi.hoisted(() => {
  const config = () => ({ findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() })
  return {
    league: { findUnique: vi.fn() },
    devyLeagueConfig: config(),
    c2CLeagueConfig: config(),
  }
})
vi.mock('@/lib/prisma', () => ({ prisma: db }))

describe('rookie defaults across formats', () => {
  it('uses Max PF in every sport preset', () => {
    for (const sport of Object.values(DYNASTY_SPORT_CONFIGS)) {
      expect(sport.rookieDraftOrderMethod).toBe('max_pf')
    }
  })
  for (const [name, read, save, table] of [
    ['Devy', getDevyConfig, upsertDevyConfig, db.devyLeagueConfig],
    ['C2C', getC2CConfig, upsertC2CConfig, db.c2CLeagueConfig],
  ] as const) {
    it(name + ' defaults to linear Max PF without overwriting explicit choices', async () => {
      db.league.findUnique.mockResolvedValue({ sport: 'NFL', leagueVariant: name === 'Devy' ? DEVY_DYNASTY_VARIANT : MERGED_DEVY_C2C_VARIANT })
      const defaults = { rookieDraftType: 'linear', rookiePickOrderMethod: 'max_pf' }
      expect(await read('league')).toMatchObject(defaults)
      await save('league', {})
      const { create, update } = table.upsert.mock.calls.at(-1)![0]
      expect(create).toMatchObject(defaults)
      expect(update).not.toHaveProperty('rookieDraftType')
      expect(update).not.toHaveProperty('rookiePickOrderMethod')
      const override = { rookieDraftType: 'snake', rookiePickOrderMethod: 'reverse_standings' }
      await save('league', override)
      expect(table.upsert.mock.calls.at(-1)![0]).toMatchObject({ create: override, update: override })
    })
  }
})
