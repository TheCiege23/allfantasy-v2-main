import { describe, expect, it } from 'vitest'

import {
  DEVY_SCALE,
  projectDevyOutlook,
  refuseMixedScaleGrade,
  type TradeAsset,
} from '@/lib/trade-intel/devyOutlook'

/**
 * The scenario these exist for: a manager runs one franchise across two
 * platforms — his NFL league on Sleeper, his college league on Fantrax — and
 * proposes a deal that moves a player on each side. Every number this repo holds
 * for the NFL half comes from a real trade market. Nothing prices the college
 * half: verified 2026-08-25, `DevyAdp` is empty and `DevyPlayer.devyAdp` is null
 * for all 1,718 rows. A grader that quietly reconciles the two halves hands him
 * a letter that rests entirely on an exchange rate nobody has ever tested.
 */

/** A well-scouted player: three of the four signals present. */
const BLUE_CHIP = {
  recruitingComposite: 0.98,
  breakoutAge: 19.2,
  projectedDraftRound: 1,
}

/** Nothing on file at all. */
const UNKNOWN = {}

const SEASON = 2026

describe('projectDevyOutlook', () => {
  it('tags every result with the devy scale, never a market scale', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2027,
      currentSeason: SEASON,
    })
    expect(out.scale).toBe(DEVY_SCALE)
    expect(out.scale).not.toBe('fantasycalc')
  })

  /**
   * ⚠ The draft-rate table is an empty placeholder until
   * scripts/devy-draft-rate-backfill.ts runs — blocked on the CFBD monthly
   * quota. So the bridge is wired but yields nothing, and null is the honest
   * answer for every player today.
   */
  it('does not estimate the chance he is drafted while no cohort has been measured', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2027,
      currentSeason: SEASON,
      position: 'WR',
      recruitingStars: 5,
    })
    expect(out.pReachesRelevance).toBeNull()
    expect(out.pSampleSize).toBeNull()
    expect(out.calibration).toBe('never-observed')
    expect(out.gaps.join(' ')).toMatch(/no historical cohort has been measured/)
  })

  it('reads position and stars off the player when not passed explicitly', () => {
    // Proves the lookup runs for existing callers too, rather than silently
    // skipping because two arguments were not threaded through.
    const out = projectDevyOutlook({
      player: { ...BLUE_CHIP, position: 'WR', recruitingStars: 5 },
      draftEligibleYear: 2027,
      currentSeason: SEASON,
    })
    expect(out.calibration).toBe('never-observed')
    expect(out.pReachesRelevance).toBeNull()
  })

  /*
   * ⚠ THIS TEST USED TO ASSERT THE PLACEHOLDER — `DRAFT_RATES` empty and
   * `measured: false`. The backfill has since run (recruit classes 2013-2020
   * against draft years 2016-2025), so that assertion is obsolete rather than
   * broken. It is replaced by the CONTRACT rather than by the numbers: exact
   * rates legitimately move every time the backfill is re-run against a newer
   * draft year, and a test pinned to them would fail on a correct refresh.
   */
  it('the table is measured, and says so in its provenance', async () => {
    const { DRAFT_RATES, DRAFT_RATE_PROVENANCE } = await import(
      '@/lib/devy/draftRates.generated'
    )
    expect(DRAFT_RATE_PROVENANCE.measured).toBe(true)
    expect(DRAFT_RATES.length).toBeGreaterThan(0)
    expect(DRAFT_RATE_PROVENANCE.totalRecruits).toBeGreaterThan(0)

    // Every cell carries its own denominator, so a consumer can always see how
    // much evidence a rate rests on rather than inferring it from the rate.
    for (const cell of DRAFT_RATES) {
      expect(cell.recruits).toBeGreaterThan(0)
      expect(cell.drafted).toBeLessThanOrEqual(cell.recruits)
      expect(cell.rate).toBeCloseTo(cell.drafted / cell.recruits, 5)
    }
  })

  /*
   * ⚠ THE POSITIVE CONTROL FOR THE WHOLE BRIDGE. Without this, deleting
   * `draftRateFor`'s lookup and returning null unconditionally would leave every
   * other test in this file green — they all assert the DEGRADED answer, which
   * is exactly what a broken bridge also produces.
   */
  it('returns a measured rate for a well-sampled cell', async () => {
    const { draftRateFor } = await import('@/lib/devy/draftRates.generated')
    const cell = draftRateFor('QB', 3)
    expect(cell).not.toBeNull()
    expect(cell!.recruits).toBeGreaterThanOrEqual(50)
    expect(cell!.rate).toBeGreaterThan(0)
    expect(cell!.rate).toBeLessThan(1)
  })

  /*
   * ⚠ AND THE SAMPLE FLOOR STILL BITES WHERE IT SHOULD. Five-star cells are the
   * most valuable devy assets and the smallest cohorts — QB 18, RB 27, WR 31,
   * TE 4 recruits — so all four sit under `minSample = 50` and must degrade to
   * null rather than quote a rate off a handful of players.
   */
  it('declines to state a rate for an under-sampled cell', async () => {
    const { draftRateFor } = await import('@/lib/devy/draftRates.generated')
    expect(draftRateFor('WR', 5)).toBeNull()
    expect(draftRateFor('TE', 5)).toBeNull()
  })

  it('always names the missing market, so a score is never mistaken for a price', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2027,
      currentSeason: SEASON,
    })
    expect(out.gaps.join(' ')).toMatch(/no market prices college players/)
    expect(out.basis).toMatch(/not a value/)
  })

  it('names the empty devy ADP rather than defaulting it', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2027,
      currentSeason: SEASON,
    })
    expect(out.missing).toContain('devyAdp')
    expect(out.gaps.join(' ')).toMatch(/devy ADP is empty/)
  })

  it('scores null — not zero — when no scouting signal exists at all', () => {
    const out = projectDevyOutlook({
      player: UNKNOWN,
      draftEligibleYear: 2027,
      currentSeason: SEASON,
      name: 'Nobody Onfile',
    })
    expect(out.score).toBeNull()
    expect(out.confidence).toBeNull()
    expect(out.basis).toMatch(/This is not a low score/)
  })

  it('discounts the wait: the same player is worth less the further out he is', () => {
    const near = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2026,
      currentSeason: SEASON,
    })
    const mid = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2028,
      currentSeason: SEASON,
    })
    const far = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2031,
      currentSeason: SEASON,
    })

    expect(near.horizonYears).toBe(0)
    expect(near.timeDiscount).toBe(1)
    // Counted from the next draft (2027), not from the season being played (corrected 2026-12-22).
    expect(mid.horizonYears).toBe(1)
    expect(far.horizonYears).toBe(4)

    expect(near.score).toBeGreaterThan(mid.score!)
    expect(mid.score).toBeGreaterThan(far.score!)
  })

  it('ranks on scouting alone when the eligibility year is unknown, and says so', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: null,
      currentSeason: SEASON,
    })
    expect(out.score).not.toBeNull()
    expect(out.horizonYears).toBeNull()
    expect(out.timeDiscount).toBeNull()
    expect(out.gaps.join(' ')).toMatch(/do not know which year he becomes draft-eligible/)
  })

  it('a player already past eligibility is not discounted twice', () => {
    const out = projectDevyOutlook({
      player: BLUE_CHIP,
      draftEligibleYear: 2024,
      currentSeason: SEASON,
    })
    expect(out.horizonYears).toBe(0)
    expect(out.timeDiscount).toBe(1)
  })
})

describe('refuseMixedScaleGrade', () => {
  const nflBack: TradeAsset = { label: 'Bijan Robinson', kind: 'nfl_player' }
  const nflPick: TradeAsset = { label: '2027 1st', kind: 'nfl_rookie_pick' }
  const devyWr: TradeAsset = { label: 'Jeremiah Smith', kind: 'devy_player' }
  const collegePick: TradeAsset = { label: '2027 college 1st', kind: 'college_pick' }

  it('lets an all-NFL trade through untouched', () => {
    expect(refuseMixedScaleGrade([nflBack, nflPick])).toBeNull()
  })

  it('lets an all-devy trade through untouched', () => {
    expect(refuseMixedScaleGrade([devyWr, collegePick])).toBeNull()
  })

  it('refuses to grade an NFL player against a devy player', () => {
    const verdict = refuseMixedScaleGrade([nflBack, devyWr])
    expect(verdict).not.toBeNull()
    expect(verdict!.gradeable).toBe(false)
    expect(verdict!.pricedAssets).toEqual(['Bijan Robinson'])
    expect(verdict!.devyAssets).toEqual(['Jeremiah Smith'])
    expect(verdict!.reason).toMatch(/inventing an exchange rate/)
  })

  /**
   * The label trap: "2027 1st" and "2027 college 1st" read almost the same and
   * are wildly different assets. Treating the college pick as an NFL rookie pick
   * prices it off the NFL rookie curve, which is the same error as pricing the
   * player off it.
   */
  it('treats a college pick as unpriced even when an NFL pick is the only other asset', () => {
    const verdict = refuseMixedScaleGrade([nflPick, collegePick])
    expect(verdict).not.toBeNull()
    expect(verdict!.pricedAssets).toEqual(['2027 1st'])
    expect(verdict!.devyAssets).toEqual(['2027 college 1st'])
  })

  it('names every asset on both sides so the manager can see what was and was not priced', () => {
    const verdict = refuseMixedScaleGrade([nflBack, nflPick, devyWr, collegePick])
    expect(verdict!.pricedAssets).toEqual(['Bijan Robinson', '2027 1st'])
    expect(verdict!.devyAssets).toEqual(['Jeremiah Smith', '2027 college 1st'])
    expect(verdict!.reason).toContain('Bijan Robinson')
    expect(verdict!.reason).toContain('2027 college 1st')
  })
})
