/**
 * 2026-11-29, area 3 (the draft room in every sport): soccer's pills read GKP 0/0, GK 0/0, DEF 0/0… because the
 * feed spells positions out, its badges read MIDF / FORW / GOAL, and a Midfielder's board tile was a different
 * colour from its MID badge. College basketball showed PG / SG / SF / PF pills that no G/F/C player can match.
 */
import { describe, expect, it } from 'vitest'

import { getPositionFilterOptionsForSport } from '@/lib/draft-room/SportDraftUIResolver'
import { poolPlayerMatchesPositionPill, soccerPoolPosition } from '@/lib/draft-room/draftPoolPositionGroups'
import { positionTintHex } from '@/lib/draft-room/positionTint'

const pills = (sport: string) => getPositionFilterOptionsForSport(sport).map((o) => o.value)

describe('draft room position pills', () => {
  it('soccer: one pill per position, and each counts the spelled-out players', () => {
    expect(pills('SOCCER')).toEqual(['All', 'GKP', 'DEF', 'MID', 'FWD'])
    const pool = ['Goalkeeper', 'Defender', 'DEF', 'Midfielder', 'Forward', 'FWD']
    const count = (pill: string) => pool.filter((p) => poolPlayerMatchesPositionPill(p, pill, { sport: 'SOCCER' })).length
    expect(['GKP', 'DEF', 'MID', 'FWD'].map(count)).toEqual([1, 2, 1, 2])
  })

  it('soccer: badges and board tiles share a name and a colour', () => {
    expect(['Midfielder', 'Forward', 'Defender', 'Goalkeeper'].map(soccerPoolPosition)).toEqual(['MID', 'FWD', 'DEF', 'GKP'])
    for (const [word, code] of [['Midfielder', 'MID'], ['Forward', 'FWD'], ['Defender', 'DEF'], ['Goalkeeper', 'GKP']])
      expect(positionTintHex(word, 'SOCCER')).toBe(positionTintHex(code, 'SOCCER'))
  })

  it('college basketball: only the positions its players carry', () => {
    expect(pills('NCAAB')).toEqual(['All', 'G', 'F', 'C'])
  })

  it('football keeps DEF as team defense', () => {
    expect(poolPlayerMatchesPositionPill('DST', 'DEF', { sport: 'NFL' })).toBe(true)
  })
})
