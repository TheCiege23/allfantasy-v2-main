import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const share = vi.hoisted(() => ({ shareCardImage: vi.fn(async () => 'downloaded' as const) }))
vi.mock('@/components/decide/shareCard', () => share)

import { RecapAwardCards } from '@/components/core-app/comms/RecapAwardCards'
import { parseRecapAwards } from '@/lib/league-chat/recapAwards'

const AWARDS = parseRecapAwards(
  ['  🚀 Boom of the week: Waiver Wire Wizards, 168.1', '  😅 Narrow escape: Bench Mob over Taco Tuesday by 0.4'].join('\n'),
)

afterEach(() => share.shareCardImage.mockClear())

describe('RecapAwardCards', () => {
  it('draws one card per award with the team, the number and what it is', () => {
    render(<RecapAwardCards leagueId="lg 1" messageId="msg/1" awards={AWARDS} week={8} />)
    const list = screen.getByRole('list', { name: 'Week 8 awards' })
    const cards = within(list).getAllByRole('listitem')
    expect(cards).toHaveLength(2)
    expect(cards[0]!.textContent).toContain('Boom of the week')
    expect(cards[0]!.textContent).toContain('Waiver Wire Wizards')
    expect(cards[0]!.textContent).toContain('168.1 pts')
    expect(cards[1]!.textContent).toContain('Bench Mob')
    expect(cards[1]!.textContent).toContain('won by 0.4')
    expect(cards[1]!.textContent).toContain('over Taco Tuesday')
  })

  it('🛑 shares THAT recap’s card as an image: the league, the message and the award are in the request', async () => {
    render(<RecapAwardCards leagueId="lg 1" messageId="msg/1" awards={AWARDS} week={8} />)
    fireEvent.click(screen.getByRole('button', { name: 'Share card: Narrow escape, Bench Mob, won by 0.4 over Taco Tuesday' }))
    expect(share.shareCardImage).toHaveBeenCalledWith(
      '/api/share/rivalry-card?kind=recap_award&leagueId=lg%201&messageId=msg%2F1&award=escape',
      'escape-week-8.png',
      'Narrow escape — week 8',
    )
    await waitFor(() => expect(screen.getByText('Card saved ✓')).toBeTruthy())
  })

  it('says so and offers a retry when the card could not be made', async () => {
    share.shareCardImage.mockResolvedValueOnce('failed' as never)
    render(<RecapAwardCards leagueId="lg" messageId="m" awards={AWARDS} week={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Share card: Boom of the week, Waiver Wire Wizards, 168.1 points' }))
    await waitFor(() => expect(screen.getByText('Retry share')).toBeTruthy())
    // The card that failed is still the button, and says what a second tap does.
    expect(screen.getByRole('button', { name: 'Retry share Boom of the week, Waiver Wire Wizards, 168.1 points' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Weekly awards' })).toBeTruthy()
  })

  it('draws nothing for a recap that names no award', () => {
    const { container } = render(<RecapAwardCards leagueId="lg" messageId="m" awards={[]} week={8} />)
    expect(container.firstChild).toBeNull()
  })
})
