import { describe, expect, it } from 'vitest'
import { corroboratedStats, verifyStudyIdentity } from '@/lib/core/forecast/studyEvidence'

describe('identity evidence', () => {
  const p = { playerId: '123', team: 'TEN', position: 'QB', playerName: 'Cam Example' }
  const map = { sleeperId: '123', currentTeam: 'TEN', position: 'QB', canonicalName: 'Cameron Example' }
  const fresh = { externalId: '123', team: 'TEN', position: 'QB', name: 'Cam Example' }
  it('requires an unambiguous matching catalog record for a short first name', () => {
    expect(verifyStudyIdentity(p, [map], [fresh])).toBe(true)
    expect(verifyStudyIdentity(p, [map], [])).toBe(false)
    expect(verifyStudyIdentity(p, [map], [fresh, fresh])).toBe(false)
    expect(verifyStudyIdentity(p, [map, map], [fresh])).toBe(false)
    expect(verifyStudyIdentity(p, [{ ...map, canonicalName: 'Charles Example' }], [fresh])).toBe(false)
    expect(verifyStudyIdentity(p, [{ ...map, canonicalName: 'Cameron Other' }], [fresh])).toBe(false)
    expect(verifyStudyIdentity(p, [{ ...map, currentTeam: 'PHI' }], [fresh])).toBe(false)
    expect(verifyStudyIdentity(p, [map], [{ ...fresh, position: 'RB' }])).toBe(false)
    expect(verifyStudyIdentity(p, [map], [{ ...fresh, externalId: '124' }])).toBe(false)
  })
  it('does not link another team’s defense', () => {
    expect(verifyStudyIdentity({ ...p, playerId: 'BUF', position: 'DEF' },
      [{ ...map, sleeperId: 'BUF', position: 'DEF', canonicalName: p.playerName }], [])).toBe(false)
  })
})

describe('reopened score audit', () => {
  const archive = { playerId: '123', position: 'WR', stats: { gp: 1, rec: 1, rec_yd: 21, pts_ppr: 3.1 } }
  const row = { id: '123', week: 2, stats: { rec: 1, rec_yds: 21 }, archive }
  it('compares the whole normalized component line and ignores generic points', () => {
    expect(corroboratedStats(row, 'WR')).toEqual(row.stats)
    for (const patch of [{ rec: 0 }, { rec_yd: 25 }, { rec_td: 1 }, { gp: 0 }, { rec: NaN }]) {
      expect(corroboratedStats({ ...row, archive: { ...archive, stats: { ...archive.stats, ...patch } } }, 'WR')).toBeNull()
    }
    expect(corroboratedStats({ ...row, id: 'other' }, 'WR')).toBeNull()
    expect(corroboratedStats(row, 'TE')).toBeNull()
    expect(corroboratedStats({ ...row, stats: { provider_stat_row: 1 } }, 'WR')).toBeNull()
    expect(corroboratedStats({ ...row, archive: null }, 'WR')).toBeNull()
  })
})
