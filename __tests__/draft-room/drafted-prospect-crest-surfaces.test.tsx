/**
 * A drafted college prospect's school crest, on the surfaces that draw him from the pick.
 *
 * The server puts the stored crest on the pick (`DraftPickSnapshot.teamLogoUrl`). The board and the
 * roster panel each COPY a pick into their own shape field by field, and neither copied a crest, so
 * a tile guessed a logo from the school's name — an address that does not exist, or worse, one that
 * does: "UT Arlington Mavericks" drew the Dallas Mavericks' logo — and the roster list printed three
 * letters cut from the name. These tests render the real components.
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DraftBoard } from '@/components/app/draft-room/DraftBoard'
import { ResultsRosterPanel } from '@/components/app/draft-room/ResultsRosterPanel'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'

afterEach(cleanup)

const TENN = 'https://r2.thesportsdb.com/images/media/team/badge/tennessee.png'
const UTA = 'https://r2.thesportsdb.com/images/media/team/badge/ut-arlington.png'

const srcs = (container: HTMLElement) => [...container.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '')

const slotOrder = [1, 2].map((slot) => ({ slot, rosterId: `r${slot}`, displayName: `Team ${slot}` }))
const drafted = (over: Partial<DraftPickSnapshot> = {}): DraftPickSnapshot => ({
  id: 'pk1', overall: 1, round: 1, slot: 1, rosterId: 'r1', displayName: 'Team 1',
  playerName: 'Jalen Haralson', position: 'G', team: 'Tennessee Volunteers', byeWeek: null, playerId: 'espn:ncaab:1',
  tradedPickMeta: null, source: 'user', pickLabel: '1.01', createdAt: new Date(0).toISOString(), ...over,
})
const board = (picks: DraftPickSnapshot[]) =>
  render(<DraftBoard picks={picks} slotOrder={slotOrder} teamCount={2} rounds={2} draftType="snake" thirdRoundReversal={false} sport="NBA" />).container

describe('the board tile of a drafted college prospect', () => {
  it("draws the school crest the server put on the pick", () => {
    expect(srcs(board([drafted({ teamLogoUrl: TENN })]))).toContain(TENN)
  })

  it('does not guess a logo from the school name when the pick carries a crest', () => {
    const got = srcs(board([drafted({ teamLogoUrl: TENN })]))
    expect(got.filter((s) => s.includes('/teamlogos/'))).toEqual([])
  })

  it('never shows an NBA club for a school whose mascot is a club name', () => {
    const got = srcs(board([drafted({ playerName: 'Niko Bundalo', team: 'UT Arlington Mavericks', teamLogoUrl: UTA })]))
    expect(got).toContain(UTA)
    expect(got.some((s) => /teamlogos\/nba\/500\/dal/i.test(s))).toBe(false)
  })

  it('is unchanged for a pick that carries no crest — every pro', () => {
    const got = srcs(board([drafted({ playerName: 'Jalen Williams', team: 'OKC', playerId: 'nba-1' })]))
    expect(got).not.toContain(TENN)
    expect(got.some((s) => /teamlogos\/nba\/500\/okc/i.test(s))).toBe(true)
  })
})

describe('the my-team roster list', () => {
  const teams = [{ rosterId: 'r1', displayName: 'Me', isCurrentUser: true }]
  const row = (over: Record<string, unknown> = {}) =>
    [{ rosterId: 'r1', playerName: 'Jalen Haralson', position: 'G', team: 'Tennessee Volunteers', overall: 1, pickLabel: '1.01', ...over }]
  const panel = (picks: ReturnType<typeof row>) =>
    render(<ResultsRosterPanel teams={teams} picks={picks} currentUserRosterId="r1" starterSlots={{ G: 1 }} sport="NBA" />).container

  it("draws the school crest carried on the pick", () => {
    expect(srcs(panel(row({ teamLogoUrl: TENN })))).toContain(TENN)
  })

  it('prints the letters only when the pick carries no crest', () => {
    const without = panel(row())
    expect(srcs(without)).not.toContain(TENN)
    expect(without.textContent).toContain('TEN')
    cleanup()
    const withCrest = panel(row({ teamLogoUrl: TENN }))
    expect([...withCrest.querySelectorAll('span[aria-hidden]')].some((s) => s.textContent === 'TEN')).toBe(false)
  })
})
