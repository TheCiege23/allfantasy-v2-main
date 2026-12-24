/**
 * Pirate Deck audit fixes (2026-11-22, pirate audit items 1 and 3–8).
 *
 * 1 light mode: the deck was hard-coded dark; light mode turned its text dark on navy.
 * 3 a claim you must act on sat under your whole roster (~1,950px down on a phone).
 * 4 commissioner review (a ~70-word rule, evidence box, five controls) was open on every claim card.
 * 5 claim cards read "Week 6 · pending" and "Winner → Loser", and plunder could print a raw player id.
 * 6 a second, differently-labelled rules editor lived on the deck; the one in Settings is the editor now.
 * 7 slot types printed raw ("starter", "ir"), and "Still editable" / "League schedule time".
 * 8 the banner repeated the league name the page header already shows.
 */
import React from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))

import { PirateHome, type PirateDashboard } from '@/components/pirate/PirateHome'
import { reviewReasonFor } from '@/lib/pirate/weeklyGuide'
import { pirateHouseRuleLines } from '@/lib/pirate/rules'

const pl = (id: string, name: string, pos: string, slot: string) => ({ id, playerId: id, playerName: name, position: pos, team: 'X', slotType: slot })
const ROSTERS = [
  { id: 'me', ownerId: 'u1', ownerName: 'You', teamName: 'Black Pearl Ballers', players: [pl('p1', 'Josh Allen', 'QB', 'starter'), pl('p2', 'Garrett Wilson', 'WR', 'starter'), pl('p3', 'Christian Watson', 'WR', 'ir'), pl('p4', 'Jaylen Waddle', 'WR', 'bench')] },
  { id: 'rival', ownerId: 'u2', ownerName: 'Morgan', teamName: 'Davy Jones Lockers', players: [pl('q1', 'Lamar Jackson', 'QB', 'starter'), pl('q7', 'DK Metcalf', 'WR', 'bench')] },
  { id: 'other', ownerId: 'u3', ownerName: 'Sam', teamName: 'Jolly Rogers', players: [pl('o1', 'Jalen Hurts', 'QB', 'starter')] },
]
const claim = (over: Record<string, unknown>) => ({
  id: 'c', week: 6, winnerRosterId: 'me', loserRosterId: 'rival', playerId: null, offeredPlayerId: null, counterPlayerId: null, status: 'awaiting_selection',
  deadlineAt: null, selectionDeadlineAt: '2026-11-24T20:00:00Z', overflowGraceUntil: null, transferredAt: null, resolutionNote: null, scoreCorrectionNeedsReversal: false, ...over,
})
function data(claims: unknown[], extra: Record<string, unknown> = {}) {
  return {
    league: { id: 'L', name: 'Plunder Bay', sport: 'NFL', rosterLimit: 10 },
    rules: { protectionLimit: 3, claimHours: 24, selectionHours: 24, overflowGraceHours: 24, playoffClaims: false },
    season: { playoffStartWeek: 15 }, week: 7, lockAt: '2026-11-26T18:00:00Z', canEditProtections: true, myRosterId: 'me',
    rosters: ROSTERS, protections: [{ rosterId: 'me', week: 7, playerIds: ['p1'], status: 'active', voidReason: null }],
    lineupRulings: [], lineupPreviews: {}, lineupEvidence: {}, claims, ...extra,
  }
}

// The fixtures carry fixed dates (deadline 2026-11-25T20:00Z, lock 2026-11-26), so the real clock turned
// "nothing flagged" into "deadline passed" at 20:00Z on 2026-11-25 and the deck opened the review on its own.
// Pin Date (only Date, so findBy* timers still run) to a moment those fixtures were written for.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-23T12:00:00Z')) })
afterAll(() => { vi.useRealTimers() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function deck(payload: unknown, commissioner = true) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }))
  const { container } = render(<PirateHome leagueId="L" isCommissioner={commissioner} />)
  await screen.findByTestId('pirate-protection-deck')
  return container
}
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('Pirate Deck reads in light mode (1)', () => {
  it('scopes itself and uses no class the global light-mode rule rewrites, nor a fixed colour', async () => {
    const el = await deck(data([claim({})]))
    expect(el.firstElementChild?.classList.contains('pr')).toBe(true)
    const offenders = Array.from(el.querySelectorAll('*')).map((n) => n.getAttribute('class') ?? '')
      .filter((c) => /text-white|text-slate|bg-\[#|from-\[#|via-\[#|to-\[#|bg-black|text-amber|bg-amber|text-cyan|text-emerald|bg-emerald|text-rose|text-red|bg-red|accent-amber/.test(c))
    expect(offenders).toEqual([])
  })
})

/**
 * A claim deadline that has not passed. It was a fixed date (2026-11-25T20:00Z); the deck opens the
 * commissioner review on an overdue claim, so the suite began failing the moment that date went by.
 */
const NOT_YET_DUE = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()

describe('A claim you must act on comes first (3)', () => {
  it('puts the claim board above the protection deck while you have a pick to make', async () => {
    await deck(data([claim({})]))
    expect(before(screen.getByTestId('pirate-claim-board'), screen.getByTestId('pirate-protection-deck'))).toBe(true)
  })
  it('keeps the protection deck first when no claim needs you', async () => {
    await deck(data([claim({ winnerRosterId: 'other', loserRosterId: 'rival' })]))
    expect(before(screen.getByTestId('pirate-protection-deck'), screen.getByTestId('pirate-claim-board'))).toBe(true)
  })
})

describe('Commissioner review folds away until it is needed (4)', () => {
  it('offers retry and void for an overdue queue without offering another lineup ruling', async () => {
    await deck(data([claim({ winnerRosterId: 'other', status: 'queued', playerId: 'q7', deadlineAt: '2026-11-22T20:00:00Z' })]))
    expect(screen.getByText(/Transfer paused/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry overdue transfer' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Void claim' })).toBeTruthy()
    expect(screen.queryByLabelText('Lock-time lineup and replacement evidence')).toBeNull()
  })
  it('is closed on a claim with nothing flagged', async () => {
    await deck(data([claim({ winnerRosterId: 'other', status: 'pending', playerId: 'q7', deadlineAt: NOT_YET_DUE })]))
    const review = screen.getByTestId('pirate-commish-review-c') as HTMLDetailsElement
    expect(review.tagName).toBe('DETAILS')
    expect(review.open).toBe(false)
  })
  it('opens itself when the losing lineup is flagged on another team’s claim', async () => {
    await deck(data([claim({ winnerRosterId: 'other' })], { lineupPreviews: { c: { issues: ['TE slot empty at lock'], reason: 'No tight end started.' } } }))
    expect((screen.getByTestId('pirate-commish-review-c') as HTMLDetailsElement).open).toBe(true)
  })
  it('stays folded on the commissioner’s own claim, and says it needs a look (2026-11-24)', async () => {
    await deck(data([claim({})], { lineupPreviews: { c: { issues: ['TE slot empty at lock'], reason: 'No tight end started.' } } }))
    const review = screen.getByTestId('pirate-commish-review-c') as HTMLDetailsElement
    expect(review.open).toBe(false)
    expect(review.querySelector('summary')?.textContent).toBe('Commissioner review · needs a look')
  })
})

describe('Claim cards say what is happening (5)', () => {
  it('tells the losing manager who is taking whom', async () => {
    await deck(data([claim({ winnerRosterId: 'other', loserRosterId: 'me', status: 'pending', playerId: 'p2', deadlineAt: NOT_YET_DUE })]), false)
    const card = screen.getByTestId('pirate-claim-c')
    expect(card.textContent).toMatch(/Jolly Rogers is taking Garrett Wilson from you/)
    expect(card.textContent).toMatch(/Waiting for your answer/)
    expect(card.textContent).not.toMatch(/→|\bpending\b|awaiting selection/i)
  })
  it('tells the winner to pick', async () => {
    await deck(data([claim({})]), false)
    expect(screen.getByTestId('pirate-claim-c').textContent).toMatch(/You beat Davy Jones Lockers\. Pick one unlocked player/)
  })
  it('names a plundered player even after he has left the winner’s roster', async () => {
    const el = await deck(data([claim({ status: 'transferred', playerId: 'q7', selectionDeadlineAt: null })]))
    const plunder = within(el).getByTestId('pirate-plunder')
    expect(plunder.textContent).toMatch(/DK Metcalf/)
    expect(plunder.textContent).not.toMatch(/\bq7\b/)
  })
})

describe('A missed steal can be reopened (owner, 2026-12-23)', () => {
  const missed = (over: Record<string, unknown> = {}) => claim({
    id: 'm', status: 'passed', selectionDeadlineAt: null, resolutionNote: 'The selection deadline ended without a pick.', missedSteal: true, ...over,
  })

  it('gives the commissioner one button, which waits for a reason and sends it', async () => {
    await deck(data([missed({ winnerRosterId: 'other' })]))
    const row = screen.getByTestId('pirate-missed-m')
    expect(row.querySelector('summary')?.textContent).toBe('Week 6: Jolly Rogers didn’t pick a player from Davy Jones Lockers in time.')
    const button = within(row).getByRole('button', { name: 'Reopen this steal', hidden: true }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(within(row).getByLabelText('Reason for reopening the Week 6 steal'), { target: { value: 'Sam was on a flight' } })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/claims/m/commissioner'))).toBe(true))
    const sent = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/claims/m/commissioner'))!
    expect(JSON.parse(String(sent[1]!.body))).toEqual({ action: 'restore', reason: 'Sam was on a flight' })
  })

  it('tells the manager who missed it, without a button, and tells nobody else', async () => {
    await deck(data([missed()]), false)
    const list = screen.getByTestId('pirate-missed-steals')
    expect(list.textContent).toMatch(/Week 6: You didn’t pick a player from Davy Jones Lockers in time\. Your commissioner can reopen it\./)
    expect(within(list).queryByRole('button')).toBeNull()
    cleanup()
    await deck(data([missed({ winnerRosterId: 'other' })]), false)
    expect(screen.queryByTestId('pirate-missed-steals')).toBeNull()
  })

  it('shows every steal missed in the newest week, and folds earlier weeks', async () => {
    const week6 = Array.from({ length: 6 }, (_, i) => missed({ id: `m${i}`, winnerRosterId: 'other' }))
    await deck(data([...week6, missed({ id: 'old', week: 3, winnerRosterId: 'other' })]))
    const earlier = screen.getByTestId('pirate-missed-earlier') as HTMLDetailsElement
    expect(earlier.open).toBe(false)
    expect(earlier.querySelector('summary')?.textContent).toBe('Earlier weeks (1)')
    expect(within(earlier).getByTestId('pirate-missed-old')).toBeTruthy()
    for (const { id } of week6) expect(earlier.contains(screen.getByTestId(`pirate-missed-${id}`))).toBe(false)
  })

  it('names the team that missed the pick in the review list, and opens its row', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await deck(data([missed({ winnerRosterId: 'other' })]))
    fireEvent.click(screen.getByRole('button', { name: /Week 6 · Missed pick · Jolly Rogers/ }))
    expect((screen.getByTestId('pirate-missed-m') as HTMLDetailsElement).open).toBe(true)
  })

  it('lists nothing for a pass the server did not mark as reopenable', async () => {
    await deck(data([missed({ missedSteal: false })]))
    expect(screen.queryByTestId('pirate-missed-steals')).toBeNull()
  })

  it('asks the commissioner for a look at the newest week only', () => {
    const board = data([]) as unknown as PirateDashboard
    const reason = (week: number) => reviewReasonFor(board, missed({ week }) as never, Date.now())
    expect(reason(6)).toBe('Missed pick')
    expect(reason(4)).toBeNull()
  })
})

describe('One rules editor (6)', () => {
  it('lists the optional rules a league uses in plain words, and no card when it uses none', async () => {
    expect(pirateHouseRuleLines({ maxStealsPerSeason: 1, stealCooldownWeeks: 1 })).toEqual([
      'Each team can steal 1 player a season.', 'Wait 1 week before stealing from the same team again.'])
    expect(pirateHouseRuleLines({})).toEqual([])
    await deck(data([]))
    expect(screen.queryByTestId('pirate-house-rules')).toBeNull()
    cleanup()
    await deck(data([], { rules: { ...data([]).rules, standingsLocks: true } }), false)
    expect(within(screen.getByTestId('pirate-house-rules')).getAllByRole('listitem')).toHaveLength(1)
  })

  it('sends the commissioner to Settings instead of a second editor on the deck', async () => {
    await deck(data([]))
    expect(screen.queryByRole('button', { name: 'Save Pirate rules' })).toBeNull()
    // Straight to the Pirate rules editor. The bare Settings tab had no Pirate rules card to find (2026-12-23).
    expect(screen.getByRole('link', { name: /Change Pirate rules/ }).getAttribute('href')).toBe('/league/L?view=settings&settingsPanel=pirate-rules')
  })
})

describe('Plain words and one headline (7, 8)', () => {
  it('prints slot types as words and drops the code-like status lines', async () => {
    const el = await deck(data([]))
    expect(within(screen.getByTestId('pirate-protection-deck')).getByText(/WR · X · IR/)).toBeTruthy()
    expect(el.textContent).not.toMatch(/· starter|· ir\b|Still editable|League schedule time/)
  })
  it('does not repeat the league name as a second headline', async () => {
    await deck(data([]))
    expect(screen.queryByRole('heading', { name: 'Plunder Bay' })).toBeNull()
  })
})
