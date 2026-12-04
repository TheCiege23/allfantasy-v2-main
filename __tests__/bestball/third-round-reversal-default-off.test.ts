/**
 * Third-round reversal is OFF by default for best ball, every sport and every caller (owner, 2026-12-04: best ball
 * audit section 4 item 4, "yes, default off"). Both best ball default sources used to switch it on for NFL snake:
 * `getDefaultBestBallSettings` (what an API or older caller's league is built from) and the preset contract
 * (`getBestBallDefaultContract`, the settings snapshot). The wizard already decided it from its own control (#4550).
 */
import { describe, expect, it } from 'vitest'
import { getDefaultBestBallSettings, normalizeBestBallSettings } from '@/lib/bestball/rules'
import { getBestBallDefaultContract } from '@/lib/league-concepts/bestBallDefaults'

describe('getDefaultBestBallSettings', () => {
  it.each([
    ['NFL', 'standard', 'snake'],
    ['NFL', 'underdog', 'snake'],
    ['NFL', 'standard', 'linear'],
    ['NCAAF', 'standard', 'snake'],
    ['NBA', 'standard', 'snake'],
  ] as const)('%s %s %s: off', (sport, mode, draftMode) => {
    expect(getDefaultBestBallSettings(sport, mode, draftMode).thirdRoundReversal).toBe(false)
  })
})

describe('normalizeBestBallSettings (the API path)', () => {
  it('an NFL snake league that says nothing about it: off', () => {
    expect(normalizeBestBallSettings({ sport: 'NFL', draftType: 'snake', conceptSetup: {} }).thirdRoundReversal).toBe(false)
    expect(normalizeBestBallSettings({ sport: 'NFL', draftType: 'snake', conceptSetup: { bestBall: { mode: 'standard' } } }).thirdRoundReversal).toBe(false)
  })

  it('a caller that asks for it gets it (positive control)', () => {
    expect(normalizeBestBallSettings({ sport: 'NFL', draftType: 'snake', conceptSetup: { thirdRoundReversal: true } }).thirdRoundReversal).toBe(true)
    expect(normalizeBestBallSettings({ sport: 'NFL', draftType: 'snake', conceptSetup: { bestBall: { thirdRoundReversal: true } } }).thirdRoundReversal).toBe(true)
  })
})

describe('the preset contract', () => {
  it('NFL snake: off, like every other sport and draft type', () => {
    expect(getBestBallDefaultContract({ sport: 'NFL', draftType: 'snake' })?.draftSettings.thirdRoundReversal).toBe(false)
  })
})
