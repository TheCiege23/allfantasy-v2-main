import { render, screen, fireEvent, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { readDraftPickTradeGrade, DraftPickTradeGradeLine } from '@/components/app/draft-room/DraftPickTradeGradeLine'
import { DraftTitlePanel } from '@/components/app/draft-results/DraftTitlePanel'
import { leagueGradeForDraftPickSwap } from '@/lib/live-draft-engine/draftPickTradeCanonicalReview'

vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({
  gradeDeal: async () => ({ graded: true, giveValue: 2150, getValue: 1800, letter: 'C', partnerLetter: 'B' }),
}))
const swap = { give: { round: 2, slot: 1 }, get: { round: 3, slot: 2 } }
it('shows actual round order and the exact same league values under third-round reversal', async () => {
  const grade = await leagueGradeForDraftPickSwap(async () => null,
    { teamCount: 12, draftModeLabel: 'rookie', draftType: 'snake', thirdRoundReversal: true, startedAt: '2026-08-01' }, swap)
  render(<DraftPickTradeGradeLine grade={readDraftPickTradeGrade(grade)} />)
  const table = within(screen.getByRole('table'))
  for (const value of ['2.12', '#24', '3.11', '#35', '2,150', '1,800', '-350']) expect(table.getByText(value)).toBeTruthy()
})
it('does not invent zero slot values when a price is absent', () => {
  expect(readDraftPickTradeGrade({ graded: true, letter: 'A', partnerLetter: 'C', slots: {
    giveOverall: 1, getOverall: 2, teamCount: 10, basis: 'rookie',
  }})).toBeNull()
})
it('sorts by gain independently from the title favorite and discloses assumptions', () => {
  const estimates = [60,40].map((odds, i) => ({
    odds, baseline: i ? 30 : 70, change: i ? 10 : -10, grade: 'B', rosterId: String(i), matched: 5, picks: 5,
  }))
  render(<DraftTitlePanel outlook={{ available: true, estimates, baseline: 'adp', confidence: 'moderate', playoffTeams: 2, samples: 4096 }}
    managers={[{ rosterId: '0', displayName: 'Favored' }, { rosterId: '1', displayName: 'Gained' }]} />)
  expect(screen.getAllByRole('rowheader')[0]?.textContent).toBe('Favored')
  fireEvent.click(screen.getByText('Gain', { selector: 'button' }))
  expect(screen.getAllByRole('rowheader')[0]?.textContent).toBe('Gained')
  expect(screen.getByText(/unverified/)).toBeTruthy()
})
